# Finance MCP gateway image. Build context is services/mcp:
#   docker build -t finance-mcp services/mcp
# Fly builds it from services/mcp/fly.toml. No secret is baked in; every key and
# token arrives as a Fly secret at runtime.

FROM oven/bun:1.3.11-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.3.11-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
USER bun
EXPOSE 8787
# HOST=:: (all interfaces, IPv4 and IPv6) comes from fly.toml; Fly's proxy terminates TLS.
CMD ["bun", "src/index.ts"]
