"""Kickoff times for games the NFL moved after the nflverse schedule was built.

The NFL flexes games between time slots during the season (for example, Week 11
of 2026 swapped JAX @ NYG to 4:25 PM ET and PIT @ PHI to 1:00 PM ET). nflverse
can take days to catch up. The Odds API lists every game at its real start
time, so each lines pull records any game whose sportsbook kickoff differs from
the schedule by 30 minutes or more. The correction is applied wherever the site
reads a kickoff: freezes, the evening-before update run, prop locks and the
admin cards all use the real time.
"""
from __future__ import annotations

import logging
import threading
import time
from datetime import timedelta
from zoneinfo import ZoneInfo

import pandas as pd

LOG = logging.getLogger(__name__)
ET = ZoneInfo("America/New_York")
# A real time-slot move is hours; books shading a kickoff by a few minutes is noise.
MIN_SHIFT = timedelta(minutes=30)
# A team pair that meets twice in a season is weeks apart; never reach that far.
MAX_SHIFT = timedelta(days=6)
_CACHE_SECONDS = 60
_cache: dict = {}
_lock = threading.Lock()


def setting_name(season):
    return f"kickoff-corrections:{int(season)}"


def shift_ok(scheduled, actual):
    """True when the sportsbook time is a genuine move of this same game."""
    if scheduled is None or actual is None:
        return False
    delta = abs(pd.Timestamp(actual) - pd.Timestamp(scheduled))
    return MIN_SHIFT <= delta <= MAX_SHIFT


def record(conn, season, found):
    """Merge {game_id: kickoff UTC ISO} into the season's corrections."""
    if not found:
        return
    from psycopg.types.json import Jsonb
    row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s FOR UPDATE",
                       (setting_name(season),)).fetchone()
    current = dict((row or {}).get("payload") or {})
    changed = False
    for game_id, kickoff in found.items():
        value = dict(kickoff=pd.Timestamp(kickoff).tz_convert("UTC").isoformat(), source="The Odds API")
        if (current.get(game_id) or {}).get("kickoff") != value["kickoff"]:
            current[game_id] = value
            changed = True
    if changed:
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload",
                     (setting_name(season), Jsonb(current)))
        LOG.info("Kickoff corrections updated: %s", sorted(found))
    with _lock:
        _cache.pop(int(season), None)


def from_rows(rows, schedules):
    """{game_id: sportsbook kickoff} for matched games whose time really moved."""
    from src.prediction_log import kickoff_time
    by_id = {g.game_id: g for g in schedules.itertuples(index=False)}
    found = {}
    for row in rows:
        game = by_id.get(row.get("game_id"))
        if game is None or not row.get("commence_time"):
            continue
        if shift_ok(kickoff_time(game), row["commence_time"]):
            found[game.game_id] = row["commence_time"]
    return found


def load(season):
    """{game_id: kickoff Timestamp UTC}. Never raises: no database means no corrections."""
    season = int(season)
    now = time.monotonic()
    with _lock:
        hit = _cache.get(season)
        if hit and now - hit[0] < _CACHE_SECONDS:
            return hit[1]
    try:
        from src import simlab_store as store
        with store.connect() as conn:
            row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                               (setting_name(season),)).fetchone()
        result = {gid: pd.Timestamp(v["kickoff"]) for gid, v in ((row or {}).get("payload") or {}).items()
                  if isinstance(v, dict) and v.get("kickoff")}
    except Exception as exc:  # Local tools and tests without a database.
        LOG.debug("Kickoff corrections unavailable (%s)", type(exc).__name__)
        result = {}
    with _lock:
        _cache[season] = (now, result)
    return result


def apply_frame(frame, corrections):
    """Rewrite gameday/gametime (Eastern, as nflverse stores them) in place."""
    if frame is None or not corrections or not hasattr(frame, "columns"):
        return frame
    if not {"game_id", "gameday", "gametime"} <= set(frame.columns):
        return frame
    for game_id, kickoff in corrections.items():
        mask = frame["game_id"].eq(game_id)
        if not mask.any():
            continue
        local = pd.Timestamp(kickoff).tz_convert(ET)
        day, clock = local.strftime("%Y-%m-%d"), local.strftime("%H:%M")
        # Keep the column's own type for gameday (string in nflverse).
        if (frame.loc[mask, "gameday"].astype(str) == day).all() and (frame.loc[mask, "gametime"].astype(str) == clock).all():
            continue
        frame.loc[mask, "gameday"] = day
        frame.loc[mask, "gametime"] = clock
    return frame


def apply_bundle(bundle):
    """Apply the season's corrections to a loaded bundle's fixtures and schedules."""
    if not bundle or "season" not in bundle:
        return bundle
    corrections = load(bundle["season"])
    if corrections:
        for key in ("fixtures", "schedules"):
            apply_frame(bundle.get(key), corrections)
    return bundle
