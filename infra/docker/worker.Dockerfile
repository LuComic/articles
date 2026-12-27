FROM oven/bun:1-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock ./
COPY apps/users/package.json ./apps/users/
COPY packages/db/package.json ./packages/db/
COPY packages/markdown-extraction/package.json ./packages/markdown-extraction/
COPY services/article-worker/package.json ./services/article-worker/

RUN bun install --frozen-lockfile

COPY packages/db ./packages/db
COPY packages/markdown-extraction ./packages/markdown-extraction
COPY services/article-worker ./services/article-worker

CMD ["bun", "run", "--cwd", "services/article-worker", "loop"]
