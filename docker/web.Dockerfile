# Production web image (ARCHITECTURE §14.1): Caddy serves the built PWA and proxies /api and /uploads.
# Railway: RAILWAY_DOCKERFILE_PATH=/docker/web.Dockerfile ; PORT is injected.
FROM node:24.22.3-alpine3.24 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @diyaf/web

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
