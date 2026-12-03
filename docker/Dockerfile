# Stage 1: Build do Monorepo (Contracts, i18n, WhatsApp, Daemon e Cockpit Web)
FROM node:22.15-bookworm-slim AS builder

WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/i18n/package.json ./packages/i18n/
COPY packages/whatsapp/package.json ./packages/whatsapp/
COPY apps/daemon/package.json ./apps/daemon/
COPY apps/web/package.json ./apps/web/
COPY apps/desktop/package.json ./apps/desktop/

RUN npm ci --include=dev --no-audit --no-fund

COPY packages ./packages
COPY apps/daemon ./apps/daemon
COPY apps/web ./apps/web

RUN npm run build:all && test -f apps/web/dist/index.html && npm prune --omit=dev

# Stage 2: Runtime enxuto com FFmpeg e Chromium para Remotion e Browser Automation
FROM node:22.15-bookworm-slim AS runtime

RUN apt-get update -y && apt-get install -y --no-install-recommends \
    ffmpeg \
    chromium \
    ca-certificates \
    curl \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    CRIATIVO_DB_PATH=/data/criativo.db \
    CRIATIVO_USER_DATA_DIR=/data \
    CRIATIVO_SOCKET_PATH=/run/criativo/control.sock \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app
COPY --from=builder /app/package.json /app/tsconfig.base.json ./
COPY produto.json .env.example ./
COPY templates ./templates
COPY .agents/skills ./.agents/skills
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/contracts/package.json ./packages/contracts/
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/packages/i18n/package.json ./packages/i18n/
COPY --from=builder /app/packages/i18n/dist ./packages/i18n/dist
COPY --from=builder /app/packages/whatsapp/package.json ./packages/whatsapp/
COPY --from=builder /app/packages/whatsapp/dist ./packages/whatsapp/dist
COPY --from=builder /app/apps/daemon/package.json ./apps/daemon/
COPY --from=builder /app/apps/daemon/dist ./apps/daemon/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY scripts ./scripts

# Mantem /app somente leitura para o usuario runtime (root:root) e grava apenas em /data e /run/criativo
RUN test -f apps/web/dist/index.html \
  && useradd --system --create-home criativo \
  && mkdir -p /data /run/criativo \
  && chown -R criativo:criativo /data /run/criativo \
  && chmod 750 /data /run/criativo

USER criativo

EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c 'curl -fsS "http://127.0.0.1:${PORT:-3000}/health" || exit 1'

CMD ["node", "apps/daemon/dist/server/daemon-server.js"]
