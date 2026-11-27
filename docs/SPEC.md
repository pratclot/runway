# Runway — Formal Specification & Landscape Comparison

## 1. Overview

**Runway** is a 100% local, privacy-first personal liquidity and cashflow forecasting application built with **FastAPI + SQLite** and **React + Vite**. It is designed to answer one core daily question:

> *How much money can I safely spend today without missing upcoming credit card due dates or bills?*

---

## 2. Architecture & Stack

- **Backend**: FastAPI (`backend/app/main.py`), Pydantic v2 (`backend/app/models.py`), SQLite (`data/expenses.db`, managed in `backend/app/db.py`).
- **Projection Engine**: `backend/app/engine.py` (daily balance timeline, credit card cycle scheduling, trough & daily safe-to-spend calculation).
- **FX Layer**: `backend/app/fx.py` (`FxRateProvider` interface with offline manual rates).
- **API Routers** (`backend/app/routers/`):
  - `accounts.py`: `/api/accounts` CRUD + quick balance patch.
  - `cards.py`: `/api/cards` CRUD + balance patch + mark-paid.
  - `cashflows.py`: `/api/cashflows` CRUD.
  - `projection.py`: `/api/projection?horizon_days=30|60|90|180` (also queried at `365` for full calendar events).
  - `settings.py`: `/api/settings` + `/api/settings/fx`.
  - `backup.py`: `/api/backup/download` + `/api/backup/restore`.
- **Frontend**: React + Vite (`frontend/src/App.jsx`, `frontend/src/api.js`, `frontend/src/i18n.js`) with five tabs: Dashboard, Calendar, Accounts & Cards, Cashflows, and Settings & Backup. Supports bilingual RU/EN UI.
- **Operations**: Single-command launcher (`start.sh`) serving both API and built `frontend/dist` from Uvicorn on port `8000`. No bank sync; all data lives locally in SQLite with online backup (`sqlite3.Connection.backup`) and integrity-checked restore.

---

## 3. Domain Model & Financial Rules

### 3.1 Liquid Accounts
Each account has a **Type** (`checking`, `savings`, `deposit`, `yield_account`, `cash`, `other`) and a **Bucket** (`spendable`, `reserve`, `locked`):
- **`spendable`**: Included in starting `spendable_cash` and the Daily Safe-to-Spend runway.
- **`reserve`**: Protected emergency/reserve funds; counted in Total Liquid and Net Liquid Cash, excluded from daily spending runway.
- **`locked`**: Term deposits / locked funds; excluded from `spendable_cash` and `total_liquid`, counted in `total_assets`. If `maturity_date` falls within the projection horizon, principal plus accrued `daily_interest` is scheduled as an inflow on `maturity_date`.
- **`daily_interest`**: Daily interest payout in the account's native currency. Contributes `daily_interest * (365 / 12)` to `monthly_income`, emits daily `+daily_interest` events when `bucket == 'spendable'`, and accrues into maturity payout when `bucket == 'locked'`.

### 3.2 Credit Cards
Each card tracks `statement_balance`, `current_balance`, `credit_limit`, `due_day` (1–31), `cycle_days` (default `30`), `next_due_date`, and `last_paid_date`:
- **`full_statement`**: Schedules `statement_balance` on the next due date and unbilled spend (`max(0, current_balance - statement_balance)`) on the following cycle's due date.
- **`minimum`**: Schedules `min(total_owed, minimum_payment)`.
- **`custom`**: Schedules `min(total_owed, custom_payment)`.
- **Mark Paid**: Decrements `statement_balance` and `current_balance` by the scheduled payment and records `last_paid_date` so the current cycle's due date is skipped.

### 3.3 Cashflows
Recurring or one-off items (`kind`: `income` | `expense`) with `frequency` (`monthly`, `biweekly`, `weekly`, `yearly`, `one_off`), `start_date`, optional `day_of_month` and `end_date`, and `payment_method` (`cash` | `cc`) with optional `credit_card_id`.

### 3.4 Multi-Currency (Offline)
All accounts, cards, and cashflows store amounts in their native currency. `fx_rates` stores `rate_to_base` (`1 unit = rate_to_base * base_currency`). `FxRateProvider` in `backend/app/fx.py` abstracts rate lookup for future online refreshers.

### 3.5 Daily Safe-to-Spend & Trough Formula
For a selected horizon (`30`, `60`, `90`, or `180` days):
1. Start at today's `spendable_cash` (converted to `base_currency`).
2. Apply scheduled `income`, `expense`, `cc_payment`, `yield_account`, and `deposit_maturity` events day-by-day.
3. Within the immediate 30-day lookahead:
   - `cycle_trough`: lowest closing balance before the next `income` event.
   - `month_trough`: lowest closing balance across the next 30 days.
   - `effective_trough = min(cycle_trough, month_trough)`.
4. `discretionary_pool = max(0, effective_trough - safety_buffer)`.
5. `daily_safe_to_spend = discretionary_pool / days_until_next_income` (or `/ 30` if no income is scheduled).

---

## 4. Existing OSS & Proprietary Solutions Comparison

No single mainstream tool combines all of Runway's exact mechanics (bucketed liquidity, credit card statement vs. unbilled cycle splitting, trough-based daily safe-to-spend, term deposit maturity, and offline multi-currency). The closest alternatives fall into two categories:

### 4.1 Open-Source / Self-Hosted
| Tool | Overlap | Key Gaps vs. Runway |
| :--- | :--- | :--- |
| **Actual Budget** (`actualbudget/actual`) | Local-first, SQLite, scheduled recurring transactions, Docker/self-hosted | Zero-based envelope budgeting; lacks trough-based daily safe-to-spend and `locked` deposit maturity math |
| **Firefly III** (`firefly-iii/firefly-iii`) | Self-hosted, bills, recurring transactions, cashflow charts | Heavy double-entry ledger; backward-looking accounting focus, no daily runway formula |
| **Balance Forecast** (`boredofwords/balance-forecast`) | Browser-based timeline projecting paychecks, bills, savings | Lighter scope; lacks CC statement vs. unbilled cycle split and multi-currency buckets |
| **BudgetPilot** (`NonoHM/budgetpilot`) | Local-first, deterministic cashflow balance projection | Relies on historical recurring detection rather than explicit CC due-date/payoff modeling |
| **BudgetCtrl** (`CptMeowgi/budgetctrl`) | Desktop app, payday-cycle view, "forecast to payday" | No multi-currency buckets, yield/term-deposit maturity, or web calendar UI |
| **FlyBudget** (`dtymoszenko/FlyBudget`) | Self-hosted SQLite, recurring detection, cashflow diagrams | Budget-centric; lacks daily safe-to-spend trough engine |

### 4.2 Proprietary
| Tool | Overlap | Key Gaps vs. Runway |
| :--- | :--- | :--- |
| **PocketSmith** | Calendar-based daily balance forecasting (up to 30 years), what-if scenarios | Cloud subscription, bank-sync oriented, no native `daily_safe_to_spend` trough metric |
| **Dollarbird** | Calendar-first cashflow timeline for upcoming income and bills | Manual/cloud mobile-first; lacks CC statement/unbilled payoff modes and term-deposit buckets |
| **Quicken Simplifi** | Projected cashflow graph + "Watch Your Spending" remaining cash | US-centric bank aggregation, subscription, no offline/local privacy |
| **Shelter Money / Ask Linc** | Explicit "safe-to-spend" + upcoming bill/dip warnings | Requires read-only bank linking; cloud-only |
| **Cash Flow Calendar / Safe to Spend** (mobile) | Day-by-day timeline between paydays and bill due dates | Simple mobile calculators; lack multi-currency FX, yield accounts, and SQLite ownership |
