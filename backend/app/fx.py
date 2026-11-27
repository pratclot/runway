from __future__ import annotations

from typing import Protocol


class FxRateProvider(Protocol):
    """Interface for FX rate providers (offline manual now, optional online later)."""

    def get_rates(self, base_currency: str, existing_rates: dict[str, float]) -> dict[str, float]:
        """Return mapping of currency -> rate_to_base (1 unit of currency = rate * base)."""
        ...


class OfflineFxRateProvider:
    """Strictly offline FX provider using locally stored manual rates."""

    def get_rates(self, base_currency: str, existing_rates: dict[str, float]) -> dict[str, float]:
        rates = {k.upper(): float(v) for k, v in existing_rates.items()}
        rates[base_currency.upper()] = 1.0
        return rates


def convert_to_base(
    amount: float,
    currency: str,
    base_currency: str,
    rates: dict[str, float],
) -> float:
    """Convert an amount in `currency` to `base_currency` using `rates`."""
    cur = currency.upper()
    base = base_currency.upper()
    if cur == base:
        return float(amount)
    rate = rates.get(cur)
    if rate is None or rate <= 0:
        raise ValueError(f"Missing or invalid FX rate for currency '{cur}' -> '{base}'.")
    return float(amount) * float(rate)
