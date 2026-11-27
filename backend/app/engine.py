from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

from .fx import convert_to_base


@dataclass
class ProjectionEvent:
    event_date: date
    title: str
    kind: str  # 'income' | 'expense' | 'cc_payment'
    amount_base: float  # positive for income, negative for expense/cc_payment
    original_amount: float
    currency: str
    source_id: int
    source_type: str  # 'cashflow' | 'credit_card'
    category: str = ""


def _clamp_day(year: int, month: int, day: int) -> int:
    last_day = calendar.monthrange(year, month)[1]
    if day == -1:
        return last_day
    return max(1, min(day, last_day))


def _parse_date(value: str | None) -> date | None:
    if not value:
        return None
    return date.fromisoformat(value)


def _add_months(year: int, month: int, delta: int) -> tuple[int, int]:
    total = (year * 12 + (month - 1)) + delta
    return total // 12, (total % 12) + 1


def expand_cashflow_dates(item: dict[str, Any], window_start: date, window_end: date) -> list[date]:
    """Expand a cashflow item into concrete dates within [window_start, window_end]."""
    if not item.get("is_active", 1):
        return []

    start_d = _parse_date(item["start_date"])
    if start_d is None:
        return []
    end_d = _parse_date(item.get("end_date"))
    effective_end = min(window_end, end_d) if end_d else window_end
    if effective_end < window_start or start_d > effective_end:
        return []

    freq = item["frequency"]
    results: list[date] = []

    if freq == "one_off":
        if window_start <= start_d <= effective_end:
            results.append(start_d)
        return results

    if freq in ("weekly", "biweekly"):
        step = timedelta(days=7 if freq == "weekly" else 14)
        cur = start_d
        if cur < window_start:
            days_diff = (window_start - cur).days
            jumps = days_diff // step.days
            cur += step * jumps
            while cur < window_start:
                cur += step
        while cur <= effective_end:
            results.append(cur)
            cur += step
        return results

    if freq == "monthly":
        dom = item.get("day_of_month")
        target_day = dom if dom is not None else start_d.day
        y, m = start_d.year, start_d.month
        if (y, m) < (window_start.year, window_start.month):
            y, m = window_start.year, window_start.month
        while (y, m) <= (effective_end.year, effective_end.month):
            d = date(y, m, _clamp_day(y, m, target_day))
            if max(window_start, start_d) <= d <= effective_end:
                results.append(d)
            y, m = _add_months(y, m, 1)
        return results

    if freq == "yearly":
        y = max(start_d.year, window_start.year)
        while y <= effective_end.year:
            d = date(y, start_d.month, _clamp_day(y, start_d.month, start_d.day))
            if max(window_start, start_d) <= d <= effective_end:
                results.append(d)
            y += 1
        return results

    return results


def expand_credit_card_events(
    card: dict[str, Any],
    window_start: date,
    window_end: date,
    base_currency: str,
    rates: dict[str, float],
    extra_charges: list[tuple[date, float]] | None = None,
) -> list[ProjectionEvent]:
    """Generate scheduled credit card payment events within [window_start, window_end]."""
    due_day_raw = card.get("due_day")
    due_day = int(due_day_raw) if due_day_raw is not None else None
    last_paid = _parse_date(card.get("last_paid_date"))
    statement_bal = float(card.get("statement_balance", 0.0))
    current_bal = float(card.get("current_balance", 0.0))
    total_owed = max(statement_bal, current_bal)
    payoff_mode = card.get("payoff_mode", "full_statement")
    min_pay = float(card.get("minimum_payment", 0.0))
    custom_pay = float(card.get("custom_payment", 0.0))
    currency = card["currency"].upper()

    due_dates: list[date] = []
    next_due = _parse_date(card.get("next_due_date"))
    cycle_days = max(1, int(card.get("cycle_days") or 30))

    if next_due is not None:
        d = next_due
        while d <= window_end:
            if d >= window_start:
                if last_paid is not None and 0 <= (d - last_paid).days <= 20:
                    pass
                else:
                    due_dates.append(d)
            d += timedelta(days=cycle_days)
    else:
        if due_day is not None:
            y, m = window_start.year, window_start.month
            while (y, m) <= (window_end.year, window_end.month):
                d = date(y, m, _clamp_day(y, m, due_day))
                if window_start <= d <= window_end:
                    # Skip if already marked paid within the last 20 days of this due date
                    if last_paid is not None and 0 <= (d - last_paid).days <= 20:
                        pass
                    else:
                        due_dates.append(d)
                y, m = _add_months(y, m, 1)

    events: list[ProjectionEvent] = []
    remaining_owed = total_owed
    remaining_stmt = statement_bal
    unbilled = max(0.0, current_bal - statement_bal)
    unbilled_pool = unbilled
    charges = sorted(extra_charges or [], key=lambda x: x[0])
    charge_idx = 0

    if next_due is not None and due_day is not None and payoff_mode == "full_statement" and min_pay > 0:
        y, m = window_start.year, window_start.month
        interim_end = min(window_end, next_due - timedelta(days=1))
        while (y, m) <= (interim_end.year, interim_end.month):
            md = date(y, m, _clamp_day(y, m, due_day))
            if window_start <= md <= interim_end and remaining_stmt > 0:
                if last_paid is not None and 0 <= (md - last_paid).days <= 20:
                    pass
                else:
                    amt = min(remaining_stmt, min_pay)
                    amt_base = convert_to_base(amt, currency, base_currency, rates)
                    events.append(
                        ProjectionEvent(
                            event_date=md,
                            title=f"{card['name']} (Minimum)",
                            kind="cc_payment",
                            amount_base=-round(amt_base, 2),
                            original_amount=round(amt, 2),
                            currency=currency,
                            source_id=int(card["id"]),
                            source_type="credit_card",
                            category="Credit Card",
                        )
                    )
                    remaining_stmt = max(0.0, remaining_stmt - amt)
                    remaining_owed = max(0.0, remaining_owed - amt)
            y, m = _add_months(y, m, 1)

    for idx, d in enumerate(due_dates):
        if remaining_owed <= 0 and unbilled_pool <= 0 and charge_idx >= len(charges):
            break

        if payoff_mode != "full_statement":
            while charge_idx < len(charges) and charges[charge_idx][0] <= d:
                remaining_owed += charges[charge_idx][1]
                charge_idx += 1

        if payoff_mode == "full_statement":
            if idx == 0:
                amt = remaining_stmt
                label = f"{card['name']} (Statement)"
            else:
                prev_due = due_dates[idx - 1]
                while charge_idx < len(charges) and charges[charge_idx][0] <= prev_due:
                    unbilled_pool += charges[charge_idx][1]
                    remaining_owed += charges[charge_idx][1]
                    charge_idx += 1
                amt = unbilled_pool
                unbilled_pool = 0.0
                label = f"{card['name']} (Unbilled)"
        elif payoff_mode == "minimum":
            amt = min(remaining_owed, min_pay)
            label = f"{card['name']} (Minimum)"
        else:  # custom
            amt = min(remaining_owed, custom_pay)
            label = f"{card['name']} (Custom)"

        if amt > 0:
            amt_base = convert_to_base(amt, currency, base_currency, rates)
            events.append(
                ProjectionEvent(
                    event_date=d,
                    title=label,
                    kind="cc_payment",
                    amount_base=-round(amt_base, 2),
                    original_amount=round(amt, 2),
                    currency=currency,
                    source_id=int(card["id"]),
                    source_type="credit_card",
                    category="Credit Card",
                )
            )
            remaining_owed = max(0.0, remaining_owed - amt)

    return events


def monthly_equivalent(amount_base: float, frequency: str) -> float:
    if frequency == "monthly":
        return amount_base
    if frequency == "weekly":
        return amount_base * (52.0 / 12.0)
    if frequency == "biweekly":
        return amount_base * (26.0 / 12.0)
    if frequency == "yearly":
        return amount_base / 12.0
    return 0.0  # one_off excluded from recurring monthly rate


def build_projection(
    accounts: list[dict[str, Any]],
    cards: list[dict[str, Any]],
    cashflows: list[dict[str, Any]],
    base_currency: str,
    safety_buffer: float,
    rates: dict[str, float],
    today: date | None = None,
    horizon_days: int = 30,
) -> dict[str, Any]:
    """Compute liquid summary, daily balances, trough, daily safe-to-spend, and warnings."""
    ref_today = today or date.today()
    horizon_end = ref_today + timedelta(days=horizon_days)
    base = base_currency.upper()
    fx_warnings: list[str] = []

    def safe_convert(amount: float, cur: str, label: str) -> float:
        try:
            return convert_to_base(amount, cur, base, rates)
        except ValueError as exc:
            fx_warnings.append(f"{label}: {exc}")
            return 0.0

    spendable_cash = 0.0
    reserve_cash = 0.0
    locked_cash = 0.0
    monthly_income = 0.0
    monthly_expenses = 0.0
    events: list[ProjectionEvent] = []

    for acc in accounts:
        val = safe_convert(float(acc["balance"]), acc["currency"], acc["name"])
        daily_inc = float(acc.get("daily_interest") or 0.0)
        daily_inc_base = safe_convert(daily_inc, acc["currency"], acc["name"]) if daily_inc > 0 else 0.0

        if daily_inc_base > 0:
            monthly_income += daily_inc_base * (365.0 / 12.0)

        if acc["bucket"] == "spendable":
            spendable_cash += val
            if daily_inc_base > 0:
                for offset in range(1, horizon_days + 1):
                    events.append(
                        ProjectionEvent(
                            event_date=ref_today + timedelta(days=offset),
                            title=f"{acc['name']} (Daily Interest)",
                            kind="income",
                            amount_base=round(daily_inc_base, 2),
                            original_amount=round(daily_inc, 2),
                            currency=acc["currency"].upper(),
                            source_id=int(acc["id"]),
                            source_type="yield_account",
                            category="Daily Interest",
                        )
                    )
        elif acc["bucket"] == "reserve":
            reserve_cash += val
        else:
            locked_cash += val
            mat_date = _parse_date(acc.get("maturity_date"))
            if mat_date is not None and ref_today <= mat_date <= horizon_end:
                days_to_mat = max(0, (mat_date - ref_today).days)
                payout_orig = float(acc["balance"]) + (daily_inc * days_to_mat)
                payout_base = val + (daily_inc_base * days_to_mat)
                if payout_base > 0:
                    events.append(
                        ProjectionEvent(
                            event_date=mat_date,
                            title=f"{acc['name']} (Maturity)",
                            kind="income",
                            amount_base=round(payout_base, 2),
                            original_amount=round(payout_orig, 2),
                            currency=acc["currency"].upper(),
                            source_id=int(acc["id"]),
                            source_type="deposit_maturity",
                            category="Deposit Maturity",
                        )
                    )

    total_liquid = spendable_cash + reserve_cash
    total_assets = total_liquid + locked_cash

    total_cc_debt = 0.0
    for card in cards:
        owed = max(float(card["statement_balance"]), float(card["current_balance"]))
        total_cc_debt += safe_convert(owed, card["currency"], card["name"])

    net_liquid_cash = total_liquid - total_cc_debt
    net_worth = total_assets - total_cc_debt

    cards_by_id = {int(c["id"]): c for c in cards}
    scheduled_cards = [
        c for c in cards
        if c.get("due_day") is not None or c.get("next_due_date")
    ]
    fallback_card = (
        max(
            scheduled_cards,
            key=lambda c: float(c.get("credit_limit") or 0.0)
            - max(float(c.get("statement_balance") or 0.0), float(c.get("current_balance") or 0.0)),
        )
        if scheduled_cards
        else None
    )
    card_charges: dict[int, list[tuple[date, float]]] = {}

    for item in cashflows:
        if not item.get("is_active", 1):
            continue
        amt_base = safe_convert(float(item["amount"]), item["currency"], item["name"])
        if item["kind"] == "income":
            monthly_income += monthly_equivalent(amt_base, item["frequency"])
        else:
            monthly_expenses += monthly_equivalent(amt_base, item["frequency"])

        raw_cc_id = item.get("credit_card_id")
        cc_id = int(raw_cc_id) if raw_cc_id is not None else None
        is_cc = item["kind"] == "expense" and (item.get("payment_method") == "cc" or (cc_id is not None and cc_id in cards_by_id))
        if is_cc:
            target_card = cards_by_id[cc_id] if (cc_id is not None and cc_id in cards_by_id) else fallback_card
            amt_card = 0.0
            if target_card is not None:
                try:
                    amt_card = convert_to_base(
                        float(item["amount"]),
                        item["currency"],
                        target_card["currency"],
                        rates,
                    )
                except ValueError as exc:
                    fx_warnings.append(f"{item['name']} -> {target_card['name']}: {exc}")

            label_card = target_card["name"] if (cc_id is not None and cc_id in cards_by_id) else "Credit Card"
            for d in expand_cashflow_dates(item, ref_today, horizon_end):
                if target_card is not None and amt_card > 0:
                    card_charges.setdefault(int(target_card["id"]), []).append((d, amt_card))
                events.append(
                    ProjectionEvent(
                        event_date=d,
                        title=item["name"],
                        kind="cc_charge",
                        amount_base=0.0,
                        original_amount=round(float(item["amount"]), 2),
                        currency=item["currency"].upper(),
                        source_id=int(item["id"]),
                        source_type="cashflow",
                        category=label_card,
                    )
                )
            continue

        for d in expand_cashflow_dates(item, ref_today, horizon_end):
            signed = round(amt_base, 2) if item["kind"] == "income" else -round(amt_base, 2)
            events.append(
                ProjectionEvent(
                    event_date=d,
                    title=item["name"],
                    kind=item["kind"],
                    amount_base=signed,
                    original_amount=round(float(item["amount"]), 2),
                    currency=item["currency"].upper(),
                    source_id=int(item["id"]),
                    source_type="cashflow",
                    category=item.get("category", ""),
                )
            )

    for card in cards:
        try:
            events.extend(
                expand_credit_card_events(
                    card,
                    ref_today,
                    horizon_end,
                    base,
                    rates,
                    extra_charges=card_charges.get(int(card["id"])),
                )
            )
        except ValueError as exc:
            fx_warnings.append(f"{card['name']}: {exc}")

    events_by_day: dict[date, list[ProjectionEvent]] = {}
    for ev in events:
        events_by_day.setdefault(ev.event_date, []).append(ev)

    daily_series: list[dict[str, Any]] = []
    running = round(spendable_cash, 2)

    for offset in range(horizon_days + 1):
        d = ref_today + timedelta(days=offset)
        day_events = events_by_day.get(d, [])
        opening = round(running, 2)
        net_change = round(sum(e.amount_base for e in day_events), 2)
        closing = round(opening + net_change, 2)
        running = closing

        daily_series.append(
            {
                "date": d.isoformat(),
                "opening_balance": opening,
                "net_change": net_change,
                "closing_balance": closing,
                "below_buffer": closing < safety_buffer,
                "negative": closing < 0.0,
                "events": [
                    {
                        "title": e.title,
                        "kind": e.kind,
                        "amount_base": e.amount_base,
                        "original_amount": e.original_amount,
                        "currency": e.currency,
                        "source_id": e.source_id,
                        "source_type": e.source_type,
                        "category": e.category,
                    }
                    for e in day_events
                ],
            }
        )

    # Trough & Daily Safe-to-Spend calculation
    lookahead_end_idx = min(len(daily_series), 31)  # 30 days ahead + today
    next_income_idx: int | None = None
    next_income_date: str | None = None
    for idx in range(1, lookahead_end_idx):
        if any(e["kind"] == "income" for e in daily_series[idx]["events"]):
            next_income_idx = idx
            next_income_date = daily_series[idx]["date"]
            break

    cycle_slice = daily_series[:next_income_idx] if next_income_idx else daily_series[:lookahead_end_idx]
    month_slice = daily_series[:lookahead_end_idx]

    cycle_trough_day = min(cycle_slice, key=lambda x: x["closing_balance"])
    month_trough_day = min(month_slice, key=lambda x: x["closing_balance"])
    horizon_trough_day = min(daily_series, key=lambda x: x["closing_balance"])

    effective_trough = min(cycle_trough_day["closing_balance"], month_trough_day["closing_balance"])
    bottleneck_day = (
        cycle_trough_day
        if cycle_trough_day["closing_balance"] <= month_trough_day["closing_balance"]
        else month_trough_day
    )

    discretionary_pool = max(0.0, round(effective_trough - safety_buffer, 2))
    days_divisor = next_income_idx if next_income_idx else min(horizon_days, 30)
    days_divisor = max(1, days_divisor)
    daily_safe_to_spend = round(discretionary_pool / days_divisor, 2)

    warnings: list[dict[str, Any]] = []
    for msg in dict.fromkeys(fx_warnings):
        warnings.append({"level": "error", "date": ref_today.isoformat(), "message": msg})

    first_negative = next((d for d in daily_series if d["negative"]), None)
    if first_negative:
        warnings.append(
            {
                "level": "critical",
                "date": first_negative["date"],
                "message": f"Projected spendable cash drops below zero ({first_negative['closing_balance']:.2f} {base}) on {first_negative['date']}.",
            }
        )
    else:
        first_below = next((d for d in daily_series if d["below_buffer"]), None)
        if first_below:
            warnings.append(
                {
                    "level": "warning",
                    "date": first_below["date"],
                    "message": f"Projected spendable cash dips below safety buffer ({first_below['closing_balance']:.2f} < {safety_buffer:.2f} {base}) on {first_below['date']}.",
                }
            )

    return {
        "as_of": ref_today.isoformat(),
        "horizon_days": horizon_days,
        "base_currency": base,
        "safety_buffer": round(safety_buffer, 2),
        "summary": {
            "spendable_cash": round(spendable_cash, 2),
            "reserve_cash": round(reserve_cash, 2),
            "locked_cash": round(locked_cash, 2),
            "total_liquid": round(total_liquid, 2),
            "total_assets": round(total_assets, 2),
            "total_cc_debt": round(total_cc_debt, 2),
            "net_liquid_cash": round(net_liquid_cash, 2),
            "net_worth": round(net_worth, 2),
            "monthly_income": round(monthly_income, 2),
            "monthly_expenses": round(monthly_expenses, 2),
            "monthly_free_cashflow": round(monthly_income - monthly_expenses, 2),
            "daily_safe_to_spend": daily_safe_to_spend,
            "discretionary_pool": discretionary_pool,
            "days_until_next_income": next_income_idx,
            "next_income_date": next_income_date,
            "bottleneck_date": bottleneck_day["date"],
            "bottleneck_balance": bottleneck_day["closing_balance"],
            "horizon_trough_date": horizon_trough_day["date"],
            "horizon_trough_balance": horizon_trough_day["closing_balance"],
        },
        "warnings": warnings,
        "daily_series": daily_series,
    }
