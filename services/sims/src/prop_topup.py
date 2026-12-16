"""Midweek player-line top-up.

Books post player props game by game through the week: primetime and marquee games
early, most Sunday games not until Wednesday or Thursday. A game's props were pulled
only when it published (the weekly first sim, then the evening before), so a game the
books had not priced on Tuesday showed no props, and could not be hand-picked, until
the night before it kicked off.

This step re-pulls such a game's props every few hours until the core markets are
saved, then adds them to the game's public version. The sim is not re-run and the
game's picks are not touched: the same saved sim is priced against the new lines.
"""
import copy
import logging
import os
import time
from datetime import datetime, timedelta, timezone

from psycopg.types.json import Jsonb
from src import simlab_store as store

LOG = logging.getLogger(__name__)
# A game is covered once every one of these has a saved price from an allowed book.
CORE = ("passing_yards", "rushing_yards", "receiving_yards", "receptions")
CHECK_SECONDS = 300
_last_check = None


def gap_hours():
    return float(os.getenv("PROP_TOPUP_HOURS", "6"))


def max_attempts():
    return int(os.getenv("PROP_TOPUP_MAX_PULLS", "20"))


def enabled():
    from src import simlab_prop_market as prop_market
    return prop_market.enabled() and os.getenv("PROP_TOPUP_ENABLED", "true").lower() != "false"


def covered(conn, game_ids):
    """{game_id: core stats that have a saved price from an allowed book (or typed in by hand)}."""
    from src.books import allowed
    have = {gid: set() for gid in game_ids}
    for r in conn.execute("SELECT game_id,source,payload->>'stat' AS stat,payload->>'book' AS book "
                          "FROM ledger_prop_quotes WHERE game_id=ANY(%s) GROUP BY 1,2,3,4", (list(game_ids),)):
        if r["stat"] in CORE and (r["source"] == "manual" or allowed(r["book"])):
            have[r["game_id"]].add(r["stat"])
    return have


def waiting(bundle, season, week, now=None):
    """Unstarted games of the week that have no saved price yet for one of the core markets."""
    from src.prediction_log import kickoff_time
    now = now or datetime.now(timezone.utc)
    games = bundle["schedules"]
    games = games.loc[(games.season == season) & (games.week == week)]
    rows = []
    for _, g in games.iterrows():
        ko = kickoff_time(g)
        if ko is not None and now < ko:
            rows.append((g, ko))
    if not rows:
        return []
    with store.connect() as conn:
        have = covered(conn, [g.game_id for g, _ in rows])
    return [dict(game_id=g.game_id, home_team=g.home_team, away_team=g.away_team, kickoff=ko.isoformat(),
                 missing=[s for s in CORE if s not in have[g.game_id]])
            for g, ko in sorted(rows, key=lambda r: r[1]) if len(have[g.game_id]) < len(CORE)]


def _signature(props):
    return sorted((str(p.get("player_id")), str(p.get("stat")), str(p.get("side")), str(p.get("line")),
                   str(p.get("book")), str(p.get("price"))) for p in props)


def republish(bundle, game_id, now=None):
    """Price the published sim against the props saved now. True when a new version was written.

    Like a line-only update: the last public version is copied and only its prop list changes.
    """
    from src import simlab
    from src.public_publish import insert, ranked_props, leaves, PROP
    from src.publication_policy import freeze_at
    from src.simlab_leans import prop_quotes
    from src.workflow_settings import load
    now = now or datetime.now(timezone.utc)
    config = load()
    quotes = prop_quotes(game_id)
    game = simlab.fixture(bundle, game_id)
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        row = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id DESC LIMIT 1",
                           (game_id,)).fetchone()
        old = row["payload"] if row else None
        if not old or not old.get("pick_contract") or not old.get("source_job_id") or now >= freeze_at(dict(kickoff=old["kickoff"]), config):
            return False
        job = conn.execute(
            "SELECT CASE WHEN result ? 'official_by_game' THEN result->'official_by_game'->%s ELSE result END AS result "
            "FROM ledger_workflow_jobs WHERE id=%s", (game_id, old["source_job_id"])).fetchone()
        result = ((job or {}).get("result") or {}).get("official")
        # Only ever the sim that is on the site: never an older or newer one.
        if not result or str(result.get("simmed_at")) != str(old.get("simulated_at")):
            return False
        fresh = store.safe_json([leaves(p, PROP) for p in ranked_props(game, result, quotes)])
        if _signature(fresh) == _signature(old.get("props") or []):
            return False
        p = copy.deepcopy(old)
        p.pop("system_update", None)
        p.update(props=fresh, quote_only=True, props_only=True)
        try:   # the player pages' lines follow the same new prices
            from src.public_publish import PLAYER_LINE
            from src.player_lines import build as build_lines
            p["player_lines"] = store.safe_json([leaves(r, PLAYER_LINE) for r in build_lines(game, result, quotes)])
        except Exception:
            pass
        return bool(insert(p, conn, publication=True))


def run(bundle, now=None, *, force=False):
    """Worker step: one top-up pull per pass, for the earliest game still missing lines."""
    global _last_check
    if not enabled():
        return None
    if not force and _last_check is not None and time.monotonic()-_last_check < CHECK_SECONDS:
        return None
    _last_check = time.monotonic()
    from src import simlab, simlab_prop_market as prop_market
    from src.prediction_log import kickoff_time
    from src.workflow_plan import game_stages
    from src.workflow_settings import load
    now = now or datetime.now(timezone.utc)
    config = load()
    games = []
    for _, g in bundle["fixtures"].iterrows():
        ko = kickoff_time(g)
        # The evening-before update pulls every game's props itself; stop an hour ahead of it.
        if ko is not None and now < game_stages(g, config)["final"]-timedelta(hours=1):
            games.append((ko, g))
    if not games:
        return None
    ids = [g.game_id for _, g in games]
    with store.connect() as conn:
        have = covered(conn, ids)
        public = {r["game_id"] for r in conn.execute(
            "SELECT DISTINCT game_id FROM ledger_public_versions WHERE game_id=ANY(%s)", (ids,))}
        states = {r["name"].split(":", 1)[1]: r["payload"] for r in conn.execute(
            "SELECT name,payload FROM ledger_settings WHERE name=ANY(%s)", (["prop-topup:"+i for i in ids],))}
    for _, game in sorted(games, key=lambda r: r[0]):
        gid = game.game_id
        # Before the first publication the first sim's own pull is still to come.
        if gid not in public or len(have[gid]) == len(CORE):
            continue
        state = dict(states.get(gid) or dict(attempts=0))
        if state.get("attempts", 0) >= max_attempts():
            continue
        gap = timedelta(hours=gap_hours())
        if state.get("at") and now-datetime.fromisoformat(state["at"]) < gap:
            continue
        with store.connect() as conn:
            event = conn.execute("SELECT event_id FROM ledger_market_quotes WHERE game_id=%s "
                                 "ORDER BY pulled_at DESC LIMIT 1", (gid,)).fetchone()
            recent = event and conn.execute(
                "SELECT 1 FROM ledger_market_pulls WHERE reason='player_props' AND status='success' "
                "AND pulled_at>%s AND payload->>'id'=%s LIMIT 1", (now-gap, event["event_id"])).fetchone()
        if recent:
            continue  # this game's props were pulled (by a sim or by hand) inside the gap
        players = []
        for team in (game.home_team, game.away_team):
            players.extend(simlab.roster(bundle, team).assign(team=team).to_dict("records"))
        outcome = dict(game_id=gid)
        try:
            result = prop_market.refresh(game, players, stage="topup")
            state.update(attempts=state.get("attempts", 0)+1, at=now.isoformat(), result=result, error=None)
            outcome.update(result)
        except ValueError as exc:
            if "already running" in str(exc):
                return None  # another price request holds the lock; the next pass tries again
            state.update(attempts=state.get("attempts", 0)+1, at=now.isoformat(), error=str(exc))
            outcome.update(error=str(exc))
            LOG.warning("Player line top-up for %s not pulled: %s", gid, exc)
        with store.connect() as conn:
            conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) "
                         "DO UPDATE SET payload=EXCLUDED.payload", ("prop-topup:"+gid, Jsonb(store.safe_json(state))))
        with store.connect() as conn:
            gained = covered(conn, [gid])[gid]-have[gid]
        # Only when a core market arrived: a pull that still holds just TD prices changes nothing on the site.
        if gained:
            outcome["markets_added"] = sorted(gained)
            try:
                outcome["published"] = republish(bundle, gid, now)
            except Exception as exc:  # the saved prices stay; the next publication carries them
                outcome["published"] = False
                LOG.warning("Player lines for %s saved but not added to the site: %s", gid, exc)
            LOG.info("Player line top-up %s: %s quotes, added to site: %s", gid, outcome.get("quotes"), outcome["published"])
        return outcome
    return None
