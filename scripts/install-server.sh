#!/usr/bin/env bash
set -euo pipefail

# Instalador e Pareador Automático em 1 Linha (CRIATIVO_CLAIM via stdin)
# Uso padrão gerado pelo App Desktop:
#   { echo CRIATIVO_CLAIM=CRV_...; curl -fsSL https://<HUB>/api/releases/install-server.sh; } | sudo bash -s

HUB_URL="${CRIATIVO_HUB_URL:-https://[SEU_DOMINIO_HUB]}"
SERVER_NAME="${CRIATIVO_SERVER_NAME:-Servidor VPS}"
SERVER_PORT="${CRIATIVO_SERVER_PORT:-3777}"
EXPLICIT_PORT="false"
CUSTOM_DOMAIN=""
CLAIM_SECRET="${CRIATIVO_CLAIM:-}"
unset CRIATIVO_CLAIM || true

# Lê CRIATIVO_CLAIM=... apenas se não veio por execução inline do pipe/ambiente
if [[ -z "$CLAIM_SECRET" && ! -t 0 && -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]:-}" ]]; then
  if IFS= read -r FIRST_LINE; then
    if [[ "$FIRST_LINE" == CRIATIVO_CLAIM=* ]]; then
      CLAIM_SECRET="${FIRST_LINE#CRIATIVO_CLAIM=}"
      CLAIM_SECRET="${CLAIM_SECRET%%[[:space:]]*}"
    fi
  fi
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --name) SERVER_NAME="${2:-$SERVER_NAME}"; shift 2 ;;
    --hub-url) HUB_URL="${2:-$HUB_URL}"; shift 2 ;;
    --port) SERVER_PORT="${2:-$SERVER_PORT}"; EXPLICIT_PORT="true"; shift 2 ;;
    --domain) CUSTOM_DOMAIN="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Erro: execute como root (ex.: | sudo bash -s)."
  exit 1
fi

# Validação estrita de parâmetros de entrada para prevenir command/sed/JSON injection
if [[ ! "$SERVER_PORT" =~ ^[0-9]+$ ]] || (( SERVER_PORT < 1024 || SERVER_PORT > 65535 )); then
  echo "Erro: porta inválida '$SERVER_PORT' (permitido: 1024..65535)." >&2
  exit 1
fi
if [[ "$HUB_URL" != *"[SEU_DOMINIO_HUB]"* ]]; then
  if [[ ! "$HUB_URL" =~ ^https://[A-Za-z0-9._:-]+(/.*)?$ && ! "$HUB_URL" =~ ^http://(127\.0\.0\.1|localhost)(:[0-9]+)?(/.*)?$ ]]; then
    echo "Erro: HUB_URL inválido '$HUB_URL' (use https:// ou loopback local)." >&2
    exit 1
  fi
fi
if [[ -n "$CUSTOM_DOMAIN" && ! "$CUSTOM_DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$ ]]; then
  echo "Erro: domínio inválido '$CUSTOM_DOMAIN'." >&2
  exit 1
fi
if [[ -n "$CLAIM_SECRET" && ! "$CLAIM_SECRET" =~ ^[A-Za-z0-9._-]{4,256}$ ]]; then
  echo "Erro: CRIATIVO_CLAIM contém caracteres inválidos." >&2
  exit 1
fi

APP_USER="criativo"
APP_DIR="/opt/criativo-ai-studio-online"
DATA_DIR="/var/lib/criativo"
ENV_DIR="/etc/criativo"
ENV_FILE="$ENV_DIR/criativo.env"

safe_apt_update() {
  apt-get -o Acquire::AllowReleaseInfoChange=true -o Acquire::AllowReleaseInfoChange::Label=true update -y >/dev/null 2>&1 \
    || apt-get --allow-releaseinfo-change update -y >/dev/null 2>&1 \
    || true
}

is_port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -tln 2>/dev/null | grep -qE "[:.]${port}[[:space:]]" && return 0
  elif command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"${port}" -sTCP:LISTEN >/dev/null 2>&1 && return 0
  fi
  return 1
}

echo "==> [1/5] Verificando dependências base e Node.js 22..."
export DEBIAN_FRONTEND=noninteractive
safe_apt_update
apt-get install -y --no-install-recommends ca-certificates curl tar openssl ffmpeg sqlite3 gnupg build-essential >/dev/null

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 22 ]]; then
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get -o Dir::Etc::sourcelist="sources.list.d/nodesource.list" -o Dir::Etc::sourceparts="-" -o APT::Get::List-Cleanup="0" update -y >/dev/null 2>&1 || safe_apt_update
  apt-get install -y --no-install-recommends nodejs >/dev/null
fi

if ! id "$APP_USER" >/dev/null 2>&1; then
  useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
fi

mkdir -p "$APP_DIR" "$DATA_DIR" "$ENV_DIR" /run/criativo

echo "==> [2/5] Obtendo pacote mais recente do CriativoOS..."
if [[ -f "./produto.json" && -d "./apps/daemon" ]]; then
  tar -C "." \
    --exclude='.git' \
    --exclude='.env' \
    --exclude='.env.*' \
    --exclude='./dados' \
    --exclude='./apps/daemon/dados' \
    --exclude='./conteudos' \
    --exclude='./recursos' \
    --exclude='./saidas' \
    --exclude='./previas' \
    --exclude='./logs' \
    --exclude='./servidores' \
    --exclude='./updates' \
    --exclude='./.planning' \
    --exclude='./.documentos' \
    --exclude='./node_modules' \
    -cf - . | tar -C "$APP_DIR" -xf -
else
  TMP_TAR="$(mktemp /tmp/criativo-vps-XXXXXX.tar.gz)"
  TMP_EXTRACT="$(mktemp -d /tmp/criativo-extract-XXXXXX)"
  GITHUB_FALLBACK_TAR="https://github.com/ivancnogueira/criativo-studio/archive/refs/heads/main.tar.gz"
  DOWNLOADED="false"
  if [[ "$HUB_URL" != *"[SEU_DOMINIO_HUB]"* ]]; then
    if curl -fsSL "${HUB_URL%/}/api/releases/download/latest/vps-tarball" -o "$TMP_TAR" 2>/dev/null; then
      DOWNLOADED="true"
    fi
  fi
  if [[ "$DOWNLOADED" != "true" ]]; then
    echo "    -> Pacote direto do Hub indisponível no momento; baixando repositório principal..."
    curl -fsSL "$GITHUB_FALLBACK_TAR" -o "$TMP_TAR"
  fi
  tar -xzf "$TMP_TAR" -C "$TMP_EXTRACT"
  if [[ -f "$TMP_EXTRACT/package.json" ]]; then
    cp -a "$TMP_EXTRACT"/. "$APP_DIR"/
  else
    TOP_SUBDIR="$(find "$TMP_EXTRACT" -mindepth 1 -maxdepth 1 -type d | head -n 1 || true)"
    if [[ -n "$TOP_SUBDIR" && -f "$TOP_SUBDIR/package.json" ]]; then
      cp -a "$TOP_SUBDIR"/. "$APP_DIR"/
    else
      cp -a "$TMP_EXTRACT"/. "$APP_DIR"/
    fi
  fi
  rm -rf "$TMP_TAR" "$TMP_EXTRACT"
fi

chown -R "$APP_USER:$APP_USER" "$APP_DIR" "$DATA_DIR" /run/criativo
su -s /bin/bash "$APP_USER" -c "cd '$APP_DIR' && npm install --include=dev --no-audit --no-fund && npm run build && npm run build --workspace=apps/web && npm prune --omit=dev && node scripts/configurar-local.mjs --sem-build"
rm -f "$APP_DIR/.env"
chown -R root:root "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR" /run/criativo "/home/${APP_USER}"

# Pré-instala em best-effort o binário standalone oficial do Antigravity CLI para descoberta real de modelos via ACP
(
  ARCH_RAW="$(uname -m)"
  if [[ "$ARCH_RAW" == "aarch64" || "$ARCH_RAW" == "arm64" ]]; then
    AGY_ARCH="linux-arm64"
    AGY_CDN_ARCH="arm64"
    AGY_ASSET="agy_cli_linux_arm64.tar.gz"
  else
    AGY_ARCH="linux-x64"
    AGY_CDN_ARCH="amd64"
    AGY_ASSET="agy_cli_linux_x64.tar.gz"
  fi
  AGY_HOME="/home/${APP_USER}/.config"
  AGY_VER="$(curl -fsSL https://api.github.com/repos/google-antigravity/antigravity-cli/releases/latest 2>/dev/null | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{const j=JSON.parse(d);console.log(String(j.tag_name||'').replace(/^v/i,''))}catch{}})" || true)"
  AGY_TMP="$(mktemp -d /tmp/criativo-agy-XXXXXX)"
  AGY_BIN=""
  if curl -fsSL "https://github.com/google-antigravity/antigravity-cli/releases/latest/download/${AGY_ASSET}" -o "${AGY_TMP}/agy.tar.gz" 2>/dev/null; then
    tar -xzf "${AGY_TMP}/agy.tar.gz" -C "${AGY_TMP}" 2>/dev/null || true
    AGY_BIN="$(find "${AGY_TMP}" -type f \( -name "antigravity" -o -name "agy" \) | head -n 1 || true)"
  fi
  if [[ -z "$AGY_BIN" || ! -s "$AGY_BIN" ]]; then
    MANIFEST_JSON="$(curl -fsSL "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_${AGY_CDN_ARCH}.json" 2>/dev/null || true)"
    CDN_URL="$(printf '%s' "$MANIFEST_JSON" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{console.log(JSON.parse(d).url||'')}catch{}})" || true)"
    CDN_VER="$(printf '%s' "$MANIFEST_JSON" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{console.log(String(JSON.parse(d).version||'').replace(/^v/i,''))}catch{}})" || true)"
    if [[ "$CDN_URL" =~ ^https:// ]] && curl -fsSL "$CDN_URL" -o "${AGY_TMP}/agy-cdn.tar.gz" 2>/dev/null; then
      mkdir -p "${AGY_TMP}/cdn-out"
      tar -xzf "${AGY_TMP}/agy-cdn.tar.gz" -C "${AGY_TMP}/cdn-out" 2>/dev/null || true
      AGY_BIN="$(find "${AGY_TMP}/cdn-out" -type f \( -name "antigravity" -o -name "agy" \) | head -n 1 || true)"
      if [[ -n "$CDN_VER" ]]; then AGY_VER="$CDN_VER"; fi
    fi
  fi
  if [[ ! "$AGY_VER" =~ ^[0-9A-Za-z._-]+$ ]]; then
    AGY_VER="latest"
  fi
  AGY_DEST="${AGY_HOME}/CriativoStudio/provider-runtimes/antigravity/${AGY_ARCH}/${AGY_VER}/bin"
  if [[ -n "$AGY_BIN" && -s "$AGY_BIN" ]]; then
    mkdir -p "$AGY_DEST"
    cp "$AGY_BIN" "${AGY_DEST}/antigravity"
    chmod +x "${AGY_DEST}/antigravity"
    chown -R "$APP_USER:$APP_USER" "${AGY_HOME}/CriativoStudio"
  fi
  rm -rf "$AGY_TMP"
) || true

echo "==> [3/5] Selecionando porta exclusiva, Cofre e Token de Acesso Seguro..."
systemctl stop criativo.service >/dev/null 2>&1 || true

if [[ "$EXPLICIT_PORT" != "true" ]] && is_port_in_use "$SERVER_PORT"; then
  FOUND_FREE_PORT=""
  for CANDIDATE_PORT in $(seq 3777 3799); do
    if ! is_port_in_use "$CANDIDATE_PORT"; then
      FOUND_FREE_PORT="$CANDIDATE_PORT"
      break
    fi
  done
  if [[ -n "$FOUND_FREE_PORT" ]]; then
    echo "    -> Porta $SERVER_PORT já está em uso na VPS; selecionada porta livre $FOUND_FREE_PORT."
    SERVER_PORT="$FOUND_FREE_PORT"
  fi
fi

MASTER_KEY="$(openssl rand -hex 32)"
ACCESS_TOKEN="$(openssl rand -hex 32)"
if [[ -f "$ENV_FILE" ]]; then
  # Preserva cofre existente se reinstalação, atualizando PORT e Hub URL sem usar sed
  ACCESS_TOKEN="$(
    ENV_FILE="$ENV_FILE" SERVER_PORT="$SERVER_PORT" HUB_URL="$HUB_URL" ACCESS_TOKEN="$ACCESS_TOKEN" \
    node -e '
      const fs = require("node:fs");
      const file = process.env.ENV_FILE;
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      const map = new Map();
      const order = [];
      for (const line of lines) {
        if (!line || line.trim().startsWith("#") || !line.includes("=")) {
          order.push({ raw: line });
          continue;
        }
        const idx = line.indexOf("=");
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1);
        if (!map.has(k)) order.push({ key: k });
        map.set(k, v);
      }
      if (!map.get("CRIATIVO_SERVER_ACCESS_TOKEN")) {
        map.set("CRIATIVO_SERVER_ACCESS_TOKEN", process.env.ACCESS_TOKEN);
        order.push({ key: "CRIATIVO_SERVER_ACCESS_TOKEN" });
      }
      const setOrAdd = (k, v) => {
        if (!map.has(k)) order.push({ key: k });
        map.set(k, v);
      };
      setOrAdd("PORT", process.env.SERVER_PORT);
      setOrAdd("CRIATIVO_LICENSE_HUB_URL", process.env.HUB_URL);
      const out = order.map((item) => (item.key ? `${item.key}=${map.get(item.key) ?? ""}` : item.raw)).join("\n").replace(/\n*$/, "\n");
      fs.writeFileSync(file, out, { encoding: "utf8", mode: 0o600 });
      process.stdout.write(String(map.get("CRIATIVO_SERVER_ACCESS_TOKEN") || ""));
    '
  )"
  chmod 600 "$ENV_FILE"
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
else
  (
    umask 077
    cat > "$ENV_FILE" <<EOF
NODE_ENV=production
PORT=$SERVER_PORT
HOST=0.0.0.0
CRIATIVO_DB_PATH=$DATA_DIR/criativo.db
CRIATIVO_USER_DATA_DIR=$DATA_DIR
CRIATIVO_SOCKET_PATH=/run/criativo/control.sock
CRIATIVO_VAULT_KEY=$MASTER_KEY
CRIATIVO_SERVER_ACCESS_TOKEN=$ACCESS_TOKEN
CRIATIVO_LICENSE_HUB_URL=$HUB_URL
CRIATIVO_ISOLATED_SERVER=1
CRIATIVO_MAX_UPLOAD_MB=100
EOF
  )
  chmod 600 "$ENV_FILE"
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
fi

# Não altera diretivas globais do Nginx (evita impactar outros virtual hosts da VPS).
# Se usar proxy reverso Nginx para o CriativoOS, adicione `client_max_body_size 110m;` apenas no server block dedicado.
if command -v nginx >/dev/null 2>&1; then
  cat > "$ENV_DIR/nginx-criativo-snippet.conf" <<'NGINXEOF'
# Inclua este snippet apenas dentro do bloco `server { ... }` dedicado ao CriativoOS:
#   include /etc/criativo/nginx-criativo-snippet.conf;
client_max_body_size 110m;
NGINXEOF
fi

echo "==> [4/5] Registrando CLI 'criativo' e serviço systemd (criativo.service) na porta ${SERVER_PORT}..."
install -m 0755 "$APP_DIR/scripts/criativo-cli.sh" /usr/local/bin/criativo
cat > /etc/systemd/system/criativo.service <<EOF
[Unit]
Description=CriativoOS Daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=/usr/bin/node $APP_DIR/apps/daemon/dist/server/daemon-server.js
Restart=always
RestartSec=5
RuntimeDirectory=criativo
RuntimeDirectoryMode=0750
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=$DATA_DIR /run/criativo /home/$APP_USER
CapabilityBoundingSet=
AmbientCapabilities=
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
UMask=0077
TasksMax=512

[Install]
WantedBy=multi-user.target
EOF

if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow "${SERVER_PORT}/tcp" >/dev/null 2>&1 || true
fi

systemctl daemon-reload
systemctl enable criativo.service
systemctl restart criativo.service

DAEMON_HEALTHY="false"
for _ in $(seq 1 25); do
  if curl -fsS "http://127.0.0.1:${SERVER_PORT}/health" 2>/dev/null | grep -q '"criativo-daemon"'; then
    DAEMON_HEALTHY="true"
    break
  fi
  sleep 1
done

if [[ "$DAEMON_HEALTHY" != "true" ]]; then
  echo "Erro: criativo.service não respondeu na porta ${SERVER_PORT}." >&2
  journalctl -u criativo.service --no-pager -n 25 >&2 || true
  exit 1
fi

echo "==> [5/5] Pareando servidor à sua conta..."
if [[ -n "$CLAIM_SECRET" ]]; then
  PUBLIC_IP="$(curl -4 -fsS https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
  HOST_URL="http://${PUBLIC_IP}:${SERVER_PORT}"
  if [[ -n "$CUSTOM_DOMAIN" ]]; then
    HOST_URL="https://${CUSTOM_DOMAIN}"
  fi
  VPS_MACHINE_ID="$(cat /etc/machine-id 2>/dev/null || hostname)"

  REDEEM_JSON="$(
    CLAIM_SECRET="$CLAIM_SECRET" SERVER_NAME="$SERVER_NAME" HOST_URL="$HOST_URL" \
    PUBLIC_IP="$PUBLIC_IP" SERVER_PORT="$SERVER_PORT" ACCESS_TOKEN="$ACCESS_TOKEN" \
    VPS_MACHINE_ID="$VPS_MACHINE_ID" \
    node -e '
      process.stdout.write(JSON.stringify({
        claim_secret: process.env.CLAIM_SECRET,
        claim_token: process.env.CLAIM_SECRET,
        server_name: process.env.SERVER_NAME,
        host_url: process.env.HOST_URL,
        base_url: process.env.HOST_URL,
        public_ip: process.env.PUBLIC_IP,
        remote_ip: process.env.PUBLIC_IP,
        server_port: Number(process.env.SERVER_PORT),
        server_api_token: process.env.ACCESS_TOKEN,
        access_token: process.env.ACCESS_TOKEN,
        vps_machine_id: process.env.VPS_MACHINE_ID,
      }));
    '
  )"

  if curl -fsS -X POST "${HUB_URL%/}/api/server-claims/redeem" \
    -H "Content-Type: application/json" \
    -d "$REDEEM_JSON" >/dev/null 2>&1 \
    || curl -fsS -X POST "${HUB_URL%/}/api/servers/claims/redeem" \
      -H "Content-Type: application/json" \
      -d "$REDEEM_JSON" >/dev/null 2>&1; then
    echo "CriativoOS conectado à sua conta com sucesso."
    echo "Endpoint da VPS: $HOST_URL"
  else
    echo ""
    echo "Aviso: Serviço CriativoOS instalado e ativo em $HOST_URL, mas o pareamento automático pelo CRIATIVO_CLAIM não pôde ser concluído (token expirado ou emitido em cache local)."
    echo "Para conectar manualmente no app Desktop ('Entrar em um servidor' -> 'Conexão direta'):"
    echo "  URL do servidor: $HOST_URL"
    echo "  Token de acesso: consulte com segurança via 'sudo grep ^CRIATIVO_SERVER_ACCESS_TOKEN= $ENV_FILE'"
  fi
else
  echo "Instalação concluída. Serviço ativo na porta $SERVER_PORT (nenhum CRIATIVO_CLAIM informado)."
fi
