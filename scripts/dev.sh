#!/usr/bin/env bash
set -euo pipefail

# Dev mode: start server and dashboard concurrently
cd "$(dirname "$0")/.."

echo "=== Starting Agent Swarm (dev mode) ==="

# Export development defaults
export NODE_ENV=development
export DATA_DIR=${DATA_DIR:-/tmp}
export PORT=${PORT:-8080}

# Start server in background
echo "[dev] Starting server on port $PORT..."
bun run packages/server/src/main.ts --server &
SERVER_PID=$!

# Start dashboard dev server
echo "[dev] Starting dashboard dev server on port 5173..."
cd packages/dashboard
bun run dev &
DASHBOARD_PID=$!

cd ../..

# Trap to kill both on exit
cleanup() {
  echo ""
  echo "[dev] Shutting down..."
  kill $DASHBOARD_PID 2>/dev/null || true
  kill $SERVER_PID 2>/dev/null || true
  wait
}
trap cleanup EXIT INT TERM

echo "[dev] Ready!"
echo "  Server:    http://localhost:$PORT"
echo "  Dashboard: http://localhost:5173"
echo ""

# Wait for either to exit
wait
