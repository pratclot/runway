"""Standalone entrypoint for freezing the Runway FastAPI backend with PyInstaller."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

# Ensure repo root is importable when invoked directly as `python backend/run_server.py`.
_REPO_ROOT = str(Path(__file__).resolve().parents[1])
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

import uvicorn  # noqa: E402

from backend.app.main import app  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Runway backend server")
    parser.add_argument("--host", default=os.environ.get("RUNWAY_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("RUNWAY_PORT", "8000")))
    args = parser.parse_args()

    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
