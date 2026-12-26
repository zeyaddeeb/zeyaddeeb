FROM oven/bun:1.5.0-alpine AS base

FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-alpine AS build

FROM --platform=$BUILDPLATFORM rust:bookworm AS wasm-builder
RUN cargo install wasm-pack
WORKDIR /wasm
COPY packages/wasm/Cargo.toml packages/wasm/Cargo.lock ./
COPY packages/wasm/.cargo ./.cargo
COPY packages/wasm/src ./src
RUN wasm-pack build --target web --out-dir ./build/browser --no-default-features --features lab
RUN wasm-pack build --target nodejs --out-dir ./build/node --no-default-features --features lab
RUN wasm-pack build --target web --out-dir ./build/crdt/browser --out-name crdt --no-default-features --features crdt
RUN wasm-pack build --target nodejs --out-dir ./build/crdt/node --out-name crdt --no-default-features --features crdt

FROM build AS manifests
WORKDIR /app

COPY package.json bun.lock* turbo.json ./

COPY apps apps
COPY packages packages
RUN find apps packages -mindepth 1 -maxdepth 2 -type f ! -name 'package.json' -delete && \
    find apps packages -mindepth 1 -type d -empty -delete

FROM manifests AS deps
RUN bun install --frozen-lockfile

FROM manifests AS modules
ARG TARGETARCH
RUN bun install --frozen-lockfile --os=linux --cpu="$(echo "$TARGETARCH" | sed s/amd64/x64/)"

FROM build AS builder
WORKDIR /app

RUN apk add --no-cache nodejs

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps ./apps
COPY --from=deps /app/packages ./packages

COPY . .

COPY --from=wasm-builder /wasm/build ./packages/wasm/build
COPY packages/wasm/scripts/build.json ./packages/wasm/package.json

ENV NEXT_TELEMETRY_DISABLED=1
ENV TURBO_TELEMETRY_DISABLED=1

RUN bunx turbo build --no-cache

FROM base AS runner
WORKDIR /app

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV APP_NAME=www

COPY --from=builder /app/apps ./apps

COPY --from=builder --chown=nextjs:nodejs /app/apps/*/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/*/.next/static ./apps/
COPY --from=builder --chown=nextjs:nodejs /app/apps/*/public ./apps/*/public

COPY --from=builder /app/packages ./packages
COPY --from=modules /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/bun.lock ./bun.lock
COPY --from=builder /app/turbo.json ./turbo.json

RUN mkdir -p /app/.turbo/cache && chown -R nextjs:nodejs /app/.turbo
RUN mkdir -p /app/apps/www/.next/cache/images /app/apps/blog/.next/cache/images && \
    chown -R nextjs:nodejs /app/apps/www/.next/cache /app/apps/blog/.next/cache

USER 1001:1001

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["sh", "-c", "bun run apps/${APP_NAME}/server.js"]
