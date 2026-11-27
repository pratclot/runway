from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..db import get_connection, utc_now_iso
from ..models import BalancePatch, LiquidAccountIn, LiquidAccountOut

router = APIRouter(prefix="/api/accounts", tags=["accounts"])


@router.get("", response_model=list[LiquidAccountOut])
def list_accounts() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM liquid_accounts ORDER BY bucket, name").fetchall()
        return [dict(r) for r in rows]


@router.post("", response_model=LiquidAccountOut, status_code=201)
def create_account(payload: LiquidAccountIn) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Add account: {payload.name}") as conn:
        cur = conn.execute(
            """
            INSERT INTO liquid_accounts (name, account_type, bucket, balance, currency, maturity_date, daily_interest, notes, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name,
                payload.account_type,
                payload.bucket,
                payload.balance,
                payload.currency,
                payload.maturity_date or None,
                payload.daily_interest,
                payload.notes,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM liquid_accounts WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)


@router.put("/{account_id}", response_model=LiquidAccountOut)
def update_account(account_id: int, payload: LiquidAccountIn) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Add account: {payload.name}") as conn:
        cur = conn.execute(
            """
            UPDATE liquid_accounts
            SET name = ?, account_type = ?, bucket = ?, balance = ?, currency = ?, maturity_date = ?, daily_interest = ?, notes = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                payload.name,
                payload.account_type,
                payload.bucket,
                payload.balance,
                payload.currency,
                payload.maturity_date or None,
                payload.daily_interest,
                payload.notes,
                now,
                account_id,
            ),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Account not found")
        row = conn.execute("SELECT * FROM liquid_accounts WHERE id = ?", (account_id,)).fetchone()
        return dict(row)


@router.patch("/{account_id}/balance", response_model=LiquidAccountOut)
def patch_account_balance(account_id: int, payload: BalancePatch) -> dict:
    now = utc_now_iso()
    with get_connection(commit_message=f"Patch account #{account_id} balance") as conn:
        cur = conn.execute(
            "UPDATE liquid_accounts SET balance = ?, updated_at = ? WHERE id = ?",
            (payload.balance, now, account_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Account not found")
        row = conn.execute("SELECT * FROM liquid_accounts WHERE id = ?", (account_id,)).fetchone()
        return dict(row)


@router.delete("/{account_id}", status_code=204)
def delete_account(account_id: int) -> None:
    with get_connection(commit_message=f"Delete account #{account_id}") as conn:
        cur = conn.execute("DELETE FROM liquid_accounts WHERE id = ?", (account_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Account not found")
