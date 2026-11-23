# Production web image (ARCHITECTURE §14.1): Caddy serves the built PWA and proxies /api and /uploads.
# Railway: RAILWAY_DOCKERFILE_PATH=/docker/web.Dockerfile ; PORT is injected.
FROM node:24.22.3-alpine3.24 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/ai-gateway/package.json packages/ai-gateway/
RUN npm ci
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# In-app Help bundles the user guide at build time (§16, import.meta.glob of docs/guide).
COPY docs/guide docs/guide
RUN npm run build -w @diyaf/web \
 && grep -rqs "VAT" /app/apps/web/dist/assets/ || (echo "Help guide missing from the build" >&2; exit 1)

FROM caddy:2.11.9-alpine
ENV PORT=8080
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv/app
# Non-root: Caddy only needs 8080 (>1024) and writable config/data dirs.
ENV XDG_CONFIG_HOME=/tmp/caddy-config XDG_DATA_HOME=/tmp/caddy-data
RUN mkdir -p /tmp/caddy-config /tmp/caddy-data && chown -R 1000:1000 /tmp/caddy-config /tmp/caddy-data
USER 1000:1000
EXPOSE 8080
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
