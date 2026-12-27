FROM oven/bun:1.4.2-alpine AS base
WORKDIR /app

COPY package.json tsconfig.json ./
COPY packages/guards/package.json packages/guards/
COPY packages/adapter-sdk/package.json packages/adapter-sdk/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY apps/web-centaury/package.json apps/web-centaury/

RUN bun install --frozen-lockfile || bun install

COPY packages ./packages
COPY apps ./apps
COPY mcp.json ./

ENV NODE_ENV=production
EXPOSE 3000 3100

CMD ["bun", "run", "start:mcp:http"]
