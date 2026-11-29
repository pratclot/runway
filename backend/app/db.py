from __future__ import annotations

import atexit
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

import pymysql
from pymysql.cursors import DictCursor

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ["RUNWAY_DATA_DIR"]) if os.environ.get("RUNWAY_DATA_DIR") else PROJECT_ROOT / "data"
LEGACY_SQLITE_PATH = DATA_DIR / "expenses.db"
ACTIVE_BRANCH_STATE_PATH = DATA_DIR / ".active_branch.json"
DOLT_CONFIG_PATH = DATA_DIR / ".dolt_config.json"
DOLT_DATA_DIR = DATA_DIR / "dolt"

_managed_dolt_proc: subprocess.Popen | None = None


def _cleanup_managed_dolt() -> None:
    global _managed_dolt_proc
    if _managed_dolt_proc is not None and _managed_dolt_proc.poll() is None:
        _managed_dolt_proc.terminate()
        try:
            _managed_dolt_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            _managed_dolt_proc.kill()
        _managed_dolt_proc = None


atexit.register(_cleanup_managed_dolt)

REQUIRED_TABLES = {
    "settings",
    "fx_rates",
    "liquid_accounts",
    "credit_cards",
    "cashflow_items",
}

SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS settings (
        id INT PRIMARY KEY CHECK (id = 1),
        base_currency VARCHAR(16) NOT NULL DEFAULT 'EUR',
        safety_buffer DOUBLE NOT NULL DEFAULT 0.0,
        updated_at VARCHAR(64) NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fx_rates (
        currency VARCHAR(16) PRIMARY KEY,
        rate_to_base DOUBLE NOT NULL,
        updated_at VARCHAR(64) NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS liquid_accounts (
        id INT PRIMARY KEY AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL,
        account_type VARCHAR(64) NOT NULL DEFAULT 'checking',
        bucket VARCHAR(32) NOT NULL DEFAULT 'spendable' CHECK (bucket IN ('spendable', 'reserve', 'locked')),
        balance DOUBLE NOT NULL DEFAULT 0.0,
        currency VARCHAR(16) NOT NULL DEFAULT 'EUR',
        maturity_date VARCHAR(32),
        daily_interest DOUBLE NOT NULL DEFAULT 0.0,
        notes TEXT NOT NULL,
        updated_at VARCHAR(64) NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS credit_cards (
        id INT PRIMARY KEY AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL,
        currency VARCHAR(16) NOT NULL DEFAULT 'EUR',
        statement_balance DOUBLE NOT NULL DEFAULT 0.0,
        current_balance DOUBLE NOT NULL DEFAULT 0.0,
        credit_limit DOUBLE NOT NULL DEFAULT 0.0,
        due_day INT CHECK (due_day IS NULL OR (due_day BETWEEN 1 AND 31)),
        payoff_mode VARCHAR(32) NOT NULL DEFAULT 'full_statement' CHECK (payoff_mode IN ('full_statement', 'minimum', 'custom')),
        minimum_payment DOUBLE NOT NULL DEFAULT 0.0,
        custom_payment DOUBLE NOT NULL DEFAULT 0.0,
        next_due_date VARCHAR(32),
        cycle_days INT NOT NULL DEFAULT 30,
        last_paid_date VARCHAR(32),
        notes TEXT NOT NULL,
        updated_at VARCHAR(64) NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS cashflow_items (
        id INT PRIMARY KEY AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL,
        kind VARCHAR(16) NOT NULL CHECK (kind IN ('income', 'expense')),
        amount DOUBLE NOT NULL CHECK (amount >= 0),
        currency VARCHAR(16) NOT NULL DEFAULT 'EUR',
        frequency VARCHAR(32) NOT NULL CHECK (frequency IN ('monthly', 'biweekly', 'weekly', 'yearly', 'one_off')),
        start_date VARCHAR(32) NOT NULL,
        day_of_month INT,
        end_date VARCHAR(32),
        category VARCHAR(128) NOT NULL DEFAULT '',
        payment_method VARCHAR(16) NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'cc')),
        credit_card_id INT,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        notes TEXT NOT NULL,
        updated_at VARCHAR(64) NOT NULL,
        CONSTRAINT fk_cashflow_cc FOREIGN KEY (credit_card_id) REFERENCES credit_cards(id) ON DELETE SET NULL
    )
    """,
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def find_dolt_binary() -> str | None:
    env_bin = os.environ.get("RUNWAY_DOLT_BIN")
    if env_bin and Path(env_bin).is_file():
        return env_bin
    binaries_dir = PROJECT_ROOT / "src-tauri" / "binaries"
    if binaries_dir.is_dir():
        for candidate in sorted(binaries_dir.glob("dolt*")):
            if candidate.is_file():
                return str(candidate)
    return shutil.which("dolt")


def is_docker_available() -> bool:
    return shutil.which("docker") is not None and (PROJECT_ROOT / "docker-compose.yml").is_file()


def is_dolt_env_overridden() -> bool:
    return any(
        k in os.environ
        for k in ("DOLT_MODE", "DOLT_HOST", "DOLT_PORT", "DOLT_USER", "DOLT_PASSWORD", "DOLT_DATABASE")
    )


def load_dolt_config_file() -> dict[str, Any]:
    default_mode = "local" if find_dolt_binary() is not None else "docker"
    defaults: dict[str, Any] = {
        "mode": default_mode,
        "host": "127.0.0.1",
        "port": 3307,
        "user": "root",
        "password": "",
        "database": "runway",
    }
    if not DOLT_CONFIG_PATH.exists():
        return defaults
    try:
        raw = json.loads(DOLT_CONFIG_PATH.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return defaults
        mode = raw.get("mode", defaults["mode"])
        if mode not in ("local", "docker", "remote"):
            mode = defaults["mode"]
        return {
            "mode": mode,
            "host": str(raw.get("host") or defaults["host"]),
            "port": int(raw.get("port") or defaults["port"]),
            "user": str(raw.get("user") or defaults["user"]),
            "password": str(raw.get("password") if raw.get("password") is not None else defaults["password"]),
            "database": str(raw.get("database") or defaults["database"]),
        }
    except (OSError, json.JSONDecodeError, ValueError, TypeError):
        return defaults


def save_dolt_config_file(cfg: dict[str, Any]) -> None:
    DOLT_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "mode": cfg["mode"],
        "host": cfg["host"],
        "port": int(cfg["port"]),
        "user": cfg["user"],
        "password": cfg["password"],
        "database": cfg["database"],
    }
    DOLT_CONFIG_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def get_dolt_config() -> dict[str, Any]:
    cfg = load_dolt_config_file()
    return {
        "mode": os.environ.get("DOLT_MODE", cfg["mode"]),
        "host": os.environ.get("DOLT_HOST", cfg["host"]),
        "port": int(os.environ.get("DOLT_PORT", str(cfg["port"]))),
        "user": os.environ.get("DOLT_USER", cfg["user"]),
        "password": os.environ.get("DOLT_PASSWORD", cfg["password"]),
        "database": os.environ.get("DOLT_DATABASE", cfg["database"]),
    }


def _is_tcp_open(host: str, port: int, timeout: float = 0.25) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _wait_for_tcp(host: str, port: int, timeout_s: float) -> bool:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if _is_tcp_open(host, port, timeout=0.25):
            return True
        time.sleep(0.15)
    return False


def ensure_dolt_backend_running(cfg: dict[str, Any]) -> None:
    """Start local or docker Dolt server when configured and not already listening."""
    global _managed_dolt_proc
    mode = cfg["mode"]
    host = cfg["host"]
    port = int(cfg["port"])

    if mode == "remote":
        return

    if _is_tcp_open(host, port):
        return

    if mode == "local":
        dolt_bin = find_dolt_binary()
        if not dolt_bin:
            raise RuntimeError("Local Dolt binary not found. Install dolt or use Docker/Remote mode.")
        DOLT_DATA_DIR.mkdir(parents=True, exist_ok=True)
        _cleanup_managed_dolt()
        bind_host = host if host in ("127.0.0.1", "localhost", "0.0.0.0") else "127.0.0.1"
        dolt_env = os.environ.copy()
        dolt_env.setdefault("DOLT_ROOT_PATH", str(DOLT_DATA_DIR))
        _managed_dolt_proc = subprocess.Popen(
            [
                dolt_bin,
                "sql-server",
                "--host",
                bind_host,
                "--port",
                str(port),
                "--data-dir",
                str(DOLT_DATA_DIR),
            ],
            cwd=str(DOLT_DATA_DIR),
            env=dolt_env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if not _wait_for_tcp(bind_host, port, timeout_s=8.0):
            _cleanup_managed_dolt()
            raise RuntimeError(f"Timed out waiting for local Dolt server on {bind_host}:{port}.")
        return

    if mode == "docker":
        if not is_docker_available():
            raise RuntimeError("Docker or docker-compose.yml not available on this host.")
        res = subprocess.run(
            ["docker", "compose", "up", "-d"],
            cwd=str(PROJECT_ROOT),
            capture_output=True,
            text=True,
        )
        if res.returncode != 0:
            detail = (res.stderr or res.stdout or "docker compose up failed").strip()
            raise RuntimeError(f"Failed to start Docker Dolt: {detail}")
        if not _wait_for_tcp(host, port, timeout_s=10.0):
            raise RuntimeError(f"Timed out waiting for Docker Dolt server on {host}:{port}.")


def test_dolt_connection(cfg: dict[str, Any]) -> None:
    raw = pymysql.connect(
        host=cfg["host"],
        port=int(cfg["port"]),
        user=cfg["user"],
        password=cfg["password"],
        connect_timeout=3,
        autocommit=False,
        cursorclass=DictCursor,
    )
    raw.close()


def _load_active_branch_map() -> dict[str, str]:
    if not ACTIVE_BRANCH_STATE_PATH.exists():
        return {}
    try:
        return json.loads(ACTIVE_BRANCH_STATE_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _save_active_branch_map(data: dict[str, str]) -> None:
    ACTIVE_BRANCH_STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    ACTIVE_BRANCH_STATE_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")


def get_active_branch() -> str:
    env_branch = os.environ.get("DOLT_ACTIVE_BRANCH")
    if env_branch:
        return env_branch
    db_name = get_dolt_config()["database"]
    return _load_active_branch_map().get(db_name, "main")


def set_active_branch(branch: str) -> None:
    db_name = get_dolt_config()["database"]
    data = _load_active_branch_map()
    data[db_name] = branch
    _save_active_branch_map(data)


class DoltConnection:
    """Thin wrapper over pymysql Connection providing sqlite3-like .execute() and ? -> %s translation."""

    def __init__(self, raw: pymysql.connections.Connection):
        self.raw = raw

    def execute(self, sql: str, params: tuple | list | None = None) -> DictCursor:
        # Translate sqlite-style '?' placeholders to pymysql '%s'
        translated = sql.replace("?", "%s")
        cur = self.raw.cursor()
        if params is not None:
            cur.execute(translated, params)
        else:
            cur.execute(translated)
        return cur

    def commit(self) -> None:
        self.raw.commit()

    def rollback(self) -> None:
        self.raw.rollback()

    def close(self) -> None:
        self.raw.close()


def _connect_raw(database: str | None = None) -> pymysql.connections.Connection:
    cfg = get_dolt_config()
    return pymysql.connect(
        host=cfg["host"],
        port=cfg["port"],
        user=cfg["user"],
        password=cfg["password"],
        database=database,
        cursorclass=DictCursor,
        autocommit=False,
        charset="utf8mb4",
    )


def commit_working_set(conn: DoltConnection, message: str) -> bool:
    """Create a Dolt commit on the current branch if there are uncommitted changes."""
    row = conn.execute("SELECT COUNT(*) AS cnt FROM dolt_status").fetchone()
    if not row or int(row["cnt"]) == 0:
        return False
    conn.execute(
        "CALL DOLT_COMMIT('-Am', %s, '--author', 'Runway <runway@local>')",
        (message,),
    )
    return True


@contextmanager
def get_connection(
    branch: str | None = None,
    commit_message: str | None = None,
) -> Iterator[DoltConnection]:
    cfg = get_dolt_config()
    db_name = cfg["database"]
    target_branch = branch or get_active_branch()
    raw = _connect_raw()
    conn = DoltConnection(raw)
    try:
        conn.execute(f"USE `{db_name}/{target_branch}`")
        yield conn
        conn.commit()
        if commit_message:
            commit_working_set(conn, commit_message)
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _import_legacy_sqlite_if_empty(conn: DoltConnection) -> None:
    if os.environ.get("DOLT_SKIP_SQLITE_MIGRATION") == "1":
        return
    if not LEGACY_SQLITE_PATH.exists():
        return

    acc_cnt = conn.execute("SELECT COUNT(*) AS c FROM liquid_accounts").fetchone()["c"]
    card_cnt = conn.execute("SELECT COUNT(*) AS c FROM credit_cards").fetchone()["c"]
    cf_cnt = conn.execute("SELECT COUNT(*) AS c FROM cashflow_items").fetchone()["c"]
    if acc_cnt or card_cnt or cf_cnt:
        return

    sq = sqlite3.connect(str(LEGACY_SQLITE_PATH))
    sq.row_factory = sqlite3.Row
    try:
        s_row = sq.execute("SELECT * FROM settings WHERE id = 1").fetchone()
        if s_row:
            conn.execute(
                """
                INSERT INTO settings (id, base_currency, safety_buffer, updated_at)
                VALUES (1, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    base_currency = VALUES(base_currency),
                    safety_buffer = VALUES(safety_buffer),
                    updated_at = VALUES(updated_at)
                """,
                (s_row["base_currency"], float(s_row["safety_buffer"]), s_row["updated_at"]),
            )
        for r in sq.execute("SELECT * FROM fx_rates").fetchall():
            conn.execute(
                """
                INSERT INTO fx_rates (currency, rate_to_base, updated_at)
                VALUES (%s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    rate_to_base = VALUES(rate_to_base),
                    updated_at = VALUES(updated_at)
                """,
                (r["currency"], float(r["rate_to_base"]), r["updated_at"]),
            )
        for r in sq.execute("SELECT * FROM liquid_accounts").fetchall():
            conn.execute(
                """
                INSERT INTO liquid_accounts (id, name, account_type, bucket, balance, currency, maturity_date, daily_interest, notes, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    r["id"],
                    r["name"],
                    r["account_type"],
                    r["bucket"],
                    float(r["balance"]),
                    r["currency"],
                    r["maturity_date"],
                    float(r["daily_interest"]),
                    r["notes"] or "",
                    r["updated_at"],
                ),
            )
        for r in sq.execute("SELECT * FROM credit_cards").fetchall():
            conn.execute(
                """
                INSERT INTO credit_cards (
                    id, name, currency, statement_balance, current_balance, credit_limit, due_day,
                    payoff_mode, minimum_payment, custom_payment, next_due_date, cycle_days,
                    last_paid_date, notes, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    r["id"],
                    r["name"],
                    r["currency"],
                    float(r["statement_balance"]),
                    float(r["current_balance"]),
                    float(r["credit_limit"]),
                    r["due_day"],
                    r["payoff_mode"],
                    float(r["minimum_payment"]),
                    float(r["custom_payment"]),
                    r["next_due_date"],
                    int(r["cycle_days"]),
                    r["last_paid_date"],
                    r["notes"] or "",
                    r["updated_at"],
                ),
            )
        for r in sq.execute("SELECT * FROM cashflow_items").fetchall():
            conn.execute(
                """
                INSERT INTO cashflow_items (
                    id, name, kind, amount, currency, frequency, start_date,
                    day_of_month, end_date, category, payment_method, credit_card_id, is_active, notes, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    r["id"],
                    r["name"],
                    r["kind"],
                    float(r["amount"]),
                    r["currency"],
                    r["frequency"],
                    r["start_date"],
                    r["day_of_month"],
                    r["end_date"],
                    r["category"] or "",
                    r["payment_method"],
                    r["credit_card_id"],
                    int(r["is_active"]),
                    r["notes"] or "",
                    r["updated_at"],
                ),
            )
    finally:
        sq.close()


def init_db() -> None:
    cfg = get_dolt_config()
    db_name = cfg["database"]
    raw = _connect_raw()
    conn = DoltConnection(raw)
    try:
        conn.execute(f"CREATE DATABASE IF NOT EXISTS `{db_name}`")
        conn.execute(f"USE `{db_name}/main`")
        for stmt in SCHEMA_STATEMENTS:
            conn.execute(stmt)

        now = utc_now_iso()
        existing_settings = conn.execute("SELECT id FROM settings WHERE id = 1").fetchone()
        if existing_settings is None:
            conn.execute(
                "INSERT INTO settings (id, base_currency, safety_buffer, updated_at) VALUES (1, 'EUR', 0.0, %s)",
                (now,),
            )

        existing_fx = conn.execute("SELECT COUNT(*) AS cnt FROM fx_rates").fetchone()["cnt"]
        if existing_fx == 0:
            defaults = [
                ("EUR", 1.0),
                ("USD", 0.92),
                ("GBP", 1.17),
                ("CHF", 1.05),
                ("JPY", 0.0061),
            ]
            for cur, rate in defaults:
                conn.execute(
                    "INSERT INTO fx_rates (currency, rate_to_base, updated_at) VALUES (%s, %s, %s)",
                    (cur, rate, now),
                )

        _import_legacy_sqlite_if_empty(conn)
        conn.commit()
        commit_working_set(conn, "Initial Runway schema & seed data")
    finally:
        conn.close()


def create_backup_bytes() -> bytes:
    """Export active branch state as a portable JSON snapshot."""
    with get_connection() as conn:
        payload = {
            "branch": get_active_branch(),
            "exported_at": utc_now_iso(),
            "settings": [dict(r) for r in conn.execute("SELECT * FROM settings").fetchall()],
            "fx_rates": [dict(r) for r in conn.execute("SELECT * FROM fx_rates ORDER BY currency").fetchall()],
            "liquid_accounts": [dict(r) for r in conn.execute("SELECT * FROM liquid_accounts ORDER BY id").fetchall()],
            "credit_cards": [dict(r) for r in conn.execute("SELECT * FROM credit_cards ORDER BY id").fetchall()],
            "cashflow_items": [dict(r) for r in conn.execute("SELECT * FROM cashflow_items ORDER BY id").fetchall()],
        }
    return json.dumps(payload, indent=2).encode("utf-8")


def restore_backup_bytes(data: bytes) -> None:
    """Restore a JSON snapshot into the currently active branch."""
    if not data:
        raise ValueError("Uploaded file is empty")
    try:
        payload = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid backup file (expected Runway JSON snapshot)") from exc

    if not isinstance(payload, dict) or not REQUIRED_TABLES.issubset(set(payload.keys())):
        raise ValueError("Invalid backup snapshot: missing required tables")

    with get_connection(commit_message="Restore from JSON snapshot") as conn:
        conn.execute("DELETE FROM cashflow_items")
        conn.execute("DELETE FROM credit_cards")
        conn.execute("DELETE FROM liquid_accounts")
        conn.execute("DELETE FROM fx_rates")
        conn.execute("DELETE FROM settings")

        for r in payload["settings"]:
            conn.execute(
                "INSERT INTO settings (id, base_currency, safety_buffer, updated_at) VALUES (%s, %s, %s, %s)",
                (r["id"], r["base_currency"], r["safety_buffer"], r["updated_at"]),
            )
        for r in payload["fx_rates"]:
            conn.execute(
                "INSERT INTO fx_rates (currency, rate_to_base, updated_at) VALUES (%s, %s, %s)",
                (r["currency"], r["rate_to_base"], r["updated_at"]),
            )
        for r in payload["liquid_accounts"]:
            conn.execute(
                """
                INSERT INTO liquid_accounts (id, name, account_type, bucket, balance, currency, maturity_date, daily_interest, notes, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    r["id"],
                    r["name"],
                    r["account_type"],
                    r["bucket"],
                    r["balance"],
                    r["currency"],
                    r.get("maturity_date"),
                    r.get("daily_interest", 0.0),
                    r.get("notes", ""),
                    r["updated_at"],
                ),
            )
        for r in payload["credit_cards"]:
            conn.execute(
                """
                INSERT INTO credit_cards (
                    id, name, currency, statement_balance, current_balance, credit_limit, due_day,
                    payoff_mode, minimum_payment, custom_payment, next_due_date, cycle_days,
                    last_paid_date, notes, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    r["id"],
                    r["name"],
                    r["currency"],
                    r["statement_balance"],
                    r["current_balance"],
                    r["credit_limit"],
                    r.get("due_day"),
                    r["payoff_mode"],
                    r["minimum_payment"],
                    r["custom_payment"],
                    r.get("next_due_date"),
                    r.get("cycle_days", 30),
                    r.get("last_paid_date"),
                    r.get("notes", ""),
                    r["updated_at"],
                ),
            )
        for r in payload["cashflow_items"]:
            conn.execute(
                """
                INSERT INTO cashflow_items (
                    id, name, kind, amount, currency, frequency, start_date,
                    day_of_month, end_date, category, payment_method, credit_card_id, is_active, notes, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    r["id"],
                    r["name"],
                    r["kind"],
                    r["amount"],
                    r["currency"],
                    r["frequency"],
                    r["start_date"],
                    r.get("day_of_month"),
                    r.get("end_date"),
                    r.get("category", ""),
                    r.get("payment_method", "cash"),
                    r.get("credit_card_id"),
                    1 if r.get("is_active", True) else 0,
                    r.get("notes", ""),
                    r["updated_at"],
                ),
            )
