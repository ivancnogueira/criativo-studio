import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, parse, posix, resolve, win32 } from "node:path";
import { isUncNetworkPath } from "./tools/phase15-governance.ts";

export interface FolderBrowserShortcut {
  label: string;
  path: string;
  kind: "home" | "desktop" | "documents" | "downloads" | "drive" | "root";
}

export interface FolderBrowserEntry {
  name: string;
  path: string;
  restricted: boolean;
}

export interface FolderBrowserBreadcrumb {
  label: string;
  path: string;
}

export interface FolderBrowserSnapshot {
  currentPath: string;
  parentPath: string | null;
  platform: NodeJS.Platform;
  shortcuts: FolderBrowserShortcut[];
  breadcrumbs: FolderBrowserBreadcrumb[];
  directories: FolderBrowserEntry[];
  truncated: boolean;
  currentRestricted: boolean;
  currentRestrictedReason: string | null;
}

const MAX_DIRECTORY_ENTRIES = 300;

const HIDDEN_SYSTEM_DIR_NAMES = new Set([
  "$recycle.bin",
  "system volume information",
  "recovery",
  "config.msi",
  "msocache",
  "perflogs",
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".azure",
]);

function normalizeComparePath(raw: string, platform: NodeJS.Platform): string {
  if (platform === "win32") {
    return win32.resolve(raw).replace(/[\\/]+$/, "").toLowerCase();
  }
  const normalized = posix.normalize(raw.replace(/\\/g, "/")).replace(/\/+$/, "");
  return normalized || "/";
}

export function checkRestrictedBrowsePath(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): { restricted: boolean; reason: string | null } {
  const norm = normalizeComparePath(targetPath, platform);
  const segs = norm.split(/[\\/]+/).filter(Boolean).map((s) => s.toLowerCase());
  const secretDirs = [".ssh", ".gnupg", ".aws", ".kube", ".azure"];
  for (const sec of secretDirs) {
    if (segs.includes(sec)) {
      return { restricted: true, reason: `Diretório de credenciais sensíveis ('${sec}') não pode ser autorizado.` };
    }
  }

  if (platform === "win32") {
    const winRoot = (process.env.SystemRoot || "C:\\Windows").replace(/[\\/]+$/, "").toLowerCase();
    const blockedPrefixes = [
      winRoot,
      "c:\\windows",
      "c:\\program files",
      "c:\\program files (x86)",
      "c:\\programdata",
    ];
    for (const prefix of blockedPrefixes) {
      if (norm === prefix || norm.startsWith(`${prefix}\\`)) {
        return {
          restricted: true,
          reason: "Diretórios críticos do sistema operacional não podem ser autorizados.",
        };
      }
    }
    // Bloqueia selecionar a raiz inteira de um disco (ex.: C:\) como pasta autorizada
    if (/^[a-z]:$/.test(norm)) {
      return {
        restricted: true,
        reason: "Selecione uma subpasta específica em vez da raiz inteira do disco.",
      };
    }
    return { restricted: false, reason: null };
  }

  if (norm === "" || norm === "/") {
    return {
      restricted: true,
      reason: "Selecione uma subpasta específica em vez da raiz inteira do sistema ('/').",
    };
  }
  const posixBlocked = ["/etc", "/proc", "/sys", "/dev", "/boot", "/root", "/sbin", "/usr/sbin", "/system", "/private/etc"];
  for (const prefix of posixBlocked) {
    if (norm === prefix || norm.startsWith(`${prefix}/`)) {
      return {
        restricted: true,
        reason: "Diretórios críticos do sistema operacional não podem ser autorizados.",
      };
    }
  }
  return { restricted: false, reason: null };
}

function buildShortcuts(platform: NodeJS.Platform): FolderBrowserShortcut[] {
  const shortcuts: FolderBrowserShortcut[] = [];
  const seen = new Set<string>();
  const add = (label: string, rawPath: string, kind: FolderBrowserShortcut["kind"]) => {
    try {
      const abs = resolve(rawPath);
      const key = platform === "win32" ? abs.toLowerCase() : abs;
      if (seen.has(key)) return;
      if (!existsSync(abs) || !statSync(abs).isDirectory()) return;
      seen.add(key);
      shortcuts.push({ label, path: abs, kind });
    } catch {
      // ignora caminho sem permissão ou desmontado
    }
  };

  const home = homedir();
  if (home) {
    add("Pasta do Usuário", home, "home");
    add("Área de Trabalho", join(home, "Desktop"), "desktop");
    add("Área de Trabalho (OneDrive)", join(home, "OneDrive", "Desktop"), "desktop");
    add("Área de Trabalho (OneDrive)", join(home, "OneDrive", "Área de Trabalho"), "desktop");
    add("Documentos", join(home, "Documents"), "documents");
    add("Documentos (OneDrive)", join(home, "OneDrive", "Documents"), "documents");
    add("Documentos (OneDrive)", join(home, "OneDrive", "Documentos"), "documents");
    add("Downloads", join(home, "Downloads"), "downloads");
  }

  if (platform === "win32") {
    for (let code = 65; code <= 90; code += 1) {
      const letter = String.fromCharCode(code);
      const driveRoot = `${letter}:\\`;
      try {
        if (existsSync(driveRoot)) {
          add(`Disco (${letter}:)`, driveRoot, "drive");
        }
      } catch {
        // ignora unidades inacessíveis (ex.: leitor sem mídia)
      }
    }
  } else if (platform === "darwin") {
    add("Raiz (/)", "/", "root");
    try {
      if (existsSync("/Volumes")) {
        for (const entry of readdirSync("/Volumes", { withFileTypes: true })) {
          if (entry.isDirectory() || entry.isSymbolicLink()) {
            add(entry.name, join("/Volumes", entry.name), "drive");
          }
        }
      }
    } catch {
      // ignora erro ao ler /Volumes
    }
  } else {
    add("Raiz (/)", "/", "root");
    for (const candidate of ["/home", "/srv", "/opt", "/mnt", "/media"]) {
      add(candidate, candidate, "drive");
    }
  }

  return shortcuts;
}

function buildBreadcrumbs(absPath: string, platform: NodeJS.Platform): FolderBrowserBreadcrumb[] {
  const parsed = parse(absPath);
  const root = parsed.root || (platform === "win32" ? absPath.slice(0, 3) : "/");
  const rest = absPath.slice(root.length);
  const parts = rest.split(/[\\/]+/).filter(Boolean);
  const crumbs: FolderBrowserBreadcrumb[] = [
    {
      label: platform === "win32" ? root.replace(/\\+$/, "") : "/",
      path: root,
    },
  ];
  let cursor = root;
  for (const part of parts) {
    cursor = join(cursor, part);
    crumbs.push({ label: part, path: cursor });
  }
  return crumbs;
}

export function browseLocalFolders(options?: {
  rawPath?: string | null;
  query?: string | null;
  platform?: NodeJS.Platform;
}): FolderBrowserSnapshot {
  const platform = options?.platform ?? process.platform;
  const shortcuts = buildShortcuts(platform);
  const fallbackStart =
    shortcuts.find((s) => s.kind === "home")?.path ??
    shortcuts[0]?.path ??
    (platform === "win32" ? "C:\\" : "/");

  const requested = typeof options?.rawPath === "string" ? options.rawPath.trim() : "";
  if (requested && isUncNetworkPath(requested)) {
    throw new Error("Por segurança, caminhos de rede UNC (\\\\servidor\\compartilhamento) não são permitidos.");
  }
  let currentPath = fallbackStart;
  if (requested) {
    const candidate = resolve(requested);
    if (!existsSync(candidate)) {
      throw new Error(`Diretório não encontrado: '${requested}'.`);
    }
    const st = statSync(candidate);
    if (!st.isDirectory()) {
      currentPath = dirname(candidate);
    } else {
      currentPath = candidate;
    }
  }

  const parentCandidate = dirname(currentPath);
  const parentPath =
    normalizeComparePath(parentCandidate, platform) !== normalizeComparePath(currentPath, platform)
      ? parentCandidate
      : null;

  const filterQuery = typeof options?.query === "string" ? options.query.trim().toLowerCase() : "";
  const directories: FolderBrowserEntry[] = [];
  let truncated = false;

  try {
    const entries = readdirSync(currentPath, { withFileTypes: true });
    const dirNames: Array<{ name: string; fullPath: string }> = [];
    for (const entry of entries) {
      const lower = entry.name.toLowerCase();
      if (HIDDEN_SYSTEM_DIR_NAMES.has(lower)) continue;
      if (filterQuery && !lower.includes(filterQuery)) continue;
      let isDir = entry.isDirectory();
      const fullPath = join(currentPath, entry.name);
      if (!isDir && entry.isSymbolicLink()) {
        try {
          isDir = statSync(fullPath).isDirectory();
        } catch {
          isDir = false;
        }
      }
      if (!isDir) continue;
      dirNames.push({ name: entry.name, fullPath });
    }

    dirNames.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    if (dirNames.length > MAX_DIRECTORY_ENTRIES) {
      truncated = true;
    }
    for (const item of dirNames.slice(0, MAX_DIRECTORY_ENTRIES)) {
      let check = checkRestrictedBrowsePath(item.fullPath, platform);
      if (!check.restricted) {
        try {
          const resolvedReal = realpathSync(item.fullPath);
          const realCheck = checkRestrictedBrowsePath(resolvedReal, platform);
          if (realCheck.restricted) check = realCheck;
        } catch {
          check = { restricted: true, reason: "Atalho de diretório inacessível." };
        }
      }
      directories.push({
        name: item.name || basename(item.fullPath),
        path: item.fullPath,
        restricted: check.restricted,
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Sem permissão para listar '${currentPath}': ${msg}`);
  }

  const currentCheck = checkRestrictedBrowsePath(currentPath, platform);
  return {
    currentPath,
    parentPath,
    platform,
    shortcuts,
    breadcrumbs: buildBreadcrumbs(currentPath, platform),
    directories,
    truncated,
    currentRestricted: currentCheck.restricted,
    currentRestrictedReason: currentCheck.reason,
  };
}
