#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-8000}"
VITE_PORT="${VITE_PORT:-5173}"

if command -v docker >/dev/null 2>&1 && [ -f "docker-compose.yml" ]; then
  echo "Ensuring Dolt SQL server is running..."
  docker compose up -d
fi

BACKEND_PID=""
cleanup() {
  if [ -n "$BACKEND_PID" ] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "Starting backend on http://127.0.0.1:${PORT} (autoreload)..."
"$ROOT_DIR/.venv/bin/uvicorn" backend.app.main:app --host 127.0.0.1 --port "$PORT" --reload --reload-dir backend &
BACKEND_PID=$!

echo "Starting Vite HMR dev server on http://127.0.0.1:${VITE_PORT} (proxy /api -> :${PORT})..."
API_PORT="$PORT" exec npm --prefix frontend run dev -- --host 127.0.0.1 --port "$VITE_PORT"
