"""Closing line value for the official player props (Nov 28 2026).

The record says whether a prop won. Closing line value says whether the bet was
a good one: did the books move toward our side between the pick and kickoff.
Over a few hundred plays it is the earliest honest sign of a real edge, long
before the win-loss record means anything.

Two parts, both run by the worker's publication loop:

1. A closing price pull about 15 minutes before kickoff, only for games that
   hold official props and only for the markets those props are in, so it costs
   about one Odds API credit per market (set PROP_CLOSING_PULL=off to stop it).
2. After kickoff, each official prop is measured once against the last prices
   saved before kickoff and the result is kept in ledger_settings
   ("prop-clv:<game_id>"). Prices are never read after kickoff.

For each prop:
  closing_line   the middle of the allowed books' last lines before kickoff
  clv_line       how far the line moved our way (over: close - ours; under: ours - close)
  closing_fair   the no-vig chance of our side at our line, when a book still had that line
  clv_ev         expected return per unit of our price against that no-vig chance
  clv_price      at the same line, the best closing price's implied chance minus ours, in points
                 (positive: nobody was offering our price any more)
  beat_close     1 beat it, -1 lost to it, 0 same (line first; same line, then our price against
                 the best closing price at any allowed book)
  closing_minutes  how long before kickoff the newest price used was saved

The top 10 TD plays (src/official_tds.py) are measured the same way. Books sell only the
"yes" side of an anytime TD, so there is no no-vig chance and no clv_ev unless a two-sided
price (Kalshi) was on file; clv_price and beat_close carry it.

RULE 2 (Nov 28, later the same day): at the same line the play is judged against the BEST
closing price, not the books' average. Our price was the best of several books when picked,
so the average made it look like a beat when nothing had moved. Games measured under the
first rule are measured again.
"""
from datetime import datetime, timedelta, timezone
import logging
import os
from statistics import median

import pandas as pd
from psycopg.types.json import Jsonb

from src import simlab_store as store

LOG = logging.getLogger(__name__)
WINDOW_MINUTES = 240   # older than this before kickoff is not a closing price (the game-day pull is ~3 hours out)
PULL_FROM, PULL_UNTIL = 20, 3   # the closing pull runs between 20 and 3 minutes before kickoff
PULL_ATTEMPTS = 3
PRICE_TOLERANCE = .005
RULE = 2
FIELDS = ("closing_line", "clv_line", "closing_fair", "clv_ev", "clv_price", "beat_close", "closing_minutes", "closing_books")


def pull_enabled():
    return os.getenv("PROP_CLOSING_PULL", "on").lower() not in ("off", "false", "0")


def _implied(price):
    price = float(price)
    return 100/(price+100) if price > 0 else -price/(100-price)


def _decimal(price):
    price = float(price)
    return 1+price/100 if price > 0 else 1+100/-price


def _number(value):
    try:
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def measure(prop, quotes, kickoff):
    """quotes: dicts with player_id, stat, book, line, over_price, under_price, captured_at (before kickoff)."""
    from src.books import key as book_key
    empty = dict.fromkeys(FIELDS)
    line, price = _number(prop.get("line")), _number(prop.get("price"))
    over = str(prop.get("side", "")).lower() == "over"
    if line is None or str(prop.get("side", "")).lower() not in ("over", "under"):
        return empty
    latest = {}
    for q in quotes:
        if str(q.get("player_id")) != str(prop.get("player_id")) or q.get("stat") != prop.get("stat"):
            continue
        over_price, under_price, quoted = _number(q.get("over_price")), _number(q.get("under_price")), _number(q.get("line"))
        if under_price is not None and abs(under_price) < 100:
            under_price = None
        if None in (over_price, quoted) or abs(over_price) < 100 or (under_price is None and not over):
            continue
        a = _implied(over_price)
        b = None if under_price is None else _implied(under_price)   # a book's anytime TD price has no other side
        row = dict(line=quoted, at=q["captured_at"], fair=None if b is None else (a if over else b)/(a+b),
                   implied=a if over else b, balance=0. if b is None else abs(a/(a+b)-.5))
        held = latest.get(book_key(q.get("book")))
        # The newest price per book; when a book lists several lines at once, its main (most even) one.
        if held is None or (row["at"], -row["balance"]) > (held["at"], -held["balance"]):
            latest[book_key(q.get("book"))] = row
    if not latest:
        return empty
    rows = list(latest.values())
    close = median(r["line"] for r in rows)
    moved = (close-line)*(1 if over else -1)
    same = [r for r in rows if r["line"] == line]
    two_sided = [r["fair"] for r in same if r["fair"] is not None]
    fair = sum(two_sided)/len(two_sided) if two_sided else None
    priced = price is not None and abs(price) >= 100
    clv_ev = fair*_decimal(price)-1 if fair is not None and priced else None
    # Against the best price still on offer at the close: our price was the best of several books when picked.
    gap = min(r["implied"] for r in same)-_implied(price) if same and priced else None
    if moved:
        beat = 1 if moved > 0 else -1
    elif gap is not None:
        beat = 0 if abs(gap) <= PRICE_TOLERANCE else 1 if gap > 0 else -1
    else:
        beat = 0
    newest = max(r["at"] for r in rows)
    return dict(closing_line=close, clv_line=round(moved, 2), closing_fair=None if fair is None else round(fair, 4),
                clv_ev=None if clv_ev is None else round(clv_ev, 4),
                clv_price=None if gap is None or moved else round(gap, 4), beat_close=beat,
                closing_minutes=round((kickoff-newest).total_seconds()/60), closing_books=len(rows))


def _official(conn):
    """Every official prop, by game."""
    games = {}
    for r in conn.execute("SELECT payload FROM ledger_settings WHERE name LIKE 'official-props:%%' "
                          "OR name LIKE 'official-tds:%%'"):
        for p in r["payload"].get("rows", []):
            games.setdefault(p["game_id"], []).append(p)
    return games


def _kickoff(conn, game_id, rows):
    value = next((p.get("kickoff") for p in rows if p.get("kickoff")), None)
    if not value:
        found = conn.execute("SELECT payload->>'kickoff' AS kickoff FROM ledger_public_versions WHERE game_id=%s "
                             "ORDER BY id DESC LIMIT 1", (game_id,)).fetchone()
        value = found and found["kickoff"]
    if not value:
        return None
    at = pd.Timestamp(value)
    return (at.tz_localize("UTC") if at.tzinfo is None else at.tz_convert("UTC")).to_pydatetime()


def _quotes(conn, game_id, kickoff):
    from src.books import allowed
    return [dict(r["payload"], captured_at=r["captured_at"]) for r in conn.execute(
        "SELECT captured_at,source,payload FROM ledger_prop_quotes WHERE game_id=%s AND captured_at<%s "
        "AND captured_at>=%s ORDER BY captured_at,id", (game_id, kickoff, kickoff-timedelta(minutes=WINDOW_MINUTES)))
        if r["source"] == "manual" or allowed(r["payload"].get("book"))]


def compute(conn, game_id, rows, kickoff):
    from src.official_props import prop_key
    quotes = _quotes(conn, game_id, kickoff)
    return {prop_key(p): measure(p, quotes, kickoff) for p in rows}


def saved(conn, game_id):
    row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", ("prop-clv:"+game_id,)).fetchone()
    return (row["payload"] or {}).get("rows", {}) if row else {}


def attach(conn, game_id, rows):
    """Add the saved closing numbers to settled official prop rows."""
    from src.official_props import prop_key
    values = saved(conn, game_id) if rows else {}
    return [dict(row, **values.get(prop_key(row), {})) for row in rows]


def _pull(bundle, game_id, rows):
    from src import simlab, simlab_prop_market as prop_market
    wanted = sorted(api for api, stat in prop_market.MARKETS.items() if stat in {p.get("stat") for p in rows})
    if not wanted:
        return "no markets"
    game = simlab.fixture(bundle, game_id)
    players = []
    for team in (game.home_team, game.away_team):
        players.extend(simlab.roster(bundle, team).assign(team=team).to_dict("records"))
    return prop_market.refresh(game, players, stage="closing", markets=wanted)


def run(bundle, now=None):
    """Worker step: pull closing prices just before kickoff, measure once after it."""
    now = now or datetime.now(timezone.utc)
    done = dict(pulled=[], measured=[])
    with store.connect() as conn:
        games = _official(conn)
        have = {r["name"] for r in conn.execute(
            "SELECT name FROM ledger_settings WHERE name LIKE 'prop-clv:%%' AND payload->>'rule'=%s", (str(RULE),))}
        kickoffs = {gid: _kickoff(conn, gid, rows) for gid, rows in games.items() if "prop-clv:"+gid not in have}
    live = set(bundle["fixtures"].game_id) if bundle is not None and "fixtures" in bundle else set()
    for gid, kickoff in kickoffs.items():
        if kickoff is None:
            continue
        left = (kickoff-now).total_seconds()/60
        if PULL_UNTIL <= left <= PULL_FROM and gid in live and pull_enabled():
            from src import simlab_prop_market as prop_market
            if not prop_market.enabled():
                continue
            name = "prop-close-pull:"+gid
            with store.connect() as conn:
                state = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (name,)).fetchone()
            state = dict(state["payload"]) if state else dict(attempts=0, done=False)
            if state.get("done") or state.get("attempts", 0) >= PULL_ATTEMPTS:
                continue
            try:
                state.update(done=True, result=_pull(bundle, gid, games[gid]), at=now.isoformat())
                done["pulled"].append(gid)
            except ValueError as exc:
                if "already running" in str(exc):
                    continue   # another price request holds the lock; the next pass tries again
                state.update(attempts=state.get("attempts", 0)+1, error=str(exc), at=now.isoformat())
                LOG.warning("Closing prop prices for %s not pulled: %s", gid, exc)
            with store.connect() as conn:
                conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) "
                             "DO UPDATE SET payload=EXCLUDED.payload", (name, Jsonb(store.safe_json(state))))
        elif left <= 0:
            with store.connect() as conn:
                value = dict(computed_at=now.isoformat(), kickoff=kickoff.isoformat(), rule=RULE,
                             rows=compute(conn, gid, games[gid], kickoff))
                # Only a game measured under an older rule is ever written twice; the prices it reads cannot change.
                conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) DO UPDATE "
                             "SET payload=EXCLUDED.payload WHERE ledger_settings.payload->>'rule' IS DISTINCT FROM %s",
                             ("prop-clv:"+gid, Jsonb(store.safe_json(value)), str(RULE)))
            done["measured"].append(gid)
    return done


def summary(rows):
    """Totals for a list of official prop rows that carry the closing numbers."""
    seen = [r for r in rows if r.get("beat_close") is not None]
    line = [r["clv_line"] for r in seen if r.get("clv_line") is not None]
    ev = [r["clv_ev"] for r in seen if r.get("clv_ev") is not None]
    price = [r["clv_price"] for r in seen if r.get("clv_price") is not None]
    return dict(price=sum(price)/len(price) if price else None, props=len(seen), beat=sum(r["beat_close"] > 0 for r in seen), lost=sum(r["beat_close"] < 0 for r in seen),
                same=sum(r["beat_close"] == 0 for r in seen), line=sum(line)/len(line) if line else None,
                ev=sum(ev)/len(ev) if ev else None, priced=len(ev))
