from __future__ import annotations

from contextlib import asynccontextmanager
import logging
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import pymysql

from .db import ensure_dolt_backend_running, get_dolt_config, init_db
from .routers import accounts, backup, branches, cards, cashflows, projection, settings

logger = logging.getLogger("runway")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        ensure_dolt_backend_running(get_dolt_config())
        init_db()
    except (pymysql.err.OperationalError, RuntimeError, OSError) as exc:
        logger.warning("Dolt backend unavailable at startup: %s", exc)
    yield


app = FastAPI(title="Personal Liquid Assets & Cashflow Calculator", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(accounts.router)
app.include_router(cards.router)
app.include_router(cashflows.router)
app.include_router(settings.router)
app.include_router(projection.router)
app.include_router(backup.router)
app.include_router(branches.router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


# Serve built frontend in production if frontend/dist exists
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="static")
