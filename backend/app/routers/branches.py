from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..db import get_active_branch, get_connection, set_active_branch
from .projection import compute_projection_for_branch

router = APIRouter(prefix="/api/branches", tags=["branches"])

BRANCH_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,62}$")
DIFF_TABLES = ("liquid_accounts", "credit_cards", "cashflow_items", "settings", "fx_rates")


def _validate_branch_name(name: str) -> str:
    clean = name.strip()
    if not BRANCH_NAME_RE.match(clean) or ".." in clean:
        raise HTTPException(
            status_code=400,
            detail="Invalid branch name. Use letters, numbers, '.', '_', '-', or '/'.",
        )
    return clean


def _serialize_dt(val: Any) -> Any:
    if isinstance(val, datetime):
        return val.isoformat()
    return val


def _list_branches_and_log(conn, active: str) -> dict:
    branch_rows = conn.execute(
        """
        SELECT name, hash, latest_committer, latest_commit_message, latest_commit_date
        FROM dolt_branches
        ORDER BY CASE WHEN name = 'main' THEN 0 ELSE 1 END, name
        """
    ).fetchall()
    branches = [
        {
            "name": r["name"],
            "hash": r["hash"],
            "latest_committer": r["latest_committer"],
            "latest_commit_message": r["latest_commit_message"],
            "latest_commit_date": _serialize_dt(r["latest_commit_date"]),
            "is_active": r["name"] == active,
        }
        for r in branch_rows
    ]
    log_rows = conn.execute(
        "SELECT commit_hash, committer, date, message FROM dolt_log ORDER BY date DESC LIMIT 15"
    ).fetchall()
    commits = [
        {
            "commit_hash": r["commit_hash"],
            "committer": r["committer"],
            "date": _serialize_dt(r["date"]),
            "message": r["message"],
        }
        for r in log_rows
    ]
    return {"active_branch": active, "branches": branches, "commits": commits}


class BranchCreateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=63)
    from_branch: str | None = None
    checkout: bool = True


class BranchCheckoutIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=63)


class BranchMergeIn(BaseModel):
    source_branch: str = Field(..., min_length=1, max_length=63)
    target_branch: str = Field(default="main", min_length=1, max_length=63)
    checkout_target: bool = True


class BranchResetIn(BaseModel):
    commit_hash: str = Field(..., min_length=4, max_length=64)
    branch: str | None = None


@router.get("")
def list_branches() -> dict:
    active = get_active_branch()
    with get_connection(branch=active) as conn:
        return _list_branches_and_log(conn, active)


@router.post("", status_code=201)
def create_branch(payload: BranchCreateIn) -> dict:
    name = _validate_branch_name(payload.name)
    source = _validate_branch_name(payload.from_branch) if payload.from_branch else get_active_branch()

    with get_connection(branch=source) as conn:
        existing = conn.execute("SELECT name FROM dolt_branches WHERE name = %s", (name,)).fetchone()
        if existing is not None:
            raise HTTPException(status_code=409, detail=f"Branch '{name}' already exists")
        src_exists = conn.execute("SELECT name FROM dolt_branches WHERE name = %s", (source,)).fetchone()
        if src_exists is None:
            raise HTTPException(status_code=404, detail=f"Source branch '{source}' not found")
        conn.execute("CALL DOLT_BRANCH(%s, %s)", (name, source))

    active = name if payload.checkout else get_active_branch()
    if payload.checkout:
        set_active_branch(name)

    with get_connection(branch=active) as conn:
        return _list_branches_and_log(conn, active)


@router.post("/checkout")
def checkout_branch(payload: BranchCheckoutIn) -> dict:
    name = _validate_branch_name(payload.name)
    with get_connection(branch=get_active_branch()) as conn:
        exists = conn.execute("SELECT name FROM dolt_branches WHERE name = %s", (name,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail=f"Branch '{name}' not found")

    set_active_branch(name)
    with get_connection(branch=name) as conn:
        return _list_branches_and_log(conn, name)


@router.delete("/{name}")
def delete_branch(name: str) -> dict:
    clean = _validate_branch_name(name)
    active = get_active_branch()
    if clean == "main":
        raise HTTPException(status_code=400, detail="Cannot delete 'main' branch")
    if clean == active:
        raise HTTPException(status_code=400, detail="Cannot delete currently active branch; checkout another branch first")

    with get_connection(branch=active) as conn:
        exists = conn.execute("SELECT name FROM dolt_branches WHERE name = %s", (clean,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail=f"Branch '{clean}' not found")
        conn.execute("CALL DOLT_BRANCH('-D', %s)", (clean,))
        return _list_branches_and_log(conn, active)


@router.post("/merge")
def merge_branch(payload: BranchMergeIn) -> dict:
    source = _validate_branch_name(payload.source_branch)
    target = _validate_branch_name(payload.target_branch)
    if source == target:
        raise HTTPException(status_code=400, detail="Source and target branches must differ")

    with get_connection(branch=target) as conn:
        for b in (source, target):
            if conn.execute("SELECT name FROM dolt_branches WHERE name = %s", (b,)).fetchone() is None:
                raise HTTPException(status_code=404, detail=f"Branch '{b}' not found")
        res = conn.execute(
            "CALL DOLT_MERGE(%s, '--author', 'Runway <runway@local>')",
            (source,),
        ).fetchone()
        conflicts = int(res.get("conflicts", 0)) if res else 0
        if conflicts > 0:
            conn.execute("CALL DOLT_MERGE('--abort')")
            raise HTTPException(
                status_code=409,
                detail=f"Merge conflict ({conflicts} table(s)) merging '{source}' into '{target}'.",
            )

    active = target if payload.checkout_target else get_active_branch()
    if payload.checkout_target:
        set_active_branch(target)

    with get_connection(branch=active) as conn:
        state = _list_branches_and_log(conn, active)
    state["merged"] = {"source": source, "target": target, "fast_forward": int(res.get("fast_forward", 0)) if res else 0}
    return state


@router.post("/reset")
def reset_branch(payload: BranchResetIn) -> dict:
    target = _validate_branch_name(payload.branch) if payload.branch else get_active_branch()
    commit_hash = payload.commit_hash.strip()

    with get_connection(branch=target) as conn:
        if conn.execute("SELECT name FROM dolt_branches WHERE name = %s", (target,)).fetchone() is None:
            raise HTTPException(status_code=404, detail=f"Branch '{target}' not found")
        found = conn.execute(
            "SELECT commit_hash FROM dolt_log WHERE commit_hash = %s",
            (commit_hash,),
        ).fetchone()
        if found is None:
            raise HTTPException(status_code=404, detail=f"Commit '{commit_hash}' not found on branch '{target}'")
        conn.execute("CALL DOLT_RESET('--hard', %s)", (commit_hash,))
        return _list_branches_and_log(conn, target)


@router.get("/compare")
def compare_branches(
    base: str = Query(default="main"),
    target: str | None = Query(default=None),
    horizon_days: int = Query(default=30, ge=7, le=365),
) -> dict:
    base_name = _validate_branch_name(base)
    target_name = _validate_branch_name(target) if target else get_active_branch()

    with get_connection(branch=base_name) as conn:
        for b in (base_name, target_name):
            if conn.execute("SELECT name FROM dolt_branches WHERE name = %s", (b,)).fetchone() is None:
                raise HTTPException(status_code=404, detail=f"Branch '{b}' not found")

        table_diffs: list[dict] = []
        for tbl in DIFF_TABLES:
            rows = conn.execute(
                f"SELECT * FROM dolt_diff(%s, %s, %s)",
                (base_name, target_name, tbl),
            ).fetchall()
            for r in rows:
                diff_type = r.get("diff_type")
                label = (
                    r.get("to_name")
                    or r.get("from_name")
                    or r.get("to_currency")
                    or r.get("from_currency")
                    or f"#{r.get('to_id') or r.get('from_id') or ''}"
                )
                changes: list[str] = []
                if diff_type == "modified":
                    for k, v in r.items():
                        if k.startswith("from_") and not k.endswith("updated_at"):
                            col = k[5:]
                            to_v = r.get(f"to_{col}")
                            if v != to_v:
                                changes.append(f"{col}: {v} → {to_v}")
                table_diffs.append(
                    {
                        "table": tbl,
                        "diff_type": diff_type,
                        "label": label,
                        "changes": changes,
                    }
                )

    base_proj = compute_projection_for_branch(horizon_days=horizon_days, branch=base_name)
    target_proj = compute_projection_for_branch(horizon_days=horizon_days, branch=target_name)

    bs = base_proj["summary"]
    ts = target_proj["summary"]
    base_end = base_proj["daily_series"][-1]["closing_balance"] if base_proj["daily_series"] else 0.0
    target_end = target_proj["daily_series"][-1]["closing_balance"] if target_proj["daily_series"] else 0.0

    return {
        "base_branch": base_name,
        "target_branch": target_name,
        "horizon_days": horizon_days,
        "deltas": {
            "daily_safe_to_spend": round(ts["daily_safe_to_spend"] - bs["daily_safe_to_spend"], 2),
            "horizon_trough_balance": round(ts["horizon_trough_balance"] - bs["horizon_trough_balance"], 2),
            "spendable_cash": round(ts["spendable_cash"] - bs["spendable_cash"], 2),
            "monthly_free_cashflow": round(ts["monthly_free_cashflow"] - bs["monthly_free_cashflow"], 2),
            "ending_balance": round(target_end - base_end, 2),
        },
        "base": base_proj,
        "target": target_proj,
        "diffs": table_diffs,
    }
