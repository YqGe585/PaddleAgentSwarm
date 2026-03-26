# ---- Stage 1: Build Dashboard ----
FROM node:20-slim AS dashboard-builder

WORKDIR /build
COPY packages/dashboard/package.json packages/dashboard/
RUN cd packages/dashboard && npm install

COPY packages/dashboard/ packages/dashboard/
RUN cd packages/dashboard && npx vite build

# ---- Stage 2: Build Server ----
FROM oven/bun:1 AS server-builder

WORKDIR /build
COPY package.json bunfig.toml ./
COPY packages/server/package.json packages/server/
# Create dashboard package.json for workspace resolution
COPY packages/dashboard/package.json packages/dashboard/
RUN bun install --production

COPY packages/server/ packages/server/
COPY tsconfig.json ./

# ---- Stage 3: Runtime ----
FROM ubuntu:22.04

RUN apt-get update && apt-get install -y \
    curl \
    ca-certificates \
    unzip \
    git \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js (for Claude Code)
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y nodejs \
    && rm -rf /var/lib/apt/lists/*

# Install Bun
RUN curl -fsSL https://bun.sh/install | bash
ENV PATH="/root/.bun/bin:$PATH"

# Install Claude Code
RUN npm install -g @anthropic-ai/claude-code

# Copy server
WORKDIR /opt/agent-swarm
COPY --from=server-builder /build/node_modules ./node_modules
COPY --from=server-builder /build/packages/server ./packages/server
COPY --from=server-builder /build/package.json ./
COPY --from=server-builder /build/bunfig.toml ./
COPY --from=server-builder /build/packages/dashboard/package.json ./packages/dashboard/package.json

# Copy dashboard build
COPY --from=dashboard-builder /build/packages/dashboard/dist /usr/local/share/agent-swarm/dashboard

# Create data directory
RUN mkdir -p /data /workspace

ENV NODE_ENV=production
ENV DATA_DIR=/data
ENV PORT=8080

EXPOSE 8080

ENTRYPOINT ["bun", "run", "packages/server/src/main.ts"]
CMD ["--server"]
