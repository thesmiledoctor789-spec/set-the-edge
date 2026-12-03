"""Three disjoint record tiers. Official pick payloads are never mutated."""
from __future__ import annotations

import math
import pandas as pd

from src.pick_record import grade_picks, outcome
from src.prediction_log import kickoff_time


def number(value):
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError):
        return None


def grading_lines(game, observation, history):
    """Latest captured pre-kickoff consensus after the selected save, per market."""
    market = dict(observation["market"])
    saved = pd.Timestamp(observation["saved_at"])
    if saved.tzinfo is None:
        saved = saved.tz_localize("UTC")
    market["sim_timestamp"] = saved.isoformat()
    for field in ("spread", "total"):
        market[field+"_timestamp"] = market.get("quoted_at")
        market[field+"_fallback"] = observation["tier"] == "Unlocked"
    if observation["tier"] != "Unlocked":
        return market
    from src.simlab_market_data import timeline
    points = timeline(history, game) if not history.empty else []
    for field in ("spread", "total"):
        eligible = [p for p in points if pd.Timestamp(p["timestamp"]) >= saved and p[field] is not None]
        if eligible:
            point = eligible[-1]
            market[field] = point[field]
            market[field+"_timestamp"] = point["timestamp"]
            market[field+"_source"] = "Last pre-kickoff captured consensus"
            market[field+"_fallback"] = False
        else:
            market[field+"_source"] = (market.get(field+"_source", "Saved consensus") +
                                      " · No pull after last sim; sim-time fallback")
    return market


def grade_record(schedules, picks, observations, history, *, closing_lines=True):
    games = {g.game_id: g for g in schedules.itertuples(index=False)}
    rows, used = [], set()
    locked = grade_picks(picks, schedules, history) if picks else pd.DataFrame()
    for record in locked.to_dict("records"):
        record["tier"] = "Locked"
        record["line_spread"] = number(record.get("consensus_spread"))
        record["line_total"] = number(record.get("consensus_total"))
        record["spread_source"] = record["total_source"] = "Official locked consensus"
        record["as_of"] = record.get("locked_at")
        record["ats_edge"] = number(record.get("ats_edge"))
        record["ou_edge"] = number(record.get("ou_edge"))
        rows.append(record)
        used.add(record["game_id"])
    eligible = {}
    for observation in observations:
        game = games.get(observation["game_id"])
        if game is None or game.game_id in used:
            continue
        cutoff = kickoff_time(game)
        if cutoff is None:
            continue
        if observation["tier"] == "Unlocked":
            # Database insertion time, not a user-controlled results timestamp.
            if int(game.week) < 8 or pd.Timestamp(observation["saved_at"]) >= pd.Timestamp(cutoff):
                continue
        elif observation["tier"] == "Retro":
            if pd.Timestamp(observation["as_of"]) >= pd.Timestamp(cutoff):
                continue
        else:
            continue
        # Last eligible save is chosen BEFORE grading, even if its line is missing.
        old = eligible.get(game.game_id)
        if old is None or pd.Timestamp(observation["saved_at"]) > pd.Timestamp(old["saved_at"]):
            eligible[game.game_id] = observation
    for gid, observation in eligible.items():
        g = games[gid]
        summary = observation["results"]["summary"]
        market = grading_lines(g, observation, history) if closing_lines else observation["market"]
        spread, total = number(market.get("spread")), number(market.get("total"))
        model_spread, model_total = number(summary.get("projected_margin")), number(summary.get("projected_total"))
        ats_edge = None if None in (model_spread, spread) else model_spread-spread
        ou_edge = None if None in (model_total, total) else model_total-total
        home, away = number(g.home_score), number(g.away_score)
        completed = home is not None and away is not None
        def result(edge, actual, line):
            if edge is None or line is None:
                return ""
            if not completed:
                return ""
            return outcome(1 if edge > 0 else -1 if edge < 0 else 0, actual, line)
        row = dict(game_id=gid, season=int(g.season), week=int(g.week), tier=observation["tier"],
                   model_version=observation["model_version"], home_team=g.home_team, away_team=g.away_team,
                   projected_margin=model_spread, projected_total=model_total, line_spread=spread, line_total=total,
                   ats_edge=ats_edge, ou_edge=ou_edge, home_score=home, away_score=away,
                   ats_result=result(ats_edge, home-away if completed else 0, spread),
                   ou_result=result(ou_edge, home+away if completed else 0, total),
                   status="graded" if completed else "pending", as_of=str(observation["as_of"]),
                   spread_source=market.get("spread_source", "Missing"),
                   total_source=market.get("total_source", "Missing"),
                   sim_timestamp=str(observation["saved_at"]),
                   spread_timestamp=market.get("spread_timestamp", market.get("quoted_at")),
                   total_timestamp=market.get("total_timestamp", market.get("quoted_at")),
                   spread_fallback=market.get("spread_fallback", False),
                   total_fallback=market.get("total_fallback", False),
                   ats_pick_team=g.home_team if ats_edge is not None and ats_edge > 0 else
                                 g.away_team if ats_edge is not None and ats_edge < 0 else "",
                   ou_direction="Over" if ou_edge is not None and ou_edge > 0 else
                                "Under" if ou_edge is not None and ou_edge < 0 else "")
        if completed and (spread is None or total is None):
            row["status"] = "missing_line"
        team = row["ats_pick_team"]
        handicap = None if spread is None else (-spread if team == g.home_team else spread)
        row["ats_pick"] = ("No pick" if not team or handicap is None else
                           "PK" if handicap == 0 else f"{team} {handicap:+.1f}")
        row["ou_pick"] = (f"{row['ou_direction']} {total:.1f}" if row["ou_direction"] and total is not None
                          else "No pick")
        rows.append(row)
    return pd.DataFrame(rows)


def record_summary(graded, group_by=None):
    columns = ["Group", "Market", "W", "L", "P", "No Pick", "Pending", "Missing Line", "Record"]
    if graded.empty:
        return pd.DataFrame([{"Group": "Total", "Market": market, "W": 0, "L": 0, "P": 0,
                              "No Pick": 0, "Pending": 0, "Missing Line": 0, "Record": "0-0-0"}
                             for market in ("ATS", "O/U")], columns=columns)
    groups = [("Total", graded)] if group_by is None else list(graded.groupby(group_by, sort=True, dropna=False))
    rows = []
    for name, data in groups:
        for field, market in (("ats", "ATS"), ("ou", "O/U")):
            results = data[field+"_result"].fillna("")
            w, l, p = (int(results.eq(x).sum()) for x in ("W", "L", "P"))
            rows.append({"Group": str(name), "Market": market, "W": w, "L": l, "P": p,
                         "No Pick": int(results.eq("N").sum()),
                         "Pending": int(data.status.eq("pending").sum()),
                         "Missing Line": int((results.eq("") & ~data.status.eq("pending")).sum()),
                         "Record": f"{w}-{l}-{p}"})
    return pd.DataFrame(rows, columns=columns)


def edge_summary(graded):
    if graded.empty:
        return record_summary(graded)
    rows = []
    for field, market in (("ats", "ATS"), ("ou", "O/U")):
        frame = graded.copy()
        frame["Edge Size"] = pd.cut(pd.to_numeric(frame[field+"_edge"], errors="coerce").abs(),
            [0, .5, 1.5, 3, float("inf")], right=False, labels=["No edge", "Slight", "Lean", "Strong"])
        table = record_summary(frame, "Edge Size")
        rows.append(table.loc[table.Market.eq(market)])
    return pd.concat(rows, ignore_index=True)


def graded_text(record):
    if not record or record.get("status") == "pending":
        return ""
    home, away = record["home_team"], record["away_team"]
    side = record.get("ats_pick_team")
    spread = number(record.get("line_spread"))
    handicap = None if spread is None else (-spread if side == home else spread)
    ats = "No pick" if not side or handicap is None else (
        "PK" if handicap == 0 else f"{side} {handicap:+.1f}")
    total = number(record.get("line_total"))
    ou = (f"{record.get('ou_direction', 'No pick')} {total:.1f}" if total is not None else "Missing total")
    return f"Graded: {ats} · {record.get('ats_result') or '—'} | {ou} · {record.get('ou_result') or '—'}"


def save_derived(records):
    """Recomputable evidence only; never update a simulation or official pick."""
    from psycopg.types.json import Jsonb
    from src import simlab_store as store
    if records.empty:
        return
    with store.connect() as conn:
        for record in records.to_dict("records"):
            payload = store.safe_json(record)
            conn.execute("INSERT INTO ledger_graded_games(game_id,payload) VALUES(%s,%s) "
                         "ON CONFLICT(game_id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now() "
                         "WHERE ledger_graded_games.payload IS DISTINCT FROM EXCLUDED.payload",
                         (record["game_id"], Jsonb(payload)))
