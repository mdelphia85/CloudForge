FROM node:24-alpine AS base
WORKDIR /app

FROM base AS dependencies
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS production_dependencies
RUN npm prune --omit=dev

FROM base AS build
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM alpine:3.24 AS runner
WORKDIR /app
ARG CLOUDFORGE_SOURCE_COMMIT=development
ARG CLOUDFORGE_PACKAGE_VERSION=development
LABEL org.opencontainers.image.revision=${CLOUDFORGE_SOURCE_COMMIT} \
      org.opencontainers.image.version=${CLOUDFORGE_PACKAGE_VERSION}
ENV NODE_ENV=production
ENV PORT=3000
RUN --mount=type=bind,source=deploy/onprem/install-pinned-openssl.sh,target=/tmp/install-pinned-openssl.sh \
    sh /tmp/install-pinned-openssl.sh ca-certificates libstdc++ 'zlib=1.4-r0' \
    && addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=build /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/deploy/onprem/entrypoint.mjs ./deploy/onprem/entrypoint.mjs
COPY --from=build /app/deploy/onprem/migrate.mjs ./deploy/onprem/migrate.mjs
COPY --from=production_dependencies /app/node_modules ./node_modules
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=8s --start-period=45s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
