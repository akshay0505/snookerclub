# Build from the repo root:  docker build -f clubmgmtapis/Dockerfile -t snooker-api .
FROM node:24-alpine AS build
RUN npm install -g pnpm@10.34.9
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY clubmgmtapis/package.json clubmgmtapis/
COPY clubmgmtui/package.json clubmgmtui/
# The shared billing engine is built by its "prepare" script during install, so copy it whole.
COPY packages/billing-engine packages/billing-engine
RUN pnpm install --frozen-lockfile --filter clubmgmtapis...
COPY clubmgmtapis clubmgmtapis
RUN pnpm --filter clubmgmtapis build \
 && pnpm --filter clubmgmtapis deploy --prod --legacy /out

FROM node:24-alpine
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /repo/clubmgmtapis/dist ./dist
COPY --from=build --chown=node:node /repo/clubmgmtapis/drizzle ./drizzle
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1
# Migrations are a separate release step:  node dist/scripts/migrate.js
# First admin (once):                      node dist/scripts/create-admin.js --username owner --name "Owner"
# Masters (tables, rates, products):       node dist/scripts/seed.js
CMD ["node", "dist/src/server.js"]
