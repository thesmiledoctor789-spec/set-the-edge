"""Derived, independently tracked leans. No fitting, RNG, or pick mutations."""
from __future__ import annotations

from datetime import datetime, timezone
import numpy as np
import pandas as pd
from psycopg.types.json import Jsonb

from src import simlab_store as store
from src.simlab_record import number

STATS = ("passing_yards", "rushing_yards", "receiving_yards", "receptions")
EXTRA_STATS = ("passing_attempts","completions","interceptions","passing_tds","rushing_attempts",
               "rush_rec_yards","pass_rush_yards")
TD_COLUMNS = ("rushing_tds", "receiving_tds", "special_teams_tds", "def_tds", "fumble_recovery_tds")
PROP_MARKETS = (*STATS,*EXTRA_STATS, "anytime_td","first_td","last_td","two_plus_td")


def empirical(values):
    values, counts = np.unique(np.asarray(values), return_counts=True)
    return {"values": values.tolist(), "counts": counts.tolist()}


def probability(distribution, line, direction):
    if not distribution or not distribution.get("counts"):
        return None
    values, counts = np.array(distribution["values"]), np.array(distribution["counts"])
    mask = values > line if direction == "Over" else values < line
    return float(counts[mask].sum()/counts.sum())


def strength(edge):
    if edge is None or abs(edge) < .5:
        return "No lean"
    return "Strong" if abs(edge) >= 3 else "Lean" if abs(edge) >= 1.5 else "Slight"


def implied(price):
    price = number(price)
    if price is None or abs(price) < 100:
        raise ValueError("American prices must be at least +100 or at most -100.")
    return 100/(price+100) if price > 0 else -price/(100-price)


def prop_quotes(game_id):
    """Saved prop prices for a game, from the allowed books only (src/books.py).

    Quotes pulled from other books before the rule stay in the table but are never
    read, so cards and props drop them without a new pull or sim. A price typed in
    by hand is kept whatever book it names.
    """
    from src.books import allowed
    with store.connect() as conn:
        return [dict(r["payload"], timestamp=r["captured_at"].isoformat(), source=r["source"], id=r["id"])
                for r in conn.execute("SELECT * FROM ledger_prop_quotes WHERE game_id=%s "
                                      "ORDER BY captured_at,id", (game_id,))
                if (r["source"] == "manual" or allowed(r["payload"].get("book")))
                and r["payload"].get("stat") != "first_td"]


def save_prop(game, players, payload, *, conn=None, source="manual"):
    from src.prediction_log import kickoff_time
    if kickoff_time(game) is None or pd.Timestamp.now(tz="UTC") >= pd.Timestamp(kickoff_time(game)):
        raise ValueError("Prop evidence can only be added before kickoff.")
    matches = [p for p in players if str(p["player_id"]) == str(payload.get("player_id"))
               and p["team"] in (game.home_team, game.away_team)]
    if len(matches) != 1:
        raise ValueError("Select a rostered player in this game.")
    line = number(payload.get("line"))
    if payload.get("stat") not in PROP_MARKETS or line is None or line < 0:
        raise ValueError("Choose a supported stat and a finite nonnegative line.")
    implied(payload.get("over_price"))
    from src.td_scorers import CATEGORIES
    if payload["stat"] not in CATEGORIES or payload.get("under_price") is not None:
        implied(payload.get("under_price"))
    if payload["stat"] in CATEGORIES and line != (1.5 if payload["stat"]=="two_plus_td" else .5):
        raise ValueError("TD scorer lines must be 0.5, or 1.5 for 2+ TDs.")
    if not str(payload.get("book", "")).strip() or len(str(payload["book"])) > 100:
        raise ValueError("Enter the sportsbook name (100 characters or fewer).")
    clean = {**payload, "player_name": matches[0]["player_name"], "team": matches[0]["team"],
             "player_id": matches[0]["player_id"], "line": line}
    if conn is None:
        with store.connect() as connection:
            return save_prop(game, players, clean, conn=connection, source=source)
    conn.execute("INSERT INTO ledger_prop_quotes(game_id,source,payload) VALUES(%s,%s,%s)",
                 (game.game_id, source, Jsonb(store.safe_json(clean))))


def build(game, result, quotes, props=(), *, timestamp=None):
    """Best available number for the model's consensus-selected side."""
    summary = result.get("summary", {})
    distributions = result.get("lean_distributions", {})
    sim_at = result.get("saved_at", result.get("simmed_at"))
    stamp = timestamp or sim_at
    output = []
    for market, field in (("Spread", "projected_margin"), ("Total", "projected_total")):
        model = number(summary.get(field))
        rows = [q for q in quotes if q["market"] == ("spreads" if market == "Spread" else "totals")]
        key = "home" if market == "Spread" else "over"
        consensus_rows = [q for q in rows if q["side"] == key]
        consensus = number(np.median([q["number"] for q in consensus_rows])) if consensus_rows else None
        if model is None or consensus is None:
            continue
        if market == "Spread":
            consensus = -consensus
            side = "home" if model > consensus else "away"
        else:
            side = "over" if model > consensus else "under"
        from src.market_quality import qualifying, max_age_minutes
        side_consensus = (-consensus if side == "home" else consensus) if market == "Spread" else consensus
        candidates = qualifying([q for q in rows if q["side"] == side],
                                side_consensus, stamp or pd.Timestamp.now(tz="UTC"))
        best = (max(candidates, key=lambda q: (q["number"], number(q["price"]) or -100000))
                if market == "Spread" or side == "under" else
                min(candidates, key=lambda q: (q["number"], -(number(q["price"]) or -100000)))) if candidates else dict(
                    number=side_consensus, price=None, book=None, source="Consensus (no qualifying book)",
                    pulled_at=stamp)
        line = float(best["number"])
        if market == "Spread":
            team = game.home_team if side == "home" else game.away_team
            edge = (model if side == "home" else -model)+line
            pick = "PK" if line == 0 else f"{team} {line:+.1f}"
            prob = probability(distributions.get("spread"), -line if side == "home" else line,
                               "Over" if side == "home" else "Under")
        else:
            edge = model-line if side == "over" else line-model
            pick = f"{side.title()} {line:.1f}"
            prob = probability(distributions.get("total"), line, side.title())
        output.append(dict(market=market, pick=pick, probability=prob, edge=edge, strength=strength(edge),
                           book=best["book"], price=best["price"], timestamp=stamp or best.get("pulled_at"),
                           sim_timestamp=sim_at, line_timestamp=str(best.get("pulled_at")),
                           source=best.get("source", "Captured book quote"),
                           quote_age_minutes=best.get("quote_age_minutes"),
                           source_updated_at=best.get("source_updated_at"),
                           book_valid_until=(pd.Timestamp(best["source_updated_at"])+pd.Timedelta(minutes=max_age_minutes())).isoformat()
                               if best.get("source_updated_at") is not None and best.get("book") else None,
                           consensus_line=side_consensus, side=side, line=line))
    # Last quote for each player/stat/book; all comparisons use paired de-vig.
    latest = {}
    for prop in sorted(props, key=lambda p: str(p["timestamp"])):
        latest[(str(prop["player_id"]), prop["stat"], prop["book"])] = prop
    ranked = []
    for prop in latest.values():
        distribution = distributions.get("players", {}).get(str(prop["player_id"]), {}).get(prop["stat"])
        if not distribution:
            continue  # Never reconstruct a CDF from means/quantiles.
        over, under = implied(prop["over_price"]), implied(prop["under_price"])
        for direction, market_prob, price in (("Over", over/(over+under), prop["over_price"]),
                                               ("Under", under/(over+under), prop["under_price"])):
            prob = probability(distribution, prop["line"], direction)
            # Market probabilities exclude pushes; compare on the same basis.
            push = 1-probability(distribution, prop["line"], "Over")-probability(distribution, prop["line"], "Under")
            conditional = prob/(1-push) if push < 1 else 0
            edge = conditional-market_prob
            if edge+1e-12 < .05:
                continue
            ranked.append(dict(market="Props", pick=f"{prop['player_name']} {direction} {prop['line']:.1f} "
                               +prop["stat"].replace("_", " "), probability=prob, probability_edge=edge,
                               edge=None, strength="Strong" if edge >= .15 else "Lean" if edge >= .10 else "Slight",
                               book=prop["book"], price=price,
                               timestamp=stamp or prop["timestamp"], sim_timestamp=sim_at,
                               line_timestamp=prop["timestamp"], player_id=str(prop["player_id"]),
                               stat=prop["stat"], side=direction.lower(), line=prop["line"]))
    unique = {}
    for row in sorted(ranked, key=lambda r: r["probability_edge"], reverse=True):
        unique.setdefault((row["player_id"], row["stat"]), row)
    from src.td_scorers import rank, top
    return output+list(unique.values())[:5]+top(rank(result, props))


def latest_quotes(rows, cutoff=None):
    eligible = [r for r in rows if cutoff is None or pd.Timestamp(r["pulled_at"]) < pd.Timestamp(cutoff)]
    if not eligible:
        return []
    at = max(pd.Timestamp(r["pulled_at"]) for r in eligible)
    return [r for r in eligible if pd.Timestamp(r["pulled_at"]) == at]


def evidence(bundle, game_ids):
    """Include genuinely saved legacy book lines, not reconstructed prices."""
    from src.simlab_market import quote_rows
    rows = []
    old = bundle.get("odds", pd.DataFrame())
    if not old.empty:
        for row in old.loc[old.game_id.isin(game_ids)].to_dict("records"):
            at = pd.to_datetime(row.get("pull_timestamp"), utc=True, errors="coerce")
            if pd.isna(at):
                continue
            for market, side, key in (("spreads", "home", "home_spread"), ("spreads", "away", "away_spread"),
                                       ("totals", "over", "total"), ("totals", "under", "total")):
                line = number(row.get(key))
                price = number(row.get(side+"_price"))
                if line is not None:
                    rows.append(dict(game_id=row["game_id"], pulled_at=at.isoformat(), book=row.get("book_title") or row["book"],
                                     market=market, side=side, number=line, price=price,
                                     source_updated_at=row.get("spread_updated" if market == "spreads" else "total_updated")))
    return rows+quote_rows(list(game_ids))


def current(game, result, rows=None, props=None):
    if not result.get("summary") or not result.get("simmed_at"):
        return []
    if rows is None:
        from src.simlab_market import quote_rows
        rows = quote_rows([game.game_id])
    if props is None:
        props = prop_quotes(game.game_id)
    times = [q["pulled_at"] for q in rows]+[p["timestamp"] for p in props]+[
        result.get("saved_at", result.get("simmed_at"))]
    at = max((pd.Timestamp(t) for t in times if t), default=None)
    # Current cards cannot call an hours-old source "current" just because the
    # simulation was saved then. Historical grading passes its own cutoff.
    at = max(at, pd.Timestamp.now(tz="UTC")) if at is not None else pd.Timestamp.now(tz="UTC")
    at = at.isoformat() if at is not None else None
    return build(game, result, latest_quotes(rows), props, timestamp=at)


def grade(game, observation, quotes, props, finals=None):
    from src.prediction_log import kickoff_time
    cutoff = kickoff_time(game)
    if cutoff is None or pd.Timestamp(observation["saved_at"]) >= pd.Timestamp(cutoff):
        return []
    saved = pd.Timestamp(observation["saved_at"])
    before = latest_quotes(quotes, cutoff)
    fallback = not before or pd.Timestamp(before[0]["pulled_at"]) < saved
    if fallback:
        # Same fallback as full Unlocked grades; never substitute a stale
        # earlier book line for the explicitly stored simulation-time line.
        market = observation["market"]
        before = []
        for kind, sides, value in (("spreads", ("home", "away"), number(market.get("spread"))),
                                    ("totals", ("over", "under"), number(market.get("total")))):
            if value is not None:
                for side in sides:
                    before.append(dict(market=kind, side=side, number=-value if side == "home" else value,
                                       book="Sim-time consensus (best unavailable)", price=None,
                                       pulled_at=market.get("quoted_at") or str(saved)))
    prop_rows = [p for p in props if pd.Timestamp(p["timestamp"]) < pd.Timestamp(cutoff)]
    result = dict(observation["results"], saved_at=str(saved))
    leans = build(game, result, before, prop_rows,
                  timestamp=max([str(saved)]+[str(q["pulled_at"]) for q in before]+[p["timestamp"] for p in prop_rows]))
    home, away = number(game.home_score), number(game.away_score)
    for lean in leans:
        lean["game_id"], lean["season"], lean["week"] = game.game_id, int(game.season), int(game.week)
        lean["sim_time_fallback"] = fallback
        actual = None
        if lean["market"] == "TD scorers":
            from src.td_settlement import grade
            lean.update(grade(game, lean))
            lean["subject"] = lean["category"]+":"+lean["player_id"]
            continue
        if lean["market"] == "Props":
            actual = number((finals or {}).get(lean["player_id"], {}).get(lean["stat"]))
        elif home is not None and away is not None:
            actual = home-away if lean["market"] == "Spread" else home+away
            if lean["market"] == "Spread" and lean["side"] == "away":
                actual = -actual
        lean["result"] = ""
        if actual is not None:
            diff = actual+lean["line"] if lean["market"] == "Spread" else (
                actual-lean["line"] if lean["side"] == "over" else lean["line"]-actual)
            lean["result"] = "W" if diff > 0 else "L" if diff < 0 else "P"
        lean["subject"] = (lean.get("player_id", "")+":"+lean.get("stat", "") if lean["market"] == "Props" else "")
    return leans


def record(games, observations, quotes, props, finals=None):
    from src.prediction_log import kickoff_time
    rows = []
    for game in games.itertuples(index=False):
        cutoff = kickoff_time(game)
        eligible = [o for o in observations if o["game_id"] == game.game_id and o["tier"] == "Unlocked"
                    and cutoff is not None and pd.Timestamp(o["saved_at"]) < pd.Timestamp(cutoff)]
        if not eligible:
            continue
        selected = max(eligible, key=lambda o: pd.Timestamp(o["saved_at"]))
        rows.extend(grade(game, selected, [q for q in quotes if q["game_id"] == game.game_id],
                          [p for p in props if p["game_id"] == game.game_id],
                          (finals or {}).get((int(game.season), int(game.week)), {})))
    return rows


def save_grades(rows, game_ids):
    with store.connect() as conn:
        # Recomputable rows: removing superseded top-five props is intentional.
        conn.execute("DELETE FROM ledger_lean_grades WHERE game_id=ANY(%s)", (list(game_ids),))
        for row in rows:
            conn.execute("INSERT INTO ledger_lean_grades(game_id,market,subject,payload) VALUES(%s,%s,%s,%s) "
                         "ON CONFLICT(game_id,market,subject) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now()",
                         (row["game_id"], row["market"], row["subject"], Jsonb(store.safe_json(row))))


FINALS_URLS = (
    # nflverse moved weekly player stats here in 2025; the old address no longer gets new seasons.
    "https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_{season}.csv",
    "https://github.com/nflverse/nflverse-data/releases/download/player_stats/player_stats_{season}.csv",
)


def download_finals(season):
    import io
    import requests
    error = None
    for url in FINALS_URLS:
        try:
            response = requests.get(url.format(season=int(season)), timeout=35)
            response.raise_for_status()
            return pd.read_csv(io.BytesIO(response.content), low_memory=False)
        except Exception as exc:
            error = exc
    raise error


def refresh_finals(season, weeks=None):
    """nflverse final player stats; missing players stay pending, never zero-filled."""
    data = download_finals(season)
    if not {"player_id", "week", *STATS} <= set(data):
        raise ValueError("nflverse player stats schema is incomplete.")
    if weeks:
        data = data.loc[data.week.isin([int(w) for w in weeks])]
    with store.connect() as conn:
        for row in data.to_dict("records"):
            if row.get("season_type", "REG") != "REG":
                continue
            payload = {key: number(row.get(key)) for key in STATS}
            # The team tells grading that this club's stats are in, so a listed
            # player with no stat line can be voided as did-not-play.
            team = row.get("team") if isinstance(row.get("team"), str) else row.get("recent_team")
            payload["team"] = team if isinstance(team, str) else None
            for key in EXTRA_STATS[:5]:
                source = {"completions":"completions","interceptions":"passing_interceptions",
                          "passing_attempts":"attempts","rushing_attempts":"carries"}.get(key,key)
                payload[key] = number(row.get(source))
            for target,left,right in (("rush_rec_yards","rushing_yards","receiving_yards"),
                                      ("pass_rush_yards","passing_yards","rushing_yards")):
                payload[target] = (payload[left]+payload[right]
                                   if payload.get(left) is not None and payload.get(right) is not None else None)
            # Touchdowns he scored himself, for grading TD plays before the play-by-play file is rebuilt.
            if "rushing_tds" in row and "receiving_tds" in row:
                payload["touchdowns"] = sum(number(row.get(key)) or 0 for key in TD_COLUMNS)
            conn.execute("INSERT INTO ledger_prop_finals(season,week,player_id,payload) VALUES(%s,%s,%s,%s) "
                         "ON CONFLICT(season,week,player_id) DO UPDATE SET payload=EXCLUDED.payload,refreshed_at=now()",
                         (int(season), int(row["week"]), str(row["player_id"]), Jsonb(payload)))
    return len(data)
