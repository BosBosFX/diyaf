# Production api image (ARCHITECTURE §14.1). Same image locally (docker-compose.prod.yml) and on Railway.
# Contains the server, the seed + demo-reset CLIs, migrations and the seed photos.
# Railway: RAILWAY_DOCKERFILE_PATH=/docker/api.Dockerfile ; start command = CMD below.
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
COPY packages/ai-gateway packages/ai-gateway
COPY apps/api apps/api
RUN npm run build -w @diyaf/api

FROM node:24.22.3-alpine3.24 AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/ai-gateway/package.json packages/ai-gateway/
# @diyaf/shared and @diyaf/ai-gateway are inlined by tsup, but their npm deps (e.g. @noble/hashes, openai) must be installed.
RUN npm ci --omit=dev -w @diyaf/api -w @diyaf/shared -w @diyaf/ai-gateway
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/drizzle apps/api/drizzle
COPY apps/api/src/seed/assets/menu apps/api/dist/assets/menu
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/server.js"]
