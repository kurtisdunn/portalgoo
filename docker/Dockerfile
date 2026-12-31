# Portalgoo: web + worker in one image (SPEC.md, Deployment). Build from the repo root:
#   docker build -f docker/Dockerfile -t portalgoo .
FROM node:26-alpine AS base
# The same version as packageManager in package.json. Node no longer comes with Corepack.
RUN npm install -g pnpm@12.31.0

FROM base AS build
# better-sqlite3 builds from source if no prebuilt binary matches
RUN apk add --no-cache python3 make g++
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter web build && pnpm --filter worker build && pnpm --filter @portalgoo/cli build
# Bundled plugins' files read at run time (assets, theme CSS, fonts); their code is in the web and worker bundles.
RUN mkdir /plugins-out && tar -C /src --exclude=node_modules --exclude=src --exclude='*.test.ts' \
      --exclude=package.json --exclude=tsconfig.json --exclude=vitest.config.ts -cf - plugins | tar -C /plugins-out -xf -

FROM node:26-alpine AS runtime
RUN apk add --no-cache tini && addgroup -g 1000 portalgoo 2>/dev/null; adduser -D -u 1000 -G $(getent group 1000 | cut -d: -f1) portalgoo 2>/dev/null; true
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    PORTALGOO_CONFIG_DIR=/config DATABASE_URL=file:/data/portalgoo.db PORTALGOO_BUILTIN_THEMES_DIR=/app/themes \
    PORTALGOO_PLUGINS_ROOT=/app
WORKDIR /app
COPY --from=build /src/apps/web/.next/standalone ./
COPY --from=build /src/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /src/apps/web/public ./apps/web/public
COPY --from=build /src/apps/worker/dist/worker.mjs /src/apps/cli/dist/portalgoo.mjs ./apps/web/
COPY --from=build /src/themes ./themes
COPY LICENSE ./LICENSE
COPY --from=build /src/config.starter ./config.starter
COPY --from=build /plugins-out/plugins ./plugins
COPY docker/entrypoint.sh /usr/local/bin/portalgoo-entrypoint
# The worker and CLI bundles use the same database drivers Next traced into the standalone store; link them where
# Node resolves from /app/apps/web.
RUN for p in better-sqlite3 pg mysql2 pino chokidar kysely; do \
      d=$(ls -d /app/node_modules/.pnpm/$p@*/node_modules/$p | head -1) && ln -s "$d" /app/apps/web/node_modules/$p || exit 1; \
    done
RUN printf '#!/bin/sh\nexec node /app/apps/web/portalgoo.mjs "$@"\n' > /usr/local/bin/portalgoo && chmod +x /usr/local/bin/portalgoo /usr/local/bin/portalgoo-entrypoint \
 && mkdir -p /config /data && chown 1000:1000 /config /data
# Set by scripts/release.sh: the version from apps/web/package.json and the commit it was built from. Late in the file so a
# new commit doesn't invalidate the layers above.
ARG VERSION=dev
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.title="Portalgoo" \
      org.opencontainers.image.description="Self-hosted homelab dashboard" \
      org.opencontainers.image.source="https://github.com/kurtisdunn/portalgoo" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}"
ENV PORTALGOO_VERSION=${VERSION} PORTALGOO_GIT_SHA=${GIT_SHA}
USER 1000:1000
WORKDIR /app/apps/web
VOLUME ["/config", "/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/portalgoo-entrypoint"]
