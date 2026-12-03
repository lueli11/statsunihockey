FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --legacy-peer-deps

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# public/ ist leer und fehlt dann im Repo; der runner kopiert es trotzdem.
RUN mkdir -p public && npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
# next start liest Laufzeitoptionen (poweredByHeader) aus der Config, nicht aus dem Build.
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/prisma ./prisma
EXPOSE 6003
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 CMD wget -qO- http://127.0.0.1:6003/api/health || exit 1
# Shipli gibt den Port über PORT vor; ohne (k3s, Docker) bleibt es 6003
CMD ["sh", "-c", "exec node_modules/.bin/next start -p ${PORT:-6003}"]
