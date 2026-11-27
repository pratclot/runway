import json
import uuid

import pytest
from fastapi.testclient import TestClient

from backend.app.db import _connect_raw, init_db
from backend.app.main import app


@pytest.fixture()
def client(monkeypatch):
    db_name = f"runway_test_{uuid.uuid4().hex[:10]}"
    monkeypatch.setenv("DOLT_DATABASE", db_name)
    monkeypatch.setenv("DOLT_ACTIVE_BRANCH", "")
    monkeypatch.setenv("DOLT_SKIP_SQLITE_MIGRATION", "1")
    init_db()
    with TestClient(app) as c:
        yield c
    raw = _connect_raw()
    try:
        with raw.cursor() as cur:
            cur.execute(f"DROP DATABASE IF EXISTS `{db_name}`")
        raw.commit()
    finally:
        raw.close()


def test_crud_and_projection_and_backup_restore(client: TestClient):
    # Create liquid account
    r = client.post(
        "/api/accounts",
        json={
            "name": "Main Checking",
            "account_type": "checking",
            "bucket": "spendable",
            "balance": 2500.0,
            "currency": "EUR",
        },
    )
    assert r.status_code == 201
    acc_id = r.json()["id"]

    # Patch balance
    r = client.patch(f"/api/accounts/{acc_id}/balance", json={"balance": 3000.0})
    assert r.status_code == 200
    assert r.json()["balance"] == 3000.0

    # Create credit card
    r = client.post(
        "/api/cards",
        json={
            "name": "Mastercard",
            "currency": "EUR",
            "statement_balance": 600.0,
            "current_balance": 800.0,
            "due_day": 28,
            "payoff_mode": "full_statement",
        },
    )
    assert r.status_code == 201
    card_id = r.json()["id"]

    # Create cashflow
    r = client.post(
        "/api/cashflows",
        json={
            "name": "Paycheck",
            "kind": "income",
            "amount": 3000.0,
            "currency": "EUR",
            "frequency": "monthly",
            "start_date": "2026-01-01",
            "day_of_month": 1,
        },
    )
    assert r.status_code == 201

    # Projection endpoint
    r = client.get("/api/projection?horizon_days=30")
    assert r.status_code == 200
    proj = r.json()
    assert proj["summary"]["spendable_cash"] == 3000.0
    assert proj["summary"]["total_cc_debt"] == 800.0
    assert len(proj["daily_series"]) == 31

    # Download backup
    b = client.get("/api/backup/download")
    assert b.status_code == 200
    backup_bytes = b.content
    parsed = json.loads(backup_bytes.decode("utf-8"))
    assert "liquid_accounts" in parsed and len(parsed["credit_cards"]) == 1

    # Mutate state: delete card
    d = client.delete(f"/api/cards/{card_id}")
    assert d.status_code == 204
    assert len(client.get("/api/cards").json()) == 0

    # Restore backup
    res = client.post(
        "/api/backup/restore",
        files={"file": ("backup.json", backup_bytes, "application/json")},
    )
    assert res.status_code == 200
    assert len(client.get("/api/cards").json()) == 1

    # Reject invalid restore file
    bad = client.post(
        "/api/backup/restore",
        files={"file": ("bad.json", b"not json", "application/octet-stream")},
    )
    assert bad.status_code == 400


def test_dolt_branching_and_what_if_compare(client: TestClient, monkeypatch):
    # Remove DOLT_ACTIVE_BRANCH override so set_active_branch works
    monkeypatch.delenv("DOLT_ACTIVE_BRANCH", raising=False)

    # Seed main
    r = client.post(
        "/api/accounts",
        json={
            "name": "Checking",
            "account_type": "checking",
            "bucket": "spendable",
            "balance": 5000.0,
            "currency": "EUR",
        },
    )
    assert r.status_code == 201

    # Create and checkout what-if branch
    br = client.post("/api/branches", json={"name": "buy-laptop", "checkout": True})
    assert br.status_code == 201
    assert br.json()["active_branch"] == "buy-laptop"

    # Add hypothetical one-off expense on branch
    cf = client.post(
        "/api/cashflows",
        json={
            "name": "New Laptop",
            "kind": "expense",
            "amount": 1500.0,
            "currency": "EUR",
            "frequency": "one_off",
            "start_date": "2026-11-28",
        },
    )
    assert cf.status_code == 201

    # Compare buy-laptop vs main
    cmp_res = client.get("/api/branches/compare?base=main&target=buy-laptop&horizon_days=30")
    assert cmp_res.status_code == 200
    cmp_data = cmp_res.json()
    assert cmp_data["deltas"]["ending_balance"] == -1500.0
    assert any(d["table"] == "cashflow_items" and d["diff_type"] == "added" for d in cmp_data["diffs"])

    # Checkout main: New Laptop should NOT exist on main
    co = client.post("/api/branches/checkout", json={"name": "main"})
    assert co.status_code == 200
    assert co.json()["active_branch"] == "main"
    assert len(client.get("/api/cashflows").json()) == 0

    # Merge buy-laptop into main
    mg = client.post("/api/branches/merge", json={"source_branch": "buy-laptop", "target_branch": "main"})
    assert mg.status_code == 200
    assert len(client.get("/api/cashflows").json()) == 1

    # Rollback main to commit before merge
    commits = mg.json()["commits"]
    assert len(commits) >= 2
    prev_hash = commits[1]["commit_hash"]
    rb = client.post("/api/branches/reset", json={"commit_hash": prev_hash, "branch": "main"})
    assert rb.status_code == 200
    assert len(client.get("/api/cashflows").json()) == 0

    # Delete buy-laptop
    dl = client.delete("/api/branches/buy-laptop")
    assert dl.status_code == 200
    assert all(b["name"] != "buy-laptop" for b in dl.json()["branches"])
