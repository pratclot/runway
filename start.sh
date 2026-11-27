#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-8000}"

if command -v docker >/dev/null 2>&1 && [ -f "docker-compose.yml" ]; then
  echo "Ensuring Dolt SQL server is running..."
  docker compose up -d
fi

if [ ! -d "frontend/dist" ]; then
  echo "Building frontend..."
  npm --prefix frontend run build
fi

VITE_PID=""
cleanup() {
  if [ -n "$VITE_PID" ] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill "$VITE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "Starting frontend watch build..."
npm --prefix frontend run build -- --watch >/tmp/runway-vite-watch.log 2>&1 &
VITE_PID=$!

echo "Starting Runway on http://127.0.0.1:${PORT} (autoreload enabled)"
"$ROOT_DIR/.venv/bin/uvicorn" backend.app.main:app --host 127.0.0.1 --port "$PORT" --reload --reload-dir backend
