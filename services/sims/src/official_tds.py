"""The week's top 10 anytime TD plays (Nov 28 2026): frozen before kickoff, one unit each, own record.

Runs beside the top 10 props (src/official_props.py) and shares its slate split
(Thursday 1, Sunday 8, Monday 1), but is a separate list with a separate record.
Since Dec 4 2026 it publishes 24 hours before each day's first kickoff (LEAD), not
one, so graphics and posts can go out the day before. Right before publishing it
pulls fresh anytime TD prices for the slate's games (one Odds API credit a game)
and every play is priced from that pull: the last publication's prices can be
days old by then. Since Dec 5 2026 plays can also be hand-picked early on the admin
Props page (picks / publish_picks / withdraw), like the top 10 props: a hand pick
is frozen at the price shown, counts toward the ten, and the automatic fill only
takes the slots left in its slate (one per team still applies to it). The rules are there to cut the two things that sank the old TD plays
(39-258 through Week 12): longshots, and "edges" that were really the sim
being wrong or behind the news.

  - Anytime TD only, starters only, sim chance at least MIN_CHANCE.
  - The sim may be at most MAX_GAP above what the price costs. A bigger gap is
    almost always news the sim has not caught, not a mispriced player.
  - Ranked by expected return per unit at the price (Kalshi's fee included),
    which must be positive. One play per player and per team.
"""
from datetime import datetime, timezone, timedelta
import logging
import copy

import pandas as pd
from psycopg.types.json import Jsonb

from src import simlab_store as store
from src.official_props import plan, prop_key

WEEK_CAP = 10
MIN_CHANCE = .25
MAX_GAP = .10
STAT = "anytime_td"
MARKET = "player_anytime_td"
LEAD = timedelta(hours=24)   # published this long before the slate's first kickoff (was 1 hour until Dec 4 2026)
PULL_ATTEMPTS = 2
LOG = logging.getLogger(__name__)


def key(season, week, slate):
    return f"official-tds:{season}:{week}:{slate}"


def measure(prop):
    """(what the price costs, the sim's gap over it, expected return per unit), or None without a usable price."""
    from src.td_card import cost
    try:
        chance, price = float(prop["probability"]), float(prop["price"])
        paid = cost(price, prop.get("book"))
    except (KeyError, TypeError, ValueError):
        return None
    if not 0 < paid < 1:
        return None
    return paid, chance - paid, chance / paid - 1


def best_prices(quotes):
    """{player_id: freshest cheapest anytime TD quote} from one game's saved quotes, or None when it has none.

    Same rule as the TD card: each book's latest price, only prices within td_card.FRESH of the
    newest pull (an older one has likely been taken down), cheapest cost (Kalshi's fee counted).
    """
    from src.td_card import FRESH, cost, stamp
    quotes = [q for q in quotes if q.get("stat") == STAT and q.get("over_price") is not None and q.get("timestamp")]
    if not quotes:
        return None
    newest = max(stamp(q["timestamp"]) for q in quotes)
    latest = {}
    for q in sorted(quotes, key=lambda q: stamp(q["timestamp"])):
        latest[(str(q["player_id"]), q.get("book"))] = q
    best = {}
    for (pid, _), q in latest.items():
        if newest - stamp(q["timestamp"]) > FRESH:
            continue
        try:
            paid = cost(q["over_price"], q.get("book"))
        except (TypeError, ValueError, ZeroDivisionError):
            continue
        if pid not in best or paid < best[pid][0]:
            best[pid] = (paid, q)
    return {pid: q for pid, (_, q) in best.items()}


def reprice(prop, quote):
    """The play at a fresher price; the sim's chance is unchanged."""
    from src.simlab_leans import implied
    price = float(quote["over_price"])
    raw = implied(price)
    under = quote.get("under_price")
    fair = raw/(raw+implied(under)) if under is not None else None
    chance = float(prop["probability"])
    prop.update(price=price, book=quote.get("book"), implied_probability=raw, market_probability=fair,
                edge=chance-(fair if fair is not None else raw), timestamp=quote.get("timestamp"),
                line_timestamp=quote.get("timestamp"), source=quote.get("source", prop.get("source")))
    return prop


def td_key(prop):
    return f"{prop.get('game_id')}|{prop.get('player_id')}|{STAT}"


def rule_breaks(prop):
    """Why the automatic fill would pass on this play ([] when it would take it)."""
    out = []
    if prop.get("suspect"):
        out.append("looks out or limited")
    if prop.get("ev") is None:
        return out + ["no usable price"]
    if float(prop["probability"]) < MIN_CHANCE:
        out.append(f"longshot (sim under {MIN_CHANCE:.0%})")
    if prop["gap"] > MAX_GAP:
        out.append(f"sim more than {MAX_GAP*100:.0f} points above the price")
    if prop["ev"] <= 0:
        out.append("no expected return at the price")
    return out


def priced(snapshots, now, prices=None):
    """Every published, unstarted starter anytime TD price, the best return per player, each with
    cost, gap, ev, suspect and `breaks` (the rules it fails; empty when the automatic fill could take it).

    prices: {game_id: best_prices(...)}. A game listed there is priced only from it (a player with no
    fresh price is left out); a game not listed keeps the prices its last publication carried.
    """
    from src.props_records import published_rows
    from src.official_props import suspect
    prices = prices or {}
    best = {}
    for row in snapshots:
        p = row["payload"]
        if not p.get("kickoff") or now >= pd.Timestamp(p["kickoff"]):
            continue
        snaps = {str(x.get("player_id")): float(x["projected_snap_share"]) for x in p.get("players", [])
                 if x.get("projected_snap_share") is not None}
        fresh = prices.get(p["game_id"])
        for prop in published_rows(p):
            if prop.get("stat") != STAT or prop.get("role") != "Starter":
                continue
            if fresh is not None:
                quote = fresh.get(str(prop.get("player_id")))
                if quote is None:
                    continue
                reprice(prop, quote)
            got = measure(prop)
            if got is None:
                continue
            prop.update(cost=round(got[0], 4), gap=round(got[1], 4), ev=round(got[2], 4), category=STAT,
                        suspect=bool(suspect(prop, snaps)))
            prop["breaks"] = rule_breaks(prop)
            held = best.get(str(prop.get("player_id")))
            if held is None or prop["ev"] > held["ev"]:
                best[str(prop.get("player_id"))] = prop
    return sorted(best.values(), key=lambda p: (-p["ev"], -float(p["probability"]), str(p.get("player_id"))))


def eligible(snapshots, now, prices=None):
    """The plays the automatic fill may take: every rule passed, the best return per player."""
    return [p for p in priced(snapshots, now, prices) if not p["breaks"]]


def official_rows(conn, season, week):
    """All official TD plays for the week, hand-picked and automatic, in publication order."""
    rows = conn.execute("SELECT payload FROM ledger_settings WHERE name LIKE %s ORDER BY payload->>'published_at'",
                        (f"official-tds:{season}:{week}:%",)).fetchall()
    return [dict(p, picked="hand" if r["payload"].get("manual") else "auto", picked_at=r["payload"].get("published_at"))
            for r in rows for p in r["payload"].get("rows", [])]


def open_slots(s, official):
    """A slate's slots left for the automatic fill, after hand picks in its games and the weekly ten."""
    hand_here = sum(1 for p in official if p.get("picked") == "hand" and p.get("game_id") in s["game_ids"])
    return max(0, min(s["slots"] - hand_here, WEEK_CAP - len(official)))


def frozen_rows(conn, payload):
    return [copy.deepcopy(p) for p in official_rows(conn, payload["season"], payload["week"])
            if p["game_id"] == payload["game_id"]]


def selection(snapshots, slots, now, official=(), prices=None):
    """The best `slots` plays, never a second one on a player or a team that already has one this week."""
    players = {str(p.get("player_id")) for p in official}
    teams = {p.get("team") for p in official}
    chosen = []
    for p in eligible(snapshots, now, prices):
        if len(chosen) >= max(0, slots):
            break
        if str(p.get("player_id")) in players or p.get("team") in teams:
            continue
        chosen.append(p); players.add(str(p.get("player_id"))); teams.add(p.get("team"))
    return chosen, max(0, slots) - len(chosen)


def slates(bundle, season, week):
    from src.prediction_log import kickoff_time
    games = bundle["schedules"]
    games = games.loc[(games.season == season) & (games.week == week)]
    records = [dict(r, kickoff=kickoff_time(pd.Series(r)).isoformat()) for r in games.to_dict("records")
               if kickoff_time(pd.Series(r)) is not None]
    now = datetime.now(timezone.utc)
    with store.connect() as conn:
        config = conn.execute("SELECT payload FROM ledger_settings WHERE name='official-prop-allocation'").fetchone()
        values = [dict(id=s["id"], label=s["label"], first_kickoff=s["first_kickoff"],
                       auto_publish_at=(pd.Timestamp(s["first_kickoff"])-LEAD).isoformat(),
                       slots=s["starter_slots"], game_ids=s["game_ids"])
                  for s in plan(records, config["payload"] if config else None)]
        official = official_rows(conn, season, week)
        for s in values:
            saved = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (key(season, week, s["id"]),)).fetchone()
            s.update(saved["payload"] if saved else dict(published_at=None, rows=[], shortfall=0))
            if not saved:
                snapshots = conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                                         "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC", (s["game_ids"],)).fetchall()
                s["open_slots"] = open_slots(s, official)   # "slots" stays the slate's allocation
                s["rows"], s["shortfall"] = selection(snapshots, s["open_slots"], now, official, saved_prices(s["game_ids"]))   # preview
    return dict(season=season, week=week, cap=WEEK_CAP, min_chance=MIN_CHANCE, max_gap=MAX_GAP, slates=values)


def saved_prices(game_ids):
    """{game_id: best_prices} for the games that have anytime TD quotes saved."""
    from src.simlab_leans import prop_quotes
    out = {}
    for gid in game_ids:
        best = best_prices(prop_quotes(gid))
        if best is not None:
            out[gid] = best
    return out


def pull_prices(bundle, season, week, slate):
    """Fresh anytime TD prices for the slate's games, once per slate (a failed game is retried once).

    Errors are logged and never block the publication: a game without a fresh pull keeps its
    newest saved prices.
    """
    from src import simlab, simlab_prop_market as prop_market
    if not prop_market.enabled():
        return {}
    s = next((s for s in slates(bundle, season, week)["slates"] if s["id"] == slate), None)
    if not s:
        return {}
    name = f"td-slate-pull:{season}:{week}:{slate}"
    with store.connect() as conn:
        saved = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (name,)).fetchone()
    state = dict(saved["payload"]) if saved else {}
    for gid in s["game_ids"]:
        game_state = dict(state.get(gid) or {})
        if game_state.get("done") or game_state.get("attempts", 0) >= PULL_ATTEMPTS:
            continue
        try:
            game = simlab.fixture(bundle, gid)
            players = []
            for team in (game.home_team, game.away_team):
                players.extend(simlab.roster(bundle, team).assign(team=team).to_dict("records"))
            game_state.update(done=True, result=prop_market.refresh(game, players, stage="td_slate", markets=[MARKET]))
        except Exception as exc:   # one game's failure must not stop the slate
            if "already running" in str(exc):
                state["_busy"] = True   # another price request holds the lock: not an attempt, try next pass
                continue
            game_state.update(attempts=game_state.get("attempts", 0)+1, error=str(exc))
            LOG.warning("Anytime TD prices for %s not pulled before the TD slate: %s", gid, exc)
        game_state["at"] = datetime.now(timezone.utc).isoformat()
        state[gid] = game_state
    busy = state.pop("_busy", False)
    with store.connect() as conn:
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) "
                     "DO UPDATE SET payload=EXCLUDED.payload", (name, Jsonb(store.safe_json(state))))
    return dict(state, busy=busy)


def publish(bundle, season, week, slate, automatic=False):
    s = next((s for s in slates(bundle, season, week)["slates"] if s["id"] == slate), None)
    if not s:
        raise ValueError("Unknown slate")
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739461)")
        now = conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
        name = key(season, week, slate)
        existing = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (name,)).fetchone()
        if existing:
            return existing["payload"]
        if now >= pd.Timestamp(s["first_kickoff"]):
            raise ValueError("This slate has started. TD plays cannot be published or backfilled.")
        if automatic and now < pd.Timestamp(s["auto_publish_at"]):
            raise ValueError("Automatic publication is not due")
        snapshots = conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                                 "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC", (s["game_ids"],)).fetchall()
        official = official_rows(conn, season, week)
        slots = open_slots(s, official)
        selected, shortfall = selection(snapshots, slots, now, official, saved_prices(s["game_ids"]))
        value = dict(id=s["id"], label=s["label"], first_kickoff=s["first_kickoff"], game_ids=s["game_ids"], slots=slots,
                     rows=selected, shortfall=shortfall, published_at=now.isoformat(), automatic=automatic,
                     rules=dict(min_chance=MIN_CHANCE, max_gap=MAX_GAP, lead_hours=LEAD.total_seconds()/3600))
        if conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"] >= pd.Timestamp(s["first_kickoff"]):
            raise ValueError("Kickoff passed during selection. Nothing was published.")
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)", (name, Jsonb(store.safe_json(value))))
        from src.official_public import enrich
        for row in snapshots:   # the selection and its public snapshots commit together
            p = enrich(row["payload"], conn); p["system_update"] = True
            conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)", (p["game_id"], Jsonb(p)))
        return store.safe_json(value)


def _week_snapshots(conn, bundle, season, week):
    games = bundle["schedules"]
    ids = list(games.loc[(games.season == season) & (games.week == week)].game_id)
    return ids, conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                             "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC", (ids,)).fetchall()


def _republish(conn, snapshots, games):
    """New public snapshots for the games whose official TD list changed (commits with the change)."""
    from src.official_public import enrich
    for row in snapshots:
        if row["payload"]["game_id"] in games:
            p = enrich(row["payload"], conn); p["system_update"] = True
            conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)", (p["game_id"], Jsonb(p)))


def picks(bundle, season, week):
    """Everything the admin needs to hand-pick TD plays: candidates, official rows, slots left."""
    now = datetime.now(timezone.utc)
    with store.connect() as conn:
        ids, snapshots = _week_snapshots(conn, bundle, season, week)
        official = official_rows(conn, season, week)
    taken = {str(p.get("player_id")) for p in official}
    started = lambda p: not p.get("kickoff") or now >= pd.Timestamp(p["kickoff"])
    rows = [dict(p, key=td_key(p), official=str(p.get("player_id")) in taken)
            for p in priced(snapshots, now, saved_prices(ids))]
    return store.safe_json(dict(season=season, week=week, cap=WEEK_CAP, remaining=max(0, WEEK_CAP - len(official)),
                                min_chance=MIN_CHANCE, max_gap=MAX_GAP, candidates=rows,
                                teams=sorted({p.get("team") for p in official if p.get("team")}),
                                official=[dict(p, key=td_key(p), started=started(p)) for p in official]))


def publish_picks(bundle, season, week, keys):
    """Freeze hand-picked TD plays as official at the price shown. Each must be before its own kickoff."""
    keys = list(dict.fromkeys(str(k) for k in keys))
    if not keys:
        raise ValueError("Select at least one TD play to publish.")
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739461)")
        now = conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
        ids, snapshots = _week_snapshots(conn, bundle, season, week)
        official = official_rows(conn, season, week)
        players = {str(p.get("player_id")) for p in official}
        available = {td_key(p): p for p in priced(snapshots, now, saved_prices(ids))}
        chosen = []
        for k in keys:
            if k not in available:
                raise ValueError("A selected TD play is no longer available (its game started or the price "
                                 "is gone). Reload the page and pick again.")
            p = available[k]
            if str(p.get("player_id")) in players:
                raise ValueError(f"{p.get('player_name')} already has an official TD play this week. Reload the page.")
            players.add(str(p.get("player_id"))); chosen.append(p)
        if len(official) + len(chosen) > WEEK_CAP:
            raise ValueError(f"TD plays are capped at {WEEK_CAP} a week: {len(official)} already official, "
                             f"{len(chosen)} selected.")
        games = sorted({p["game_id"] for p in chosen})
        value = dict(id="hand", label="Hand-picked", manual=True, rows=chosen, game_ids=games,
                     published_at=now.isoformat(), shortfall=0)
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",
                     (f"official-tds:{season}:{week}:hand:{now.isoformat()}", Jsonb(store.safe_json(value))))
        _republish(conn, snapshots, games)
        return store.safe_json(dict(published=len(chosen), published_at=now.isoformat()))


def withdraw(bundle, season, week, keys):
    """Take official TD plays back before their game kicks off. The slot is freed; after kickoff a play is final."""
    keys = {str(k) for k in keys}
    if not keys:
        raise ValueError("Select at least one TD play to remove.")
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739461)")
        now = conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
        rows = conn.execute("SELECT name,payload FROM ledger_settings WHERE name LIKE %s FOR UPDATE",
                            (f"official-tds:{season}:{week}:%",)).fetchall()
        found = [p for r in rows for p in r["payload"].get("rows", []) if td_key(p) in keys]
        if len({td_key(p) for p in found}) != len(keys):
            raise ValueError("One of the selected TD plays is no longer official. Reload the page.")
        started = [p for p in found if not p.get("kickoff") or now >= pd.Timestamp(p["kickoff"])]
        if started:
            names = ", ".join(sorted({str(p.get("player_name")) for p in started}))
            raise ValueError(f"These games have kicked off, so the TD plays are final: {names}. "
                             "A player who does not play is voided when it is graded.")
        for r in rows:
            payload = r["payload"]
            gone = [p for p in payload.get("rows", []) if td_key(p) in keys]
            if not gone:
                continue
            payload["rows"] = [p for p in payload.get("rows", []) if td_key(p) not in keys]
            payload.setdefault("withdrawn", []).extend(dict(p, withdrawn_at=now.isoformat()) for p in gone)   # audit trail
            conn.execute("UPDATE ledger_settings SET payload=%s WHERE name=%s", (Jsonb(store.safe_json(payload)), r["name"]))
        # Only the games that lose a play are read and republished, not the whole week.
        from src.official_props import _game_snapshots
        games = {p["game_id"] for p in found}
        _republish(conn, _game_snapshots(conn, games), games)
        return store.safe_json(dict(removed=len(found), removed_at=now.isoformat()))


def due(bundle):
    now = datetime.now(timezone.utc)
    for s in slates(bundle, bundle["season"], bundle["week"])["slates"]:
        if not s["published_at"] and pd.Timestamp(s["auto_publish_at"]) <= now < pd.Timestamp(s["first_kickoff"]):
            if pull_prices(bundle, bundle["season"], bundle["week"], s["id"]).get("busy"):
                continue   # a price pull is waiting on another request's lock; publish on the next pass
            publish(bundle, bundle["season"], bundle["week"], s["id"], automatic=True)
