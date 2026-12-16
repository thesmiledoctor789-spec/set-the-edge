"""Grade published props and top 10 TD plays on their own, as soon as the final player stats exist.

Game picks grade from the live score feed minutes after the final whistle.
Props need each player's stat line. While any published prop from a finished
game is still pending, this checks every 5 minutes:
  - ESPN's box score, which is complete minutes after the game ends;
  - nflverse (every 20 minutes), the official source, which posts a few hours
    later, overwrites the ESPN numbers, and decides did-not-play voids.
"""
from datetime import datetime, timezone, timedelta
import logging
import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab_store as store

LOG = logging.getLogger(__name__)
EVERY = timedelta(minutes=5)
OFFICIAL_EVERY = timedelta(minutes=20)
GAME_LENGTH = timedelta(hours=2, minutes=45)
GIVE_UP = timedelta(days=6)


def waiting(rows, now):
    """(game_id, week, player_id, stat) for unsettled props whose game could be over."""
    out = set()
    for row in rows:
        kickoff = pd.Timestamp(row["kickoff"]) if row.get("kickoff") else None
        if kickoff is None or pd.isna(kickoff):
            continue
        if kickoff.tzinfo is None:
            kickoff = kickoff.tz_localize("UTC")
        if not kickoff + GAME_LENGTH <= now <= kickoff + GIVE_UP:
            continue
        for prop in row.get("props") or []:
            if not prop.get("result"):
                out.add((row["game_id"], int(row["week"]), str(prop.get("player_id")), prop.get("stat")))
    return out


def _published(conn, season):
    return conn.execute(
        "SELECT game_id,kickoff,week,props FROM (SELECT DISTINCT ON(game_id) game_id,payload->>'kickoff' AS kickoff,"
        "payload->>'week' AS week,payload->>'season' AS season,"
        "coalesce(payload->'official_prop_record','[]'::jsonb)||coalesce(payload->'official_td_record','[]'::jsonb) AS props "
        "FROM ledger_public_versions ORDER BY game_id,id DESC) latest WHERE season=%s AND week IS NOT NULL",
        (str(int(season)),)).fetchall()


def auto(bundle, now=None):
    now = now or datetime.now(timezone.utc)
    season = int(bundle["season"])
    with store.connect() as conn:
        before = waiting(_published(conn, season), now)
        if not before:
            return {"skipped": "No finished props are waiting on stats"}
        last = conn.execute("SELECT payload FROM ledger_settings WHERE name='prop-grading'").fetchone()
        last = last["payload"] if last else {}
        if last.get("at") and now - pd.Timestamp(last["at"]) < EVERY:
            return {"skipped": "Checked recently"}
        official = not last.get("official_at") or now - pd.Timestamp(last["official_at"]) >= OFFICIAL_EVERY
        state = dict(at=now.isoformat(), waiting=len(before),
                     official_at=now.isoformat() if official else last.get("official_at"))
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES('prop-grading',%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=excluded.payload", (Jsonb(state),))
        people = {}
        for row in _published(conn, season):
            for prop in row.get("props") or []:
                if (row["game_id"], int(row["week"]), str(prop.get("player_id")), prop.get("stat")) in before:
                    people[str(prop.get("player_id"))] = dict(game_id=row["game_id"], week=int(row["week"]),
                        player_id=str(prop.get("player_id")), player_name=prop.get("player_name"), team=prop.get("team"))
    from src.official_public import refresh
    try:
        from src import espn_stats
        state["espn"] = f"{espn_stats.ingest(season, list(people.values()))} stat lines"
    except Exception as exc:
        # ESPN is a convenience. nflverse below still grades everything, just later.
        LOG.warning("ESPN box scores unavailable: %s", exc)
        state["espn"] = f"unavailable: {exc}"[:300]
    if official:
        try:
            from src.simlab_leans import refresh_finals
            refresh_finals(season, weeks={week for _, week, _, _ in before})
        except Exception as exc:
            LOG.warning("nflverse player stats unavailable: %s", exc)
            state["official"] = f"unavailable: {exc}"[:300]
    refresh()
    with store.connect() as conn:
        after = waiting(_published(conn, season), now)
    settled = len(before - after)
    if settled:
        LOG.info("Props graded automatically: %s settled, %s still waiting on stats", settled, len(after))
        try:
            from src.props_records import refresh_public_records
            from src.recap import generate
            refresh_public_records()
            generate(bundle, season, bundle["week"], "week")
        except Exception:
            LOG.exception("Props graded; record pages or recap images will catch up on the next score update")
    state.update(settled=settled, still_waiting=len(after))
    with store.connect() as conn:
        conn.execute("UPDATE ledger_settings SET payload=%s WHERE name='prop-grading'", (Jsonb(state),))
    return {"settled": settled, "waiting": len(after)}
