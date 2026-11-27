from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


AccountType = Literal["checking", "savings", "deposit", "yield_account", "cash", "other"]
AccountBucket = Literal["spendable", "reserve", "locked"]
PayoffMode = Literal["full_statement", "minimum", "custom"]
CashflowKind = Literal["income", "expense"]
CashflowFrequency = Literal["monthly", "biweekly", "weekly", "yearly", "one_off"]
PaymentMethod = Literal["cash", "cc"]


class LiquidAccountIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    account_type: AccountType = "checking"
    bucket: AccountBucket = "spendable"
    balance: float = 0.0
    currency: str = Field(default="EUR", min_length=3, max_length=6)
    maturity_date: Optional[str] = None
    daily_interest: float = Field(default=0.0, ge=0.0)
    notes: str = ""

    @field_validator("currency")
    @classmethod
    def upper_currency(cls, v: str) -> str:
        return v.strip().upper()


class LiquidAccountOut(LiquidAccountIn):
    id: int
    updated_at: str


class BalancePatch(BaseModel):
    balance: float


class CreditCardIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    currency: str = Field(default="EUR", min_length=3, max_length=6)
    statement_balance: float = Field(default=0.0, ge=0.0)
    current_balance: float = Field(default=0.0, ge=0.0)
    credit_limit: float = Field(default=0.0, ge=0.0)
    due_day: Optional[int] = Field(default=None, ge=1, le=31)
    payoff_mode: PayoffMode = "full_statement"
    minimum_payment: float = Field(default=0.0, ge=0.0)
    custom_payment: float = Field(default=0.0, ge=0.0)
    next_due_date: Optional[str] = None
    cycle_days: int = Field(default=30, ge=1, le=365)
    last_paid_date: Optional[str] = None
    notes: str = ""

    @field_validator("currency")
    @classmethod
    def upper_currency(cls, v: str) -> str:
        return v.strip().upper()


class CreditCardOut(CreditCardIn):
    id: int
    updated_at: str


class CreditCardBalancePatch(BaseModel):
    statement_balance: Optional[float] = Field(default=None, ge=0.0)
    current_balance: Optional[float] = Field(default=None, ge=0.0)


class CashflowItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    kind: CashflowKind
    amount: float = Field(ge=0.0)
    currency: str = Field(default="EUR", min_length=3, max_length=6)
    frequency: CashflowFrequency = "monthly"
    start_date: str  # YYYY-MM-DD
    day_of_month: Optional[int] = Field(default=None, ge=-1, le=31)
    end_date: Optional[str] = None
    category: str = ""
    payment_method: PaymentMethod = "cash"
    credit_card_id: Optional[int] = Field(default=None, ge=1)
    is_active: bool = True
    notes: str = ""

    @field_validator("currency")
    @classmethod
    def upper_currency(cls, v: str) -> str:
        return v.strip().upper()


class CashflowItemOut(CashflowItemIn):
    id: int
    updated_at: str


class SettingsUpdate(BaseModel):
    base_currency: str = Field(min_length=3, max_length=6)
    safety_buffer: float = Field(ge=0.0)

    @field_validator("base_currency")
    @classmethod
    def upper_currency(cls, v: str) -> str:
        return v.strip().upper()


class FxRateIn(BaseModel):
    currency: str = Field(min_length=3, max_length=6)
    rate_to_base: float = Field(gt=0.0)

    @field_validator("currency")
    @classmethod
    def upper_currency(cls, v: str) -> str:
        return v.strip().upper()


class FxRateOut(FxRateIn):
    updated_at: str


class SettingsOut(BaseModel):
    base_currency: str
    safety_buffer: float
    updated_at: str
    fx_rates: list[FxRateOut]


DoltBackendMode = Literal["local", "docker", "remote"]


class DoltBackendConfigIn(BaseModel):
    mode: DoltBackendMode = "local"
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(ge=1, le=65535)
    user: str = Field(min_length=1, max_length=128)
    password: str = Field(default="", max_length=255)
    database: str = Field(min_length=1, max_length=128)

    @field_validator("host", "user", "database")
    @classmethod
    def strip_required(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Value must not be blank")
        return cleaned


class DoltBackendStatusOut(DoltBackendConfigIn):
    connected: bool
    local_dolt_available: bool
    docker_available: bool
    env_overridden: bool
    error: Optional[str] = None
