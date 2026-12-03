"""Opt-in per-event props, using the same shared paid-request quota guard."""
import os
import re
from datetime import datetime, timezone, timedelta
from uuid import uuid4

from psycopg.types.json import Jsonb
from src import simlab_store as store, simlab_market as market
from src.simlab_leans import save_prop

MARKETS = {"player_pass_yds": "passing_yards", "player_rush_yds": "rushing_yards",
           "player_reception_yds": "receiving_yards", "player_receptions": "receptions",
           "player_anytime_td": "anytime_td", "player_1st_td":"first_td",
           "player_last_td":"last_td", "player_tds_over":"two_plus_td"}
MARKETS.update(player_pass_attempts="passing_attempts",player_pass_completions="completions",
               player_pass_interceptions="interceptions",player_pass_tds="passing_tds",
               player_rush_attempts="rushing_attempts",player_rush_reception_yds="rush_rec_yards",
               player_pass_rush_yds="pass_rush_yards")
ESTIMATED_CREDITS = len(MARKETS)  # one US region


def enabled():
    return os.getenv("MARKET_PLAYER_PROPS_ENABLED", "false").lower() == "true"


def normalize(payload, players):
    from src.player_usage import name_key
    names = {}
    for player in players:
        names.setdefault(name_key(player["player_name"]), []).append(player)
    rows = []
    for book in payload.get("bookmakers", []):
        for item in book.get("markets", []):
            stat = MARKETS.get(item.get("key"))
            if not stat:
                continue
            paired = {}
            for outcome in item.get("outcomes", []):
                side = {"Yes": "Over", "No": "Under"}.get(outcome.get("name"), outcome.get("name"))
                line = .5 if stat in ("anytime_td","first_td","last_td") else outcome.get("point")
                if stat == "two_plus_td" and line != 1.5:
                    continue
                paired.setdefault((outcome.get("description"), line), {})[side] = outcome.get("price")
            for (name, line), prices in paired.items():
                matches = names.get(name_key(name or ""), [])
                if len(matches) != 1 or "Over" not in prices or (stat not in ("anytime_td","first_td","last_td","two_plus_td") and "Under" not in prices):
                    continue
                player = matches[0]
                rows.append(dict(player_id=player["player_id"], player_name=player["player_name"], team=player["team"],
                                 stat=stat, line=line, over_price=prices["Over"], under_price=prices.get("Under"),
                                 book=book.get("title") or book["key"], quoted_at=item.get("last_update") or book.get("last_update")))
    return rows


def refresh(game, players, *, stage=None, shadow_run_id=None, confirmed=False):
    if not enabled():
        raise ValueError("Odds API player props are disabled. Manual entry remains available.")
    if stage == "manual" and not confirmed:
        raise ValueError("Confirm the estimated paid credits before pulling props.")
    if stage not in ("final", "game_day", "manual"):
        raise ValueError("Player props are pulled only at Final and game-day stages.")
    from src.prediction_log import kickoff_time
    import pandas as pd
    if kickoff_time(game) is None or pd.Timestamp.now(tz="UTC") >= pd.Timestamp(kickoff_time(game)):
        raise ValueError("Player prop pulls are only available before kickoff.")
    now, pull_id = datetime.now(timezone.utc), str(uuid4())
    with store.connect() as conn:
        if not conn.execute("SELECT pg_try_advisory_lock(%s,%s) AS ok", market.LOCK).fetchone()["ok"]:
            raise ValueError("A market update is already running.")
        conn.commit()
        paid, accounted, payload, cost, remaining = False, False, {}, 0, None
        try:
            event = conn.execute("SELECT event_id FROM ledger_market_quotes WHERE game_id=%s "
                                 "ORDER BY pulled_at DESC LIMIT 1", (game.game_id,)).fetchone()
            if not event or not re.fullmatch(r"[a-zA-Z0-9_-]+", event["event_id"]):
                raise ValueError("Update game market data first to identify this event.")
            state = conn.execute("SELECT * FROM ledger_market_state WHERE singleton=1").fetchone() or {}
            # A scheduled stage pulls team lines immediately before props. Allow
            # that batch, but never repeat a prop request for this event within
            # five minutes. The same advisory lock and reserve protect both.
            recent = conn.execute(
                "SELECT 1 FROM ledger_market_pulls WHERE reason='player_props' "
                "AND pulled_at>now()-interval '5 minutes' AND payload->>'id'=%s LIMIT 1",
                (event["event_id"],)).fetchone()
            last_team = conn.execute(
                "SELECT reason FROM ledger_market_pulls WHERE status='success' "
                "AND reason IN ('workflow final','workflow game_day') "
                "AND pulled_at>now()-interval '5 minutes' LIMIT 1").fetchone()
            stage_batch = stage != "manual" and last_team and last_team["reason"] in ("workflow final", "workflow game_day")
            if recent or (state.get("last_attempt_at") and now-state["last_attempt_at"] < timedelta(minutes=5) and not stage_batch):
                raise ValueError("A paid market request was attempted within five minutes. Please wait.")
            conn.execute("INSERT INTO ledger_market_state(singleton,last_attempt_at) VALUES(1,%s) "
                         "ON CONFLICT(singleton) DO UPDATE SET last_attempt_at=EXCLUDED.last_attempt_at", (now,))
            conn.commit()
            _, headers, error = market._request("sports/", {})
            remaining = market._integer(headers, "x-requests-remaining")
            if error or remaining is None:
                raise ValueError("Could not verify Odds API credits; no paid pull was made.")
            conn.execute("UPDATE ledger_market_state SET remaining=%s,quota_checked_at=%s WHERE singleton=1", (remaining, now))
            conn.commit()
            if remaining < max(40, market.min_credits()) + ESTIMATED_CREDITS:
                raise ValueError("Prop pull refused: remaining credits are below the quota reserve.")
            paid = True
            payload, headers, error = market._request(
                f"sports/americanfootball_nfl/events/{event['event_id']}/odds/",
                dict(regions="us", markets=",".join(MARKETS), oddsFormat="american"))
            cost = market._integer(headers, "x-requests-last")
            after = market._integer(headers, "x-requests-remaining")
            remaining = after if after is not None else max(0, remaining-(cost if cost is not None else ESTIMATED_CREDITS))
            conn.execute("UPDATE ledger_market_state SET remaining=%s,quota_checked_at=now() WHERE singleton=1", (remaining,))
            conn.commit()
            accounted = True
            if error:
                raise ValueError(error)
            if not isinstance(payload, dict) or payload.get("id") != event["event_id"]:
                raise ValueError("The Odds API returned the wrong event; no props were imported.")
            rows = normalize(payload, players)
            for row in rows:
                save_prop(game, players, row, conn=conn, source="odds_api")
            from src.shadow_api_props import capture
            from src.shadow_store import STAT_LABELS
            shadow_count = capture(conn, game.game_id,
                [r for r in rows if r["stat"] in STAT_LABELS],
                pull_id, run_id=shadow_run_id)
            conn.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,remaining,credits_used,payload) "
                         "VALUES(%s,now(),'player_props','success',%s,%s,%s)",
                         (pull_id, remaining, cost, Jsonb(payload)))
            conn.commit()
            returned = sorted({m["key"] for b in payload.get("bookmakers", []) for m in b.get("markets", [])})
            return dict(quotes=len(rows), credits_used=cost, remaining=remaining,
                        markets_returned=returned, shadow_rows=shadow_count)
        except Exception as exc:
            conn.rollback()
            if paid and not accounted:
                conn.execute("UPDATE ledger_market_state SET remaining=greatest(0,remaining-%s),quota_checked_at=NULL WHERE singleton=1",
                             (ESTIMATED_CREDITS,))
            message = str(exc) if isinstance(exc, (ValueError, RuntimeError)) else "Prop import failed; no quotes were saved."
            if paid:
                conn.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,remaining,credits_used,payload,error) "
                             "VALUES(%s,now(),'player_props','error',%s,%s,%s,%s)",
                             (pull_id, remaining, cost, Jsonb(payload or {}), message))
            conn.commit()
            raise ValueError(message) from None
        finally:
            conn.rollback()
            conn.execute("SELECT pg_advisory_unlock(%s,%s)", market.LOCK)
            conn.commit()
