"""Read-only review flags derived from existing official evidence."""
import math
import re


def player_availability(value):
    """Stage snapshots are player lists; sim summaries contain unit aggregates.

    An aggregate or malformed snapshot is unknown, never zero missing players.
    """
    if not isinstance(value, list) or any(
        not isinstance(row, dict) or not row.get("team") or not row.get("player_id")
        for row in value
    ):
        return None
    return value


def qb_failure_fixes(job, teams):
    """Retain a failed latest Final's actionable blocker even when dismissed."""
    if not job or job.get("status") != "failed":
        return []
    error = str(job.get("error") or "")
    match = re.match(r"([A-Z]{2,3}):.*(?:QB|quarterback).*"
                     r"(?:unavailable|unique|roster|override)", error, re.I)
    if not match or match.group(1).upper() not in teams:
        return []
    return [f"Set {match.group(1).upper()} starting QB, then run Final again"]


def number(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def review_flags(initial, latest):
    if not initial or not latest:
        return []
    flags = []
    a, b = initial.get("inputs", {}), latest.get("inputs", {})
    if a.get("qbs") != b.get("qbs"):
        flags.append("Quarterback changed")
    # Explicit owner overrides always merit review; source report changes use
    # the captured availability snapshot when supplied.
    if a.get("players", []) != b.get("players", []):
        flags.append("Player availability or shares changed")
    old = player_availability(initial.get("availability"))
    new = player_availability(latest.get("availability"))
    if old is None or new is None:
        if initial.get("availability") is not None or latest.get("availability") is not None:
            flags.append("Availability comparison unavailable — review injury inputs")
    else:
        before = {(p["team"], p["player_id"]): (p.get("is_out"), p.get("injury_status")) for p in old}
        if any((p["team"], p["player_id"]) in before and
               (p.get("is_out"), p.get("injury_status")) != before[(p["team"], p["player_id"])]
               for p in new):
            flags.append("Injury availability changed")
    for key in ("spread", "total"):
        old, new = number(initial.get("market", {}).get(key)), number(latest.get("market", {}).get(key))
        if old is not None and new is not None and abs(new-old) >= 1.5:
            flags.append(f"Market {key} moved at least 1.5 points")
    for key in ("Spread", "Total"):
        old = next((r for r in initial.get("leans", []) if r.get("market") == key), {})
        new = next((r for r in latest.get("leans", []) if r.get("market") == key), {})
        if old.get("side") and new.get("side") and old["side"] != new["side"]:
            flags.append(f"{key.title()} lean flipped")
    return flags
