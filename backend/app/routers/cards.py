from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException

from ..db import get_connection, utc_now_iso
from ..models import CreditCardBalancePatch, CreditCardIn, CreditCardOut

router = APIRouter(prefix="/api/cards", tags=["cards"])


@router.get("", response_model=list[CreditCardOut])
def list_cards() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM credit_cards ORDER BY COALESCE(due_day, 99), name").fetchall()
        return [dict(r) for r in rows]


@router.post("", response_model=CreditCardOut, status_code=201)
def create_card(payload: CreditCardIn) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Add card: {payload.name}") as conn:
        cur = conn.execute(
            """
            INSERT INTO credit_cards (
                name, currency, statement_balance, current_balance, credit_limit, due_day,
                payoff_mode, minimum_payment, custom_payment, next_due_date, cycle_days,
                last_paid_date, notes, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name,
                payload.currency,
                payload.statement_balance,
                payload.current_balance,
                payload.credit_limit,
                payload.due_day,
                payload.payoff_mode,
                payload.minimum_payment,
                payload.custom_payment,
                payload.next_due_date or None,
                payload.cycle_days,
                payload.last_paid_date,
                payload.notes,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM credit_cards WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)


@router.put("/{card_id}", response_model=CreditCardOut)
def update_card(card_id: int, payload: CreditCardIn) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Update card: {payload.name}") as conn:
        cur = conn.execute(
            """
            UPDATE credit_cards
            SET name = ?, currency = ?, statement_balance = ?, current_balance = ?, credit_limit = ?, due_day = ?,
                payoff_mode = ?, minimum_payment = ?, custom_payment = ?, next_due_date = ?, cycle_days = ?,
                last_paid_date = ?, notes = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                payload.name,
                payload.currency,
                payload.statement_balance,
                payload.current_balance,
                payload.credit_limit,
                payload.due_day,
                payload.payoff_mode,
                payload.minimum_payment,
                payload.custom_payment,
                payload.next_due_date or None,
                payload.cycle_days,
                payload.last_paid_date,
                payload.notes,
                now,
                card_id,
            ),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Credit card not found")
        row = conn.execute("SELECT * FROM credit_cards WHERE id = ?", (card_id,)).fetchone()
        return dict(row)


@router.patch("/{card_id}/balance", response_model=CreditCardOut)
def patch_card_balance(card_id: int, payload: CreditCardBalancePatch) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Patch card #{card_id} balance") as conn:
        row = conn.execute("SELECT * FROM credit_cards WHERE id = ?", (card_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Credit card not found")
        stmt = payload.statement_balance if payload.statement_balance is not None else row["statement_balance"]
        curr = payload.current_balance if payload.current_balance is not None else row["current_balance"]
        conn.execute(
            "UPDATE credit_cards SET statement_balance = ?, current_balance = ?, updated_at = ? WHERE id = ?",
            (stmt, curr, now, card_id),
        )
        updated = conn.execute("SELECT * FROM credit_cards WHERE id = ?", (card_id,)).fetchone()
        return dict(updated)


@router.post("/{card_id}/mark-paid", response_model=CreditCardOut)
def mark_card_paid(card_id: int) -> dict:
    """Mark the current statement as paid today and reduce current_balance accordingly."""
    now = utc_now_iso()
    today_str = date.today().isoformat()
    with get_connection(commit_message=f"Mark card #{card_id} paid") as conn:
        row = conn.execute("SELECT * FROM credit_cards WHERE id = ?", (card_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Credit card not found")

        mode = row["payoff_mode"]
        stmt = float(row["statement_balance"])
        curr = float(row["current_balance"])
        if mode == "full_statement":
            paid_amt = stmt
        elif mode == "minimum":
            paid_amt = min(max(stmt, curr), float(row["minimum_payment"]))
        else:
            paid_amt = min(max(stmt, curr), float(row["custom_payment"]))

        new_stmt = max(0.0, round(stmt - paid_amt, 2))
        new_curr = max(0.0, round(curr - paid_amt, 2))
        next_due = row["next_due_date"]
        if row["due_day"] is None and new_curr == 0:
            next_due = None
        elif next_due:
            try:
                parsed_due = date.fromisoformat(next_due)
                cycle_days = max(1, int(row["cycle_days"] or 30))
                next_due = (parsed_due + timedelta(days=cycle_days)).isoformat()
            except ValueError:
                pass
        conn.execute(
            """
            UPDATE credit_cards
            SET statement_balance = ?, current_balance = ?, next_due_date = ?, last_paid_date = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_stmt, new_curr, next_due, today_str, now, card_id),
        )
        updated = conn.execute("SELECT * FROM credit_cards WHERE id = ?", (card_id,)).fetchone()
        return dict(updated)


@router.delete("/{card_id}", status_code=204)
def delete_card(card_id: int) -> None:
    with get_connection(commit_message=f"Delete card #{card_id}") as conn:
        cur = conn.execute("DELETE FROM credit_cards WHERE id = ?", (card_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Credit card not found")
