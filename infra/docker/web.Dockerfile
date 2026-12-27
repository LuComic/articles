FROM oven/bun:1-alpine AS builder
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/users/package.json ./apps/users/
COPY packages/db/package.json ./packages/db/
COPY packages/markdown-extraction/package.json ./packages/markdown-extraction/
COPY services/article-worker/package.json ./services/article-worker/

RUN bun install --frozen-lockfile

COPY packages/db ./packages/db
COPY apps/users ./apps/users

RUN bun run --cwd apps/users build

FROM oven/bun:1-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder /app/apps/users/build ./build
COPY --from=builder /app/apps/users/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules

EXPOSE 3000
CMD ["bun", "build/index.js"]
