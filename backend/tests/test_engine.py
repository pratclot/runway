from datetime import date

from backend.app.engine import build_projection


def test_daily_safe_to_spend_respects_cc_due_before_payday():
    accounts = [
        {"id": 1, "name": "Main Checking", "bucket": "spendable", "balance": 3000.0, "currency": "EUR"},
        {"id": 2, "name": "Emergency", "bucket": "reserve", "balance": 5000.0, "currency": "EUR"},
    ]
    cards = [
        {
            "id": 1,
            "name": "Visa Gold",
            "currency": "EUR",
            "statement_balance": 1200.0,
            "current_balance": 1500.0,
            "due_day": 5,
            "payoff_mode": "full_statement",
            "minimum_payment": 50.0,
            "custom_payment": 0.0,
            "last_paid_date": None,
        }
    ]
    cashflows = [
        {
            "id": 1,
            "name": "Rent",
            "kind": "expense",
            "amount": 1000.0,
            "currency": "EUR",
            "frequency": "monthly",
            "start_date": "2026-01-01",
            "day_of_month": 10,
            "end_date": None,
            "is_active": 1,
            "category": "Housing",
        },
        {
            "id": 2,
            "name": "Salary",
            "kind": "income",
            "amount": 3200.0,
            "currency": "EUR",
            "frequency": "monthly",
            "start_date": "2026-01-01",
            "day_of_month": 15,
            "end_date": None,
            "is_active": 1,
            "category": "Income",
        },
    ]

    # Today = 2026-11-01.
    # Day 4 (Nov 5): Visa Gold -1200 -> 1800
    # Day 9 (Nov 10): Rent -1000 -> 800
    # Day 14 (Nov 15): Salary +3200 -> 4000
    # Safety buffer = 500 -> discretionary pool = 800 - 500 = 300 across 14 days -> 21.43/day
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=cashflows,
        base_currency="EUR",
        safety_buffer=500.0,
        rates={"EUR": 1.0},
        today=date(2026, 11, 1),
        horizon_days=30,
    )
    s = res["summary"]
    assert s["spendable_cash"] == 3000.0
    assert s["reserve_cash"] == 5000.0
    assert s["total_cc_debt"] == 1500.0
    assert s["net_liquid_cash"] == 6500.0
    assert s["bottleneck_date"] == "2026-11-10"
    assert s["bottleneck_balance"] == 800.0
    assert s["discretionary_pool"] == 300.0
    assert s["days_until_next_income"] == 14
    assert s["daily_safe_to_spend"] == round(300.0 / 14, 2)
    assert res["warnings"] == []


def test_multi_currency_and_mark_paid_skips_current_cycle():
    accounts = [
        {"id": 1, "name": "USD Checking", "bucket": "spendable", "balance": 1000.0, "currency": "USD"},
    ]
    cards = [
        {
            "id": 1,
            "name": "USD Card",
            "currency": "USD",
            "statement_balance": 500.0,
            "current_balance": 500.0,
            "due_day": 10,
            "payoff_mode": "full_statement",
            "minimum_payment": 25.0,
            "custom_payment": 0.0,
            "last_paid_date": "2026-11-02",  # paid 8 days before Nov 10 due date
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=[],
        base_currency="EUR",
        safety_buffer=0.0,
        rates={"EUR": 1.0, "USD": 0.90},
        today=date(2026, 11, 3),
        horizon_days=30,
    )
    assert res["summary"]["spendable_cash"] == 900.0
    # No CC payment event should be emitted for Nov 10 because last_paid_date is Nov 2
    cc_events = [
        ev
        for day in res["daily_series"]
        for ev in day["events"]
        if ev["source_type"] == "credit_card"
    ]
    assert cc_events == []


def test_negative_balance_warning_emitted():
    accounts = [
        {"id": 1, "name": "Checking", "bucket": "spendable", "balance": 200.0, "currency": "EUR"},
    ]
    cards = [
        {
            "id": 1,
            "name": "Amex",
            "currency": "EUR",
            "statement_balance": 500.0,
            "current_balance": 500.0,
            "due_day": 5,
            "payoff_mode": "full_statement",
            "minimum_payment": 35.0,
            "custom_payment": 0.0,
            "last_paid_date": None,
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=[],
        base_currency="EUR",
        safety_buffer=100.0,
        rates={"EUR": 1.0},
        today=date(2026, 11, 1),
        horizon_days=15,
    )
    assert len(res["warnings"]) == 1
    assert res["warnings"][0]["level"] == "critical"
    assert res["warnings"][0]["date"] == "2026-11-05"
    assert res["summary"]["daily_safe_to_spend"] == 0.0


def test_locked_deposit_excluded_until_maturity_date():
    accounts = [
        {"id": 1, "name": "Checking", "bucket": "spendable", "balance": 1000.0, "currency": "EUR"},
        {
            "id": 2,
            "name": "3M Term Deposit",
            "bucket": "locked",
            "balance": 5000.0,
            "currency": "EUR",
            "maturity_date": "2026-11-15",
        },
    ]
    res = build_projection(
        accounts=accounts,
        cards=[],
        cashflows=[],
        base_currency="EUR",
        safety_buffer=0.0,
        rates={"EUR": 1.0},
        today=date(2026, 11, 1),
        horizon_days=20,
    )
    s = res["summary"]
    assert s["spendable_cash"] == 1000.0
    assert s["locked_cash"] == 5000.0
    assert s["total_assets"] == 6000.0
    # On Nov 15 (day 14), deposit matures and adds 5000 to spendable balance
    nov15 = next(d for d in res["daily_series"] if d["date"] == "2026-11-15")
    assert nov15["closing_balance"] == 6000.0
    assert nov15["events"][0]["source_type"] == "deposit_maturity"


def test_yield_account_emits_daily_interest():
    accounts = [
        {
            "id": 1,
            "name": "Daily Yield",
            "account_type": "yield_account",
            "bucket": "spendable",
            "balance": 1000.0,
            "currency": "EUR",
            "daily_interest": 10.0,
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=[],
        cashflows=[],
        base_currency="EUR",
        safety_buffer=0.0,
        rates={"EUR": 1.0},
        today=date(2026, 11, 1),
        horizon_days=5,
    )
    assert res["daily_series"][0]["closing_balance"] == 1000.0
    assert res["daily_series"][5]["closing_balance"] == 1050.0
    assert res["summary"]["monthly_income"] == round(10.0 * (365.0 / 12.0), 2)


def test_dolt_init_db_seeds_defaults(monkeypatch):
    import uuid
    from backend.app.db import _connect_raw, get_connection, init_db

    db_name = f"runway_test_{uuid.uuid4().hex[:10]}"
    monkeypatch.setenv("DOLT_DATABASE", db_name)
    monkeypatch.setenv("DOLT_ACTIVE_BRANCH", "main")
    monkeypatch.setenv("DOLT_SKIP_SQLITE_MIGRATION", "1")
    init_db()
    try:
        with get_connection() as conn:
            row = conn.execute("SELECT base_currency FROM settings WHERE id = 1").fetchone()
            assert row["base_currency"] == "EUR"
    finally:
        raw = _connect_raw()
        try:
            with raw.cursor() as cur:
                cur.execute(f"DROP DATABASE IF EXISTS `{db_name}`")
            raw.commit()
        finally:
            raw.close()


def test_credit_card_grace_period_next_due_date_and_cycle_days():
    accounts = [
        {"id": 1, "name": "Checking", "account_type": "checking", "bucket": "spendable", "balance": 100000.0, "currency": "RUB"}
    ]
    cards = [
        {
            "id": 1,
            "name": "60+14 Card",
            "currency": "RUB",
            "statement_balance": 20000.0,
            "current_balance": 35000.0,
            "due_day": 15,
            "next_due_date": "2026-12-15",
            "cycle_days": 60,
            "payoff_mode": "full_statement",
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=[],
        base_currency="RUB",
        safety_buffer=0.0,
        rates={"RUB": 1.0},
        today=date(2026, 11, 1),
        horizon_days=120,
    )
    dec15 = next(d for d in res["daily_series"] if d["date"] == "2026-12-15")
    feb13 = next(d for d in res["daily_series"] if d["date"] == "2027-02-13")
    assert dec15["events"][0]["amount_base"] == -20000.0
    assert feb13["events"][0]["amount_base"] == -15000.0


def test_credit_card_grace_period_with_monthly_minimum():
    accounts = [
        {"id": 1, "name": "Checking", "account_type": "checking", "bucket": "spendable", "balance": 100000.0, "currency": "RUB"}
    ]
    cards = [
        {
            "id": 1,
            "name": "Grace + Min Card",
            "currency": "RUB",
            "statement_balance": 20000.0,
            "current_balance": 35000.0,
            "credit_limit": 100000.0,
            "due_day": 15,
            "next_due_date": "2026-12-28",
            "cycle_days": 60,
            "payoff_mode": "full_statement",
            "minimum_payment": 1500.0,
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=[],
        base_currency="RUB",
        safety_buffer=0.0,
        rates={"RUB": 1.0},
        today=date(2026, 11, 1),
        horizon_days=120,
    )
    nov15 = next(d for d in res["daily_series"] if d["date"] == "2026-11-15")
    dec15 = next(d for d in res["daily_series"] if d["date"] == "2026-12-15")
    dec28 = next(d for d in res["daily_series"] if d["date"] == "2026-12-28")
    feb26 = next(d for d in res["daily_series"] if d["date"] == "2027-02-26")
    assert nov15["events"][0]["amount_base"] == -1500.0
    assert dec15["events"][0]["amount_base"] == -1500.0
    assert dec28["events"][0]["amount_base"] == -17000.0
    assert feb26["events"][0]["amount_base"] == -15000.0


def test_floating_due_day_card():
    accounts = [
        {"id": 1, "name": "Checking", "account_type": "checking", "bucket": "spendable", "balance": 50000.0, "currency": "RUB"}
    ]
    cards = [
        {
            "id": 1,
            "name": "Floating Card",
            "currency": "RUB",
            "statement_balance": 10000.0,
            "current_balance": 10000.0,
            "due_day": None,
            "next_due_date": None,
            "cycle_days": 60,
            "payoff_mode": "full_statement",
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=[],
        base_currency="RUB",
        safety_buffer=0.0,
        rates={"RUB": 1.0},
        today=date(2026, 11, 1),
        horizon_days=30,
    )
    assert res["summary"]["total_cc_debt"] == 10000.0
    assert all(len(d["events"]) == 0 for d in res["daily_series"])


def test_cc_funded_expense_defers_cash_to_card_due_date():
    accounts = [
        {"id": 1, "name": "Checking", "account_type": "checking", "bucket": "spendable", "balance": 1000.0, "currency": "EUR"}
    ]
    cards = [
        {
            "id": 10,
            "name": "Visa",
            "currency": "EUR",
            "statement_balance": 200.0,
            "current_balance": 200.0,
            "due_day": 15,
            "payoff_mode": "full_statement",
        }
    ]
    cashflows = [
        {
            "id": 1,
            "name": "Groceries",
            "kind": "expense",
            "amount": 150.0,
            "currency": "EUR",
            "frequency": "one_off",
            "start_date": "2026-11-10",
            "credit_card_id": 10,
            "is_active": 1,
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=cashflows,
        base_currency="EUR",
        safety_buffer=0.0,
        rates={"EUR": 1.0},
        today=date(2026, 11, 1),
        horizon_days=60,
    )
    nov10 = next(d for d in res["daily_series"] if d["date"] == "2026-11-10")
    nov15 = next(d for d in res["daily_series"] if d["date"] == "2026-11-15")
    dec15 = next(d for d in res["daily_series"] if d["date"] == "2026-12-15")

    assert nov10["net_change"] == 0.0
    assert nov10["closing_balance"] == 1000.0
    assert nov10["events"][0]["kind"] == "cc_charge"
    assert nov10["events"][0]["original_amount"] == 150.0

    assert nov15["net_change"] == -200.0
    assert nov15["closing_balance"] == 800.0

    assert dec15["net_change"] == -150.0
    assert dec15["closing_balance"] == 650.0


def test_generic_cc_expense_uses_highest_available_card():
    accounts = [
        {"id": 1, "name": "Checking", "account_type": "checking", "bucket": "spendable", "balance": 1000.0, "currency": "EUR"}
    ]
    cards = [
        {
            "id": 1,
            "name": "Low Avail",
            "currency": "EUR",
            "statement_balance": 0.0,
            "current_balance": 900.0,
            "credit_limit": 1000.0,
            "due_day": 10,
            "payoff_mode": "full_statement",
        },
        {
            "id": 2,
            "name": "High Avail",
            "currency": "EUR",
            "statement_balance": 0.0,
            "current_balance": 100.0,
            "credit_limit": 2000.0,
            "due_day": 20,
            "payoff_mode": "full_statement",
        },
    ]
    cashflows = [
        {
            "id": 1,
            "name": "Dining",
            "kind": "expense",
            "amount": 120.0,
            "currency": "EUR",
            "frequency": "one_off",
            "start_date": "2026-11-05",
            "payment_method": "cc",
            "credit_card_id": None,
            "is_active": 1,
        }
    ]
    res = build_projection(
        accounts=accounts,
        cards=cards,
        cashflows=cashflows,
        base_currency="EUR",
        safety_buffer=0.0,
        rates={"EUR": 1.0},
        today=date(2026, 11, 1),
        horizon_days=60,
    )
    nov05 = next(d for d in res["daily_series"] if d["date"] == "2026-11-05")
    dec20 = next(d for d in res["daily_series"] if d["date"] == "2026-12-20")
    assert nov05["net_change"] == 0.0
    assert nov05["events"][0]["kind"] == "cc_charge"
    assert dec20["net_change"] == -220.0  # 100 existing unbilled + 120 generic CC charge



