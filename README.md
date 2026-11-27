# Runway — Personal Liquid Assets, Credit Cards & Cashflow Calculator

A 100% local, privacy-first personal finance web app built with **FastAPI + SQLite** and **React + Vite**. Designed to answer one core question every day:

> *How much money can I safely spend today without missing upcoming credit card due dates or bills?*

---

## Quick Start

### Desktop App (Linux / Cross-Platform via Tauri v2)
Runway includes a native desktop shell built with **Tauri v2** that automatically ensures Dolt is running, starts the FastAPI backend on a local port, and opens the UI in a native window.

**Build the desktop app:**
```bash
npm --prefix frontend run build
cargo build --release --manifest-path src-tauri/Cargo.toml
```

**Install the Linux application menu entry (`.desktop` + icon):**
```bash
./desktop/install-linux-desktop.sh
```

**Run directly:**
```bash
./src-tauri/target/release/runway-desktop
```

### Web Mode (Production / Everyday Use)
```bash
./start.sh
```
Open **http://127.0.0.1:8000** in your browser. `start.sh` builds `frontend/dist` if needed and serves both the API and UI from a single Uvicorn process.

### Development Mode (Hot Reload)
Terminal 1 (backend):
```bash
.venv/bin/uvicorn backend.app.main:app --reload --port 8000
```
Terminal 2 (frontend):
```bash
npm --prefix frontend run dev
```
Vite runs on **http://127.0.0.1:5173** and proxies `/api/*` to `http://127.0.0.1:8000`.

### Run Tests
```bash
.venv/bin/python3 -m pytest backend/tests -v
```

---

## Architecture

```
expenses/
├── backend/
│   ├── app/
│   │   ├── main.py             # FastAPI app, CORS, static serving (frontend/dist)
│   │   ├── db.py               # SQLite schema, migrations, online backup & restore
│   │   ├── models.py           # Pydantic v2 schemas
│   │   ├── fx.py               # Offline FX provider + FxRateProvider interface
│   │   ├── engine.py           # Cashflow, CC due date, trough & daily runway engine
│   │   └── routers/
│   │       ├── accounts.py     # /api/accounts CRUD + quick balance patch
│   │       ├── cards.py        # /api/cards CRUD + balance patch + mark-paid
│   │       ├── cashflows.py    # /api/cashflows CRUD
│   │       ├── projection.py   # /api/projection?horizon_days=30|60|90|180|365
│   │       ├── settings.py     # /api/settings + /api/settings/fx
│   │       └── backup.py       # /api/backup/download & /api/backup/restore
│   └── tests/
│       ├── test_engine.py      # Financial engine unit tests
│       └── test_api.py         # API CRUD + backup/restore integration tests
├── frontend/
│   └── src/
│       ├── api.js              # Fetch client + currency formatter
│       └── components/
│           ├── Dashboard.jsx       # KPIs, SVG balance chart, warnings, upcoming list
│           ├── CalendarView.jsx    # Monthly calendar + per-day event breakdown
│           ├── AccountsCards.jsx   # Liquid accounts & credit cards management
│           ├── Cashflows.jsx       # Recurring & one-off income/expenses
│           └── SettingsBackup.jsx  # Base currency, buffer, FX rates, .db backup/restore
├── data/
│   └── expenses.db             # Local SQLite database (auto-created on startup)
├── desktop/
│   └── install-linux-desktop.sh # Installs ~/.local/share/applications/runway.desktop + icon
├── src-tauri/
│   ├── Cargo.toml              # Tauri v2 desktop crate
│   ├── tauri.conf.json         # Window, bundle, and frontendDist configuration
│   ├── icons/                  # Cross-platform app icons (.png, .ico)
│   └── src/lib.rs              # Launches Dolt/uvicorn backend and cleans up on exit
└── start.sh                    # Single-command web launcher
```

---

## Financial Model & Rules

### 1. Liquid Accounts & Buckets
Each account has a **Type** (organizational label: `Checking`, `Savings`, `Term Deposit`, `Yield Account`, `Cash`, `Other`) and a **Bucket** (controls projection math):
- **`spendable`**: Included in your starting daily spendable cash and **Daily Safe-to-Spend** runway.
- **`reserve`**: Protected emergency/reserve cash. Counted in **Total Liquid** and **Net Liquid Cash**, excluded from daily spending runway.
- **`locked`**: Term deposits / locked funds. Excluded from `spendable_cash` and `total_liquid`, counted in `total_assets`. If `maturity_date` falls within the selected horizon, the principal (plus any accrued `daily_interest`) is scheduled as an inflow on `maturity_date`.
- **Daily Interest (`daily_interest`)**: For `yield_account` or term deposit accounts, specifies daily interest payouts in the account's currency:
  - Contributes `daily_interest * (365 / 12)` to `monthly_income`.
  - If `bucket == 'spendable'`, emits daily `+daily_interest` events across the horizon.
  - If `bucket == 'locked'` with `maturity_date`, accrues into the maturity payout.

### 2. Credit Cards
Each card tracks:
- **`statement_balance`**: Billed amount due on the next `due_day` (1–31, clamped to month length).
- **`current_balance`**: Total current balance on the card (including unbilled spend).
- **`payoff_mode`**:
  - `full_statement`: Schedules `statement_balance` on the next due date, and unbilled spend (`max(0, current_balance - statement_balance)`) on the following cycle's due date.
  - `minimum`: Schedules `min(total_owed, minimum_payment)`.
  - `custom`: Schedules `min(total_owed, custom_payment)`.
- **`Mark Paid`**: Reduces `statement_balance` and `current_balance` by the scheduled payment and records `last_paid_date` so the current cycle's due date is skipped.

### 3. Daily Safe-to-Spend & Trough Formula
For a selected horizon (`30`, `60`, `90`, `180`, or `365` days):
1. Start at today's `spendable_cash` (converted to `base_currency`).
2. Apply every scheduled `income`, `expense`, `cc_payment`, `yield_account`, and `deposit_maturity` event day-by-day.
3. Within the immediate 30-day lookahead, find:
   - `cycle_trough`: lowest closing balance before the next `income` event.
   - `month_trough`: lowest closing balance across the next 30 days.
   - `effective_trough = min(cycle_trough, month_trough)` (ensures you neither dip below buffer before payday nor miss a later CC payment).
4. `discretionary_pool = max(0, effective_trough - safety_buffer)`
5. `daily_safe_to_spend = discretionary_pool / days_until_next_income` (or `/ 30` if no income is scheduled).

### 4. Multi-Currency (Offline)
- All accounts, cards, and cashflows store amounts in their native currency.
- `fx_rates` stores `rate_to_base` (`1 unit of currency = rate_to_base * base_currency`).
- `backend/app/fx.py` defines `FxRateProvider` so an online rate refresher can be plugged in later without changing callers.

---

## Backup & Restore (No Terminal Required)
In **Settings & Backup**:
- **Download Backup (.db)**: Uses SQLite's online backup API (`sqlite3.Connection.backup`) to export a consistent snapshot (`expenses-backup-YYYY-MM-DD.db`).
- **Restore from Backup**: Uploads a `.db` file, verifies the SQLite 3 header, runs `PRAGMA integrity_check`, validates required tables, and restores atomically.
