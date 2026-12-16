"""Live market ledger: one paid request, atomic append, shared quota/rate guard."""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone, timedelta
from urllib.request import Request, urlopen
from urllib.parse import urlencode
from urllib.error import HTTPError, URLError
from uuid import uuid4

import pandas as pd
from psycopg.types.json import Jsonb

from src import books, simlab_store as store
from src import simlab_market_data as data

LOG = logging.getLogger(__name__)
LOCK = (739306, 1)


def status():
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_market_state WHERE singleton=1").fetchone() or {}


def _request(path, params):
    # Never propagate HTTP exception strings: URLs contain credentials.
    key = os.getenv("ODDS_API_KEY")
    if not key:
        raise RuntimeError("ODDS_API_KEY is missing. Add it to production Secrets before updating lines.")
    url = "https://api.the-odds-api.com/v4/"+path+"?"+urlencode(dict(params, apiKey=key))
    try:
        with urlopen(Request(url), timeout=25) as response:
            headers = {k.lower(): v for k, v in response.headers.items()}
            raw = response.read(12_000_001)
    except HTTPError as exc:
        headers = {k.lower(): v for k, v in (exc.headers or {}).items()}
        return None, headers, f"The Odds API returned HTTP {exc.code}. No lines were changed."
    except (OSError, URLError, TimeoutError):
        raise RuntimeError("The Odds API could not be reached. No lines were changed; no retry was made.") from None
    if len(raw) > 12_000_000:
        raise RuntimeError("The Odds API response was too large. No lines were changed.")
    try:
        return json.loads(raw), headers, None
    except (ValueError, UnicodeError):
        return None, headers, "The Odds API returned invalid JSON. No lines were changed."


def _integer(headers, name):
    try:
        value = int(float(headers[name]))
        return value if value >= 0 else None
    except (KeyError, TypeError, ValueError, OverflowError):
        return None


def min_credits():
    return max(3, int(os.getenv("MARKET_MIN_CREDITS", "40")))


def _fetch():
    return _request("sports/americanfootball_nfl/odds/", dict(
        regions="us", bookmakers=books.REQUEST, markets="spreads,totals,h2h", oddsFormat="american", dateFormat="iso",
        commenceTimeFrom=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")))


def refresh(bundle, reason="manual"):
    """No inference calls, local writes, or updates to previous snapshots."""
    now, pull_id = datetime.now(timezone.utc), str(uuid4())
    # Session advisory lock spans the network request. Metadata commits before
    # fetching; crashes/failures cannot permit a second paid pull within 5 min.
    with store.connect() as conn:
        acquired = conn.execute("SELECT pg_try_advisory_lock(%s,%s) AS ok", LOCK).fetchone()["ok"]
        conn.commit()
        if not acquired:
            raise RuntimeError("A market update is already running. Please wait.")
        try:
            state = conn.execute("SELECT * FROM ledger_market_state WHERE singleton=1").fetchone() or {}
            conn.commit()
            if state.get("last_attempt_at") and now-state["last_attempt_at"] < timedelta(minutes=5):
                wait = max(1, int(300-(now-state["last_attempt_at"]).total_seconds())+1)
                raise RuntimeError(f"Market updates run at most once per 5 minutes. Try again in {wait} seconds.")
            conn.execute("INSERT INTO ledger_market_state(singleton,last_attempt_at,last_error) VALUES(1,%s,NULL) "
                         "ON CONFLICT(singleton) DO UPDATE SET last_attempt_at=EXCLUDED.last_attempt_at,last_error=NULL", (now,))
            conn.commit()
            # /sports is free. Reconcile the shared key before each paid
            # request: workspace/API clients may have spent credits since
            # this deployment's last pull.
            remaining = state.get("remaining")
            payload, cost, after = None, None, None
            paid_started, quota_accounted = False, False
            try:
                _, headers, error = _request("sports/", {})
                remaining = _integer(headers, "x-requests-remaining")
                if error or remaining is None:
                    raise RuntimeError("Could not verify remaining Odds API credits. No paid pull was made.")
                conn.execute("UPDATE ledger_market_state SET remaining=%s,quota_checked_at=%s WHERE singleton=1",
                             (remaining, now))
                conn.commit()
                if remaining < min_credits():
                    raise RuntimeError(f"Market pull refused: {remaining} credits remain, below the {min_credits()}-credit reserve.")
                paid_started = True
                payload, headers, error = _fetch()
                pulled_at = datetime.now(timezone.utc)  # Response availability, never request start.
                after = _integer(headers, "x-requests-remaining")
                cost = _integer(headers, "x-requests-last")
                after = after if after is not None else max(0, remaining-(cost if cost is not None else 3))
                # Persist quota even when parsing/import fails: the provider
                # may already have charged the request.
                conn.execute("UPDATE ledger_market_state SET remaining=%s,quota_checked_at=%s WHERE singleton=1",
                             (after, pulled_at))
                conn.commit()
                quota_accounted = True
                if error:
                    raise RuntimeError(error)
                rows, unmatched = data.normalize(payload, bundle["schedules"], pulled_at)
                conn.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,remaining,credits_used,payload) "
                             "VALUES(%s,%s,%s,'success',%s,%s,%s)",
                             (pull_id, pulled_at, reason, after, cost, Jsonb(store.safe_json(payload))))
                for row in rows:
                    conn.execute("INSERT INTO ledger_market_quotes "
                                 "(pull_id,pulled_at,game_id,event_id,book,market,side,number,price,source_updated_at) "
                                 "VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                                 (pull_id, pulled_at, row["game_id"], row["event_id"], row["book"], row["market"],
                                  row["side"], row["number"], row["price"], row["source_updated_at"]))
                conn.execute("UPDATE ledger_market_state SET last_pulled_at=%s,last_error=NULL WHERE singleton=1", (pulled_at,))
                conn.commit()
            except Exception as exc:
                conn.rollback()
                message = str(exc) if isinstance(exc, RuntimeError) else "Market import failed. No lines were changed."
                if paid_started and not quota_accounted:
                    # A timeout may still have been billed. Reserve the normal
                    # three credits until the next free quota reconciliation.
                    conn.execute("UPDATE ledger_market_state SET remaining=greatest(0,remaining-3),quota_checked_at=NULL "
                                 "WHERE singleton=1")
                conn.execute("UPDATE ledger_market_state SET last_error=%s WHERE singleton=1", (message,))
                conn.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,remaining,credits_used,payload,error) "
                             "VALUES(%s,%s,%s,'error',%s,%s,%s,%s) ON CONFLICT(id) DO NOTHING",
                             (pull_id, now, reason, after, cost,
                              Jsonb(store.safe_json(payload) if isinstance(payload, (list, dict)) else {}), message))
                conn.commit()
                raise RuntimeError(message) from None
        finally:
            conn.rollback()
            conn.execute("SELECT pg_advisory_unlock(%s,%s)", LOCK)
            conn.commit()
    summary = dict(pull_id=pull_id, pulled_at=pulled_at, remaining=after, credits_used=cost,
                   quote_count=len(rows), game_count=len({r["game_id"] for r in rows}), unmatched=unmatched)
    LOG.info("Market pull: %s games, %s quotes, %s credits, %s remaining",
             summary["game_count"], len(rows), cost, after)
    # The books list each game at its real start. A game the NFL moved after
    # the schedule was built gets that time as its kickoff everywhere.
    try:
        from src import kickoff_corrections
        moved = kickoff_corrections.from_rows(rows, bundle["schedules"])
        if moved:
            with store.connect() as conn:
                kickoff_corrections.record(conn, bundle["season"], moved)
            kickoff_corrections.apply_bundle(bundle)
            summary["kickoff_corrections"] = moved
    except Exception:
        LOG.warning("Market pull saved; kickoff corrections will be retried on the next pull.")
    # Milestones are supplemental derived evidence; a metadata failure must
    # never report an already committed paid pull as failed or repeat it.
    try:
        from src.simlab_market_clv import sync
        sync(bundle)
    except Exception:
        LOG.warning("Market pull saved; milestone metadata will be retried on the next view.")
    return summary


def lock_quotes(bundle, games):
    """Use a fresh persisted pull for new locks; never bypass the quota guard."""
    from src.odds_history import summarize_odds
    # Reuse a successful pull from the same five-minute collection window.
    # Existing lock_picks independently validates quote age and both markets.
    with store.connect() as conn:
        latest = conn.execute("SELECT * FROM ledger_market_pulls WHERE status='success' AND reason<>'player_props' "
                              "ORDER BY pulled_at DESC LIMIT 1").fetchone()
    if not latest or datetime.now(timezone.utc)-latest["pulled_at"] >= timedelta(minutes=5):
        result = refresh(bundle, reason="official lock")
        latest = dict(id=result["pull_id"], pulled_at=result["pulled_at"])
    with store.connect() as conn:
        rows = conn.execute("SELECT * FROM ledger_market_quotes WHERE pull_id=%s", (latest["id"],)).fetchall()
    quotes = summarize_odds(data.wide(rows), games, as_of=datetime.now(timezone.utc))
    from src.market_freshness import require as require_fresh
    for _, quote in quotes.iterrows():
        require_fresh(quote.to_dict())
    return dict(status="ok", pull_id=latest["id"], pull_timestamp=latest["pulled_at"].isoformat()), quotes


def quote_rows(game_ids=None):
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_market_quotes WHERE (%s::text[] IS NULL OR game_id=ANY(%s)) "
                            "ORDER BY pulled_at,id", (game_ids, game_ids)).fetchall()


def quotes(bundle, games=None):
    from src.odds_history import summarize_odds
    from src.prediction_log import kickoff_time
    games = bundle["fixtures"] if games is None else games
    rows = list(bundle.get("market_quotes", [])) + quote_rows(list(games.game_id))
    history = data.history(bundle, rows)
    result = summarize_odds(history, games, as_of=datetime.now(timezone.utc))
    result["moneyline_pull_timestamp"] = None
    for side in ("home", "away"):
        result["consensus_"+side+"_moneyline"] = None
        result["best_"+side+"_moneyline"] = None
        result["best_"+side+"_moneyline_book"] = None
    for i, game in enumerate(games.itertuples(index=False)):
        ko = kickoff_time(game)
        eligible = [r for r in rows if r["game_id"] == game.game_id and r["market"] == "h2h"
                    and ko and r["pulled_at"] < ko and r["pulled_at"] <= datetime.now(timezone.utc)]
        if not eligible:
            continue
        at = max(r["pulled_at"] for r in eligible)
        result.loc[i, "moneyline_pull_timestamp"] = pd.Timestamp(at).isoformat()
        for side in ("home", "away"):
            side_rows = [r for r in eligible if r["pulled_at"] == at and r["side"] == side]
            if side_rows:
                best = max(side_rows, key=lambda r: r["price"])
                result.loc[i, "consensus_"+side+"_moneyline"] = pd.Series([r["price"] for r in side_rows]).median()
                result.loc[i, "best_"+side+"_moneyline"] = best["price"]
                result.loc[i, "best_"+side+"_moneyline_book"] = best["book"]
    return result


def game_data(bundle, game_id):
    from src.simlab_market_clv import sync, records
    game = bundle["schedules"].loc[bundle["schedules"].game_id.eq(game_id)].iloc[0]
    history = data.timeline(data.history(bundle, quote_rows([game_id])), game)
    milestones = sync(bundle, [game_id])
    return dict(history=history, milestones=[dict(kind=r["kind"], **r["payload"]) for r in milestones],
                clv=records(bundle, milestones).to_dict("records"))


def clv_records(bundle):
    from src.simlab_market_clv import sync, records
    return records(bundle, sync(bundle))


def schedule_info(bundle):
    from src.simlab_market_schedule import info
    return info(bundle)
