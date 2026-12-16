"""Quote eligibility only: never change consensus or simulation math."""
import logging
import os
import pandas as pd
from collections import OrderedDict
import threading
import time

LOG = logging.getLogger(__name__)
_logged = OrderedDict()
_log_lock = threading.Lock()


def max_age_minutes():
    value = float(os.getenv("MARKET_BEST_MAX_AGE_MINUTES", "30"))
    if not 0 < value <= 1440:
        raise ValueError("MARKET_BEST_MAX_AGE_MINUTES must be in (0, 1440]")
    return value


def quote_check(quote, consensus, as_of):
    """Consensus and quote are both betting-side handicaps (not home margins)."""
    try:
        if not quote.get("book"):
            return False, "missing book", None
        if quote.get("price") is None:
            return False, "missing price", None
        updated = pd.to_datetime(quote.get("source_updated_at"), utc=True, errors="coerce")
        at = pd.Timestamp(as_of)
        age = (at-updated).total_seconds()/60 if pd.notna(updated) else None
        delta = abs(float(quote["number"])-float(consensus))
        limit = .5 if quote["market"] == "spreads" else 1.
        if age is None:
            return False, "missing source timestamp", None
        if age < 0:
            return False, "future source timestamp", age
        if age > max_age_minutes():
            return False, "stale", age
        if not delta <= limit:
            return False, "outlier", age
        return True, None, age
    except (TypeError, ValueError):
        return False, "invalid quote", None


def qualifying(quotes, consensus, as_of):
    result = []
    for quote in quotes:
        ok, reason, age = quote_check(quote, consensus, as_of)
        if ok:
            result.append({**quote, "quote_age_minutes": age})
        else:
            key = (quote.get("game_id"), quote.get("book"), quote.get("market"),
                   quote.get("side"), reason, str(quote.get("source_updated_at")))
            with _log_lock:
                now = time.monotonic()
                while _logged and next(iter(_logged.values())) < now-300:
                    _logged.popitem(last=False)
                should_log = key not in _logged
                if should_log:
                    _logged[key] = now
                    while len(_logged) > 512:
                        _logged.popitem(last=False)
            if should_log:
                LOG.debug("Excluded market quote game=%s book=%s market=%s side=%s reason=%s age_minutes=%s",
                         quote.get("game_id"), quote.get("book"), quote.get("market"),
                         quote.get("side"), reason, age)
    return result
