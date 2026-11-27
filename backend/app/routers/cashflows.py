from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..db import get_connection, utc_now_iso
from ..models import CashflowItemIn, CashflowItemOut

router = APIRouter(prefix="/api/cashflows", tags=["cashflows"])


@router.get("", response_model=list[CashflowItemOut])
def list_cashflows() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM cashflow_items ORDER BY kind, name").fetchall()
        result = []
        for r in rows:
            d = dict(r)
            d["is_active"] = bool(d["is_active"])
            result.append(d)
        return result


@router.post("", response_model=CashflowItemOut, status_code=201)
def create_cashflow(payload: CashflowItemIn) -> dict:
    now = utc_now_iso()
    cc_id = payload.credit_card_id if payload.kind == "expense" else None
    pay_method = "cc" if (payload.kind == "expense" and (payload.payment_method == "cc" or cc_id is not None)) else "cash"
    with get_connection(commit_message=f"Add cashflow: {payload.name}") as conn:
        cur = conn.execute(
            """
            INSERT INTO cashflow_items (
                name, kind, amount, currency, frequency, start_date,
                day_of_month, end_date, category, payment_method, credit_card_id, is_active, notes, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name,
                payload.kind,
                payload.amount,
                payload.currency,
                payload.frequency,
                payload.start_date,
                payload.day_of_month,
                payload.end_date,
                payload.category,
                pay_method,
                cc_id,
                1 if payload.is_active else 0,
                payload.notes,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM cashflow_items WHERE id = ?", (cur.lastrowid,)).fetchone()
        d = dict(row)
        d["is_active"] = bool(d["is_active"])
        return d


@router.put("/{item_id}", response_model=CashflowItemOut)
def update_cashflow(item_id: int, payload: CashflowItemIn) -> dict:
    now = utc_now_iso()
    cc_id = payload.credit_card_id if payload.kind == "expense" else None
    pay_method = "cc" if (payload.kind == "expense" and (payload.payment_method == "cc" or cc_id is not None)) else "cash"
    with get_connection(commit_message=f"Update cashflow: {payload.name}") as conn:
        cur = conn.execute(
            """
            UPDATE cashflow_items
            SET name = ?, kind = ?, amount = ?, currency = ?, frequency = ?, start_date = ?,
                day_of_month = ?, end_date = ?, category = ?, payment_method = ?, credit_card_id = ?, is_active = ?, notes = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                payload.name,
                payload.kind,
                payload.amount,
                payload.currency,
                payload.frequency,
                payload.start_date,
                payload.day_of_month,
                payload.end_date,
                payload.category,
                pay_method,
                cc_id,
                1 if payload.is_active else 0,
                payload.notes,
                now,
                item_id,
            ),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Cashflow item not found")
        row = conn.execute("SELECT * FROM cashflow_items WHERE id = ?", (item_id,)).fetchone()
        d = dict(row)
        d["is_active"] = bool(d["is_active"])
        return d


@router.delete("/{item_id}", status_code=204)
def delete_cashflow(item_id: int) -> None:
    with get_connection(commit_message=f"Delete cashflow #{item_id}") as conn:
        cur = conn.execute("DELETE FROM cashflow_items WHERE id = ?", (item_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Cashflow item not found")
