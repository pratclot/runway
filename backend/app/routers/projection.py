from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Query

from ..db import get_connection
from ..engine import build_projection
from ..fx import OfflineFxRateProvider

router = APIRouter(prefix="/api/projection", tags=["projection"])
_fx_provider = OfflineFxRateProvider()


def compute_projection_for_branch(horizon_days: int = 30, branch: str | None = None) -> dict:
    with get_connection(branch=branch) as conn:
        settings_row = dict(conn.execute("SELECT * FROM settings WHERE id = 1").fetchone())
        fx_rows = conn.execute("SELECT currency, rate_to_base FROM fx_rates").fetchall()
        raw_rates = {r["currency"]: float(r["rate_to_base"]) for r in fx_rows}
        rates = _fx_provider.get_rates(settings_row["base_currency"], raw_rates)

        accounts = [dict(r) for r in conn.execute("SELECT * FROM liquid_accounts").fetchall()]
        cards = [dict(r) for r in conn.execute("SELECT * FROM credit_cards").fetchall()]
        cashflows = [dict(r) for r in conn.execute("SELECT * FROM cashflow_items").fetchall()]

    return build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=cashflows,
        base_currency=settings_row["base_currency"],
        safety_buffer=float(settings_row["safety_buffer"]),
        rates=rates,
        today=date.today(),
        horizon_days=horizon_days,
    )


@router.get("")
def get_projection(
    horizon_days: int = Query(default=30, ge=7, le=365),
    branch: str | None = Query(default=None),
) -> dict:
    return compute_projection_for_branch(horizon_days=horizon_days, branch=branch)
