#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "=== Building Agent Swarm ==="

# Build dashboard
echo "[build] Building dashboard..."
cd packages/dashboard
bun run build
cd ../..

echo "[build] Done!"
echo "  Dashboard: packages/dashboard/dist/"
echo ""
echo "To build Docker image:"
echo "  docker build -t agent-swarm ."
