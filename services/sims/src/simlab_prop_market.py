"""Opt-in per-event props, using the same shared paid-request quota guard."""
import os
import re
from datetime import datetime, timezone, timedelta
from uuid import uuid4

from psycopg.types.json import Jsonb
from src import books, simlab_store as store, simlab_market as market
from src.simlab_leans import save_prop

MARKETS = {"player_pass_yds": "passing_yards", "player_rush_yds": "rushing_yards",
           "player_reception_yds": "receiving_yards", "player_receptions": "receptions",
           "player_anytime_td": "anytime_td", "player_tds_over":"two_plus_td"}  # First and Last TD are not pulled: nothing draws or grades them
MARKETS.update(player_pass_attempts="passing_attempts",player_pass_completions="completions",
               player_pass_interceptions="interceptions",player_pass_tds="passing_tds",
               player_rush_attempts="rushing_attempts",player_rush_reception_yds="rush_rec_yards",
               player_pass_rush_yds="pass_rush_yards")
ESTIMATED_CREDITS = len(MARKETS)  # one US region


# Every publication carries player props. Set MARKET_PLAYER_PROPS_ENABLED=false
# to stop paying for them; manual entry stays available either way.
STAGES = ("initial", "news", "final", "game_day")


def enabled():
    return os.getenv("MARKET_PLAYER_PROPS_ENABLED", "true").lower() != "false"


def _savable(stat, line, prices):
    """The checks save_prop makes on a line and its prices, so a bad row is skipped, not raised."""
    from src.simlab_leans import implied, number
    td = stat in ("anytime_td", "first_td", "last_td", "two_plus_td")
    try:
        implied(prices["Over"])
        if not td or prices.get("Under") is not None:
            implied(prices.get("Under"))
    except (TypeError, ValueError):
        return False
    value = number(line)
    return value is not None and value >= 0


def normalize(payload, players):
    from src.player_usage import name_key
    from src.books import allowed
    names = {}
    for player in players:
        names.setdefault(name_key(player["player_name"]), []).append(player)
    rows = []
    for book in payload.get("bookmakers", []):
        if not allowed(book.get("key")):
            continue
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
                if book.get("key") == "kalshi" and not _savable(stat, line, prices):
                    continue  # one odd row (an exchange with an empty side) must not sink the whole import
                player = matches[0]
                rows.append(dict(player_id=player["player_id"], player_name=player["player_name"], team=player["team"],
                                 stat=stat, line=line, over_price=prices["Over"], under_price=prices.get("Under"),
                                 book=book.get("title") or book["key"], quoted_at=item.get("last_update") or book.get("last_update")))
    return rows


def refresh(game, players, *, stage=None, confirmed=False, markets=None):
    """markets: the Odds API market keys to pull; all of them unless the closing pull narrows it."""
    wanted = [m for m in MARKETS if markets is None or m in markets]
    if not wanted:
        raise ValueError("No known prop markets were requested.")
    estimate = len(wanted)
    if not enabled():
        raise ValueError("Odds API player props are disabled. Manual entry remains available.")
    if stage == "manual" and not confirmed:
        raise ValueError("Confirm the estimated paid credits before pulling props.")
    if stage not in STAGES + ("manual", "closing", "td_slate", "topup"):
        raise ValueError("Player props are pulled only by a publishing stage or a manual request.")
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
            # Publishing stages pull one game's props each, back to back across a
            # slate (Tuesday's first sims publish every game within minutes).
            # They are never held by another game's request; a repeat request for
            # this same event within five minutes is. The advisory lock and the
            # credit reserve below protect every pull.
            recent = conn.execute(
                "SELECT 1 FROM ledger_market_pulls WHERE reason='player_props' "
                "AND pulled_at>now()-interval '5 minutes' AND payload->>'id'=%s LIMIT 1",
                (event["event_id"],)).fetchone()
            stage_batch = stage in STAGES + ("closing", "td_slate", "topup")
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
            if remaining < max(40, market.min_credits()) + estimate:
                raise ValueError("Prop pull refused: remaining credits are below the quota reserve.")
            paid = True
            payload, headers, error = market._request(
                f"sports/americanfootball_nfl/events/{event['event_id']}/odds/",
                dict(regions="us", bookmakers=books.REQUEST, markets=",".join(wanted), oddsFormat="american"))
            cost = market._integer(headers, "x-requests-last")
            after = market._integer(headers, "x-requests-remaining")
            remaining = after if after is not None else max(0, remaining-(cost if cost is not None else estimate))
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
            conn.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,remaining,credits_used,payload) "
                         "VALUES(%s,now(),'player_props','success',%s,%s,%s)",
                         (pull_id, remaining, cost, Jsonb(payload)))
            conn.commit()
            returned = sorted({m["key"] for b in payload.get("bookmakers", []) for m in b.get("markets", [])})
            return dict(quotes=len(rows), credits_used=cost, remaining=remaining,
                        markets_returned=returned)
        except Exception as exc:
            conn.rollback()
            if paid and not accounted:
                conn.execute("UPDATE ledger_market_state SET remaining=greatest(0,remaining-%s),quota_checked_at=NULL WHERE singleton=1",
                             (estimate,))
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
