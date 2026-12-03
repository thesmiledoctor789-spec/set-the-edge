"""Shared per-game market freshness, never inferred from a manual job timestamp."""
from datetime import datetime, timezone
import math
import os
import pandas as pd


def max_hours():
    value = float(os.getenv("MARKET_PUBLISH_MAX_AGE_HOURS", "6"))
    if not math.isfinite(value) or value <= 0:
        raise ValueError("MARKET_PUBLISH_MAX_AGE_HOURS must be a positive finite number")
    return value


def reason(quote, *, now=None, hours=None):
    now = pd.Timestamp(now or datetime.now(timezone.utc))
    limit = max_hours() if hours is None else hours
    try:
        markets = ["spread", "total"]
        if quote.get("moneyline_pull_timestamp"):
            markets.append("moneyline")
        for market in markets:
            stamp = pd.Timestamp(quote.get(market+"_pull_timestamp",
                                           quote.get("odds_pull_timestamp")))
            if pd.isna(stamp) or stamp.tzinfo is None or stamp > now:
                raise ValueError()
            age = (now-stamp).total_seconds()/3600
            if age > limit:
                return (f"Lines are {age:.1f} hours old for {market} (limit {limit:g} hours). "
                        "Update lines before publishing.")
        if not all(math.isfinite(float(quote.get(k))) for k in ("consensus_spread", "consensus_total")):
            raise ValueError()
    except (TypeError, ValueError):
        return "Fresh spread and total lines are missing. Update lines before publishing."
    return None


def require(quote, **kwargs):
    error = reason(quote, **kwargs)
    if error:
        raise ValueError(error)


def identity(quote):
    result = {}
    for key in ("consensus_spread", "consensus_total", "consensus_home_moneyline", "consensus_away_moneyline"):
        try:
            value = float(quote.get(key))
            result[key] = value if math.isfinite(value) else None
        except (ValueError, TypeError):
            result[key] = None
    return result


def require_reviewed_market(review, quote):
    expected = review.get("market")
    if expected is not None and expected != identity(quote):
        raise ValueError("Lines changed since the publish preview. Open a new preview and confirm again.")
