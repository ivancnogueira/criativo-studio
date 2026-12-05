import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import type { CriativoDatabase } from "../database/client.ts";

const MAX_VAULT_CACHE_ENTRIES = 512;

export interface SecretMetadata {
  chave_nome: string;
  atualizado_em: string;
  configurada: boolean;
}

export type SafeSecretLookupResult =
  | { ok: true; value: string | null }
  | { ok: false; undecryptable: true; keyName: string; error: string };

interface SecretRow {
  chave_nome: string;
  valor_criptografado: string;
  iv: string;
  atualizado_em: string;
}

/**
 * Cofre de segredos local criptografado com AES-256-GCM.
 * Cada segredo recebe um salt aleatório de 16 bytes (derivação scrypt da chave mestre)
 * e um vetor de inicialização (IV) aleatório de 12 bytes, garantindo unicidade criptográfica.
 */
export class VaultService {
  private readonly db: CriativoDatabase;
  private readonly masterSecret: string;
  private readonly derivedKeyCache = new Map<string, Buffer>();
  private readonly secretCache = new Map<string, { iv: string; cipher: string; plain: string }>();
  private readonly unreadableKeys = new Set<string>();

  constructor(db: CriativoDatabase, masterSecret?: string) {
    this.db = db;
    const resolvedSecret =
      masterSecret?.trim() ||
      process.env.CRIATIVO_VAULT_KEY?.trim() ||
      process.env.VAULT_MASTER_KEY?.trim() ||
      "";

    if (!resolvedSecret) {
      if (process.env.NODE_ENV === "production") {
        throw new Error(
          "[CRV-VAULT-001] Chave mestra do Cofre ausente em produção. Defina CRIATIVO_VAULT_KEY no ambiente ou inicie via aplicativo Desktop com safeStorage."
        );
      }
      this.masterSecret = "criativo-os-chave-padrao-desenvolvimento-trocar-em-producao";
      return;
    }

    this.masterSecret = resolvedSecret;

    // Remove chave mestra do process.env após captura em memória (evita herança acidental por subprocessos)
    if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== "test") {
      delete process.env.CRIATIVO_VAULT_KEY;
      delete process.env.VAULT_MASTER_KEY;
    }
  }

  private setBoundedCache<V>(cache: Map<string, V>, key: string, value: V): void {
    if (!cache.has(key) && cache.size >= MAX_VAULT_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }
    cache.set(key, value);
  }

  private deriveKey(salt: Buffer): Buffer {
    const saltHex = salt.toString("hex");
    const cached = this.derivedKeyCache.get(saltHex);
    if (cached) {
      return cached;
    }
    const derived = scryptSync(this.masterSecret, salt, 32);
    this.setBoundedCache(this.derivedKeyCache, saltHex, derived);
    return derived;
  }

  public encryptString(plainValue: string): { cipherBase64: string; ivEnvelope: string } {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const derivedKey = this.deriveKey(salt);
    const cipher = createCipheriv("aes-256-gcm", derivedKey, iv);
    const encrypted = Buffer.concat([cipher.update(plainValue, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const ivEnvelope = `${salt.toString("hex")}:${iv.toString("hex")}:${authTag.toString("hex")}`;
    return {
      cipherBase64: encrypted.toString("base64"),
      ivEnvelope,
    };
  }

  public decryptString(cipherBase64: string, ivEnvelope: string): string {
    const parts = ivEnvelope.split(":");
    if (parts.length !== 3) {
      throw new Error("Envelope criptográfico corrompido no Cofre de Segredos.");
    }
    const [saltHex, ivHex, tagHex] = parts as [string, string, string];
    const salt = Buffer.from(saltHex, "hex");
    const iv = Buffer.from(ivHex, "hex");
    const authTag = Buffer.from(tagHex, "hex");

    const derivedKey = this.deriveKey(salt);
    const decipher = createDecipheriv("aes-256-gcm", derivedKey, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(cipherBase64, "base64")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  }

  /**
   * Criptografa e persiste (ou atualiza) um segredo no SQLite.
   */
  public setSecret(keyName: string, plainValue: string): void {
    const normalizedKey = keyName.trim();
    if (!normalizedKey) {
      throw new Error("Nome da chave no cofre não pode ser vazio.");
    }

    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const derivedKey = this.deriveKey(salt);

    const cipher = createCipheriv("aes-256-gcm", derivedKey, iv);
    const encrypted = Buffer.concat([
      cipher.update(plainValue, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    const cipherBase64 = encrypted.toString("base64");

    // Armazena salt:iv:authTag na coluna `iv` preservando o DDL do API-SPEC.md
    const ivEnvelope = `${salt.toString("hex")}:${iv.toString("hex")}:${authTag.toString("hex")}`;
    const agora = new Date().toISOString();

    this.db.runInTransaction(() => {
      const stmt = this.db.connection.prepare(`
        INSERT INTO cofre_segredos (chave_nome, valor_criptografado, iv, atualizado_em)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(chave_nome) DO UPDATE SET
          valor_criptografado = excluded.valor_criptografado,
          iv = excluded.iv,
          atualizado_em = excluded.atualizado_em;
      `);
      stmt.run(normalizedKey, cipherBase64, ivEnvelope, agora);
    });

    this.setBoundedCache(this.secretCache, normalizedKey, {
      iv: ivEnvelope,
      cipher: cipherBase64,
      plain: plainValue,
    });
    this.unreadableKeys.delete(normalizedKey);
  }

  /**
   * Recupera e descriptografa um segredo pelo nome, ou retorna null se não existir.
   */
  public getSecret(keyName: string): string | null {
    const normalizedKey = keyName.trim();
    const row = this.db.connection
      .prepare(`SELECT * FROM cofre_segredos WHERE chave_nome = ?;`)
      .get(normalizedKey) as SecretRow | undefined;

    if (!row) {
      this.secretCache.delete(normalizedKey);
      return null;
    }

    const cached = this.secretCache.get(normalizedKey);
    if (cached && cached.iv === row.iv && cached.cipher === row.valor_criptografado) {
      return cached.plain;
    }

    const parts = row.iv.split(":");
    if (parts.length !== 3) {
      this.secretCache.delete(normalizedKey);
      throw new Error(`Formato de envelope criptográfico inválido para a chave: ${keyName}`);
    }

    const [saltHex, ivHex, tagHex] = parts;
    const salt = Buffer.from(saltHex, "hex");
    const iv = Buffer.from(ivHex, "hex");
    const authTag = Buffer.from(tagHex, "hex");
    const encrypted = Buffer.from(row.valor_criptografado, "base64");

    try {
      const derivedKey = this.deriveKey(salt);
      const decipher = createDecipheriv("aes-256-gcm", derivedKey, iv);
      decipher.setAuthTag(authTag);

      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      const plain = decrypted.toString("utf8");
      this.unreadableKeys.delete(normalizedKey);
      this.setBoundedCache(this.secretCache, normalizedKey, {
        iv: row.iv,
        cipher: row.valor_criptografado,
        plain,
      });
      return plain;
    } catch (err) {
      this.secretCache.delete(normalizedKey);
      this.unreadableKeys.add(normalizedKey);
      throw err;
    }
  }

  /**
   * Recupera e descriptografa um segredo sem lançar exceção caso a entrada específica
   * tenha sido cifrada com outra chave mestra ou esteja corrompida, permitindo isolar
   * falhas por integração sem derrubar o estúdio ou o chat de outros provedores.
   */
  public getSecretSafe(keyName: string): SafeSecretLookupResult {
    try {
      return { ok: true, value: this.getSecret(keyName) };
    } catch (err) {
      return {
        ok: false,
        undecryptable: true,
        keyName: keyName.trim(),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Leitura resiliente: retorna `null` quando a chave está ausente ou ilegível com a chave mestra atual.
   */
  public tryGetSecret(keyName: string): string | null {
    const res = this.getSecretSafe(keyName);
    return res.ok ? res.value : null;
  }

  public getUnreadableSecretKeys(): string[] {
    return Array.from(this.unreadableKeys).sort();
  }

  /**
   * Renomeia uma chave existente no cofre mantendo seu segredo criptografado intacto.
   * Impede sobrescrita acidental caso a chave de destino já exista.
   */
  public renameSecret(oldKeyName: string, newKeyName: string): { updated: boolean } {
    const fromKey = oldKeyName.trim();
    const toKey = newKeyName.trim();
    if (!fromKey || !toKey) {
      throw new Error("Nome da chave no cofre não pode ser vazio.");
    }

    const existingFrom = this.db.connection
      .prepare(`SELECT chave_nome FROM cofre_segredos WHERE chave_nome = ?;`)
      .get(fromKey) as { chave_nome: string } | undefined;
    if (!existingFrom) {
      return { updated: false };
    }

    if (fromKey === toKey) {
      return { updated: true };
    }

    const existingTo = this.db.connection
      .prepare(`SELECT chave_nome FROM cofre_segredos WHERE chave_nome = ?;`)
      .get(toKey) as { chave_nome: string } | undefined;
    if (existingTo) {
      throw new Error(`Já existe outra chave chamada '${toKey}' no Cofre.`);
    }

    const agora = new Date().toISOString();
    this.db.runInTransaction(() => {
      this.db.connection
        .prepare(
          `UPDATE cofre_segredos SET chave_nome = ?, atualizado_em = ? WHERE chave_nome = ?;`,
        )
        .run(toKey, agora, fromKey);
    });

    const cached = this.secretCache.get(fromKey);
    if (cached) {
      this.secretCache.delete(fromKey);
      this.setBoundedCache(this.secretCache, toKey, cached);
    }
    if (this.unreadableKeys.delete(fromKey)) {
      this.unreadableKeys.add(toKey);
    }
    return { updated: true };
  }

  /**
   * Verifica se uma chave existe armazenada no Cofre (sem descriptografar).
   */
  public hasSecret(keyName: string): boolean {
    const normalizedKey = keyName.trim();
    if (!normalizedKey) return false;
    const row = this.db.connection
      .prepare(`SELECT 1 AS existe FROM cofre_segredos WHERE chave_nome = ?;`)
      .get(normalizedKey) as { existe: number } | undefined;
    return Boolean(row);
  }

  /**
   * Remove uma chave do cofre.
   */
  public deleteSecret(keyName: string): boolean {
    const normalizedKey = keyName.trim();
    if (!normalizedKey) return false;
    const info = this.db.connection
      .prepare(`DELETE FROM cofre_segredos WHERE chave_nome = ?;`)
      .run(normalizedKey);
    this.secretCache.delete(normalizedKey);
    this.unreadableKeys.delete(normalizedKey);
    return Number(info.changes) > 0;
  }

  /**
   * Lista apenas os metadados (nomes e timestamps) sem expor nenhum valor descriptografado.
   */
  public listSecretsMetadata(): SecretMetadata[] {
    const rows = this.db.connection
      .prepare(
        `SELECT chave_nome, atualizado_em FROM cofre_segredos ORDER BY chave_nome ASC;`
      )
      .all() as Array<{ chave_nome: string; atualizado_em: string }>;

    return rows.map((row) => ({
      chave_nome: row.chave_nome,
      atualizado_em: row.atualizado_em,
      configurada: true,
    }));
  }

  /**
   * Audita a legibilidade de todas as chaves salvas com a chave mestra atual (sem expor valores).
   */
  public listSecretsHealth(): Array<SecretMetadata & { legivel: boolean }> {
    return this.listSecretsMetadata().map((meta) => {
      const check = this.getSecretSafe(meta.chave_nome);
      return {
        ...meta,
        legivel: check.ok,
      };
    });
  }
}
