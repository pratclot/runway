from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..db import (
    ensure_dolt_backend_running,
    find_dolt_binary,
    get_connection,
    get_dolt_config,
    init_db,
    is_docker_available,
    is_dolt_env_overridden,
    save_dolt_config_file,
    test_dolt_connection,
    utc_now_iso,
)
from ..models import (
    DoltBackendConfigIn,
    DoltBackendStatusOut,
    FxRateIn,
    FxRateOut,
    SettingsOut,
    SettingsUpdate,
)

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _fetch_settings(conn) -> dict:
    s = dict(conn.execute("SELECT * FROM settings WHERE id = 1").fetchone())
    rates = [dict(r) for r in conn.execute("SELECT * FROM fx_rates ORDER BY currency").fetchall()]
    s["fx_rates"] = rates
    return s


@router.get("", response_model=SettingsOut)
def get_settings() -> dict:
    with get_connection() as conn:
        return _fetch_settings(conn)


@router.put("", response_model=SettingsOut)
def update_settings(payload: SettingsUpdate) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Update settings ({payload.base_currency})") as conn:
        conn.execute(
            "UPDATE settings SET base_currency = ?, safety_buffer = ?, updated_at = ? WHERE id = 1",
            (payload.base_currency, payload.safety_buffer, now),
        )
        conn.execute(
            """
            INSERT INTO fx_rates (currency, rate_to_base, updated_at)
            VALUES (?, 1.0, ?)
            ON DUPLICATE KEY UPDATE rate_to_base = 1.0, updated_at = VALUES(updated_at)
            """,
            (payload.base_currency, now),
        )
        return _fetch_settings(conn)


@router.put("/fx", response_model=FxRateOut)
def upsert_fx_rate(payload: FxRateIn) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Set FX rate {payload.currency}") as conn:
        settings_row = conn.execute("SELECT base_currency FROM settings WHERE id = 1").fetchone()
        base = settings_row["base_currency"] if settings_row else "EUR"
        rate = 1.0 if payload.currency == base else payload.rate_to_base
        conn.execute(
            """
            INSERT INTO fx_rates (currency, rate_to_base, updated_at)
            VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE rate_to_base = VALUES(rate_to_base), updated_at = VALUES(updated_at)
            """,
            (payload.currency, rate, now),
        )
        row = conn.execute("SELECT * FROM fx_rates WHERE currency = ?", (payload.currency,)).fetchone()
        return dict(row)


@router.delete("/fx/{currency}", status_code=204)
def delete_fx_rate(currency: str) -> None:
    cur_code = currency.strip().upper()
    with get_connection(commit_message=f"Delete FX rate {cur_code}") as conn:
        settings_row = conn.execute("SELECT base_currency FROM settings WHERE id = 1").fetchone()
        if settings_row and settings_row["base_currency"] == cur_code:
            raise HTTPException(status_code=400, detail="Cannot delete base currency rate")
        cur = conn.execute("DELETE FROM fx_rates WHERE currency = ?", (cur_code,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Currency rate not found")


def _build_dolt_status(cfg: dict, connected: bool, error: str | None = None) -> dict:
    return {
        "mode": cfg["mode"],
        "host": cfg["host"],
        "port": int(cfg["port"]),
        "user": cfg["user"],
        "password": cfg["password"],
        "database": cfg["database"],
        "connected": connected,
        "local_dolt_available": find_dolt_binary() is not None,
        "docker_available": is_docker_available(),
        "env_overridden": is_dolt_env_overridden(),
        "error": error,
    }


@router.get("/dolt-backend", response_model=DoltBackendStatusOut)
def get_dolt_backend() -> dict:
    cfg = get_dolt_config()
    try:
        test_dolt_connection(cfg)
        return _build_dolt_status(cfg, True, None)
    except Exception as exc:
        return _build_dolt_status(cfg, False, str(exc))


@router.put("/dolt-backend", response_model=DoltBackendStatusOut)
def update_dolt_backend(payload: DoltBackendConfigIn) -> dict:
    next_cfg = payload.model_dump()
    try:
        ensure_dolt_backend_running(next_cfg)
        test_dolt_connection(next_cfg)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    save_dolt_config_file(next_cfg)
    effective_cfg = get_dolt_config()
    try:
        init_db()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Connected, but schema init failed: {exc}") from exc
    return _build_dolt_status(effective_cfg, True, None)
