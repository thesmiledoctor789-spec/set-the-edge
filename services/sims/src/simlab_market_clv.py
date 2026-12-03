"""Timestamped market evidence and signed CLV, separate from official records."""
from __future__ import annotations

from datetime import datetime, timezone
import pandas as pd
from psycopg.types.json import Jsonb

from src import simlab_store as store
from src import simlab_market_data as data
from src.prediction_log import kickoff_time

COLUMNS = ["tier", "season", "week", "game_id", "market", "side", "entry", "closing",
           "clv", "crossed", "entry_at", "closing_at"]


def _line(points, at):
    result = dict(spread=None, total=None, quote_at=None)
    for point in points:
        if pd.Timestamp(point["timestamp"]) > pd.Timestamp(at):
            break
        for market in ("spread", "total"):
            if point[market] is not None:
                result[market] = point[market]
                result[market+"_quote_at"] = point["timestamp"]
                result["quote_at"] = point["timestamp"]
    return result


def _side(projected, line, positive, negative):
    projected, line = data.number(projected), data.number(line)
    if projected is None or line is None or projected == line:
        return ""
    return positive if projected > line else negative


def sync(bundle, game_ids=None):
    """Append milestone evidence without touching simulations, models or picks."""
    from src.simlab_market import quote_rows
    season = int(bundle["season"])
    games = bundle["schedules"].loc[bundle["schedules"].season.eq(season)]
    if game_ids is not None:
        games = games.loc[games.game_id.isin(game_ids)]
    history = data.history(bundle, quote_rows(list(games.game_id)))
    observations = store.observations(season)
    picks = {r["game_id"]: r for r in store.picks()}
    now = datetime.now(timezone.utc)
    selected = []
    with store.connect() as conn:
        for game in games.itertuples(index=False):
            ko = kickoff_time(game)
            if ko is None:
                continue
            points = data.timeline(history, game)
            candidates = []
            if points:
                first = points[0]
                candidates.append(("open", first["timestamp"], first["timestamp"], dict(
                    at=first["timestamp"], quote_at=first["timestamp"],
                    spread=first["spread"], total=first["total"])))
            eligible = []
            for obs in observations:
                if obs["game_id"] != game.game_id:
                    continue
                at = obs["as_of"] if obs["tier"] == "Retro" else obs["saved_at"]
                if pd.Timestamp(at) < pd.Timestamp(ko):
                    eligible.append((obs, at))
            if eligible:
                obs, at = min(eligible, key=lambda x: (pd.Timestamp(x[1]), x[0]["id"]))
                line = _line(points, at)
                # Original recorded consensus is legitimate evidence when no
                # captured per-book history exists, never a manual comparison.
                original = obs.get("market") or {}
                for market in ("spread", "total"):
                    if line[market] is None and "manual" not in str(original.get(market+"_source", "")).lower():
                        line[market] = data.number(original.get(market))
                summary = obs["results"]["summary"]
                payload = dict(line, at=pd.Timestamp(at).isoformat(),
                               spread_side=_side(summary.get("projected_margin"), line["spread"], game.home_team, game.away_team),
                               total_side=_side(summary.get("projected_total"), line["total"], "Over", "Under"),
                               provenance=obs["tier"])
                candidates.append(("first_sim", str(obs["id"]), at, payload))
            pick = picks.get(game.game_id)
            if pick and pd.Timestamp(pick["locked_at"]) < pd.Timestamp(ko):
                at = pick["locked_at"]
                candidates.append(("lock", str(at), at, dict(
                    at=str(at), quote_at=pick.get("odds_pull_timestamp"),
                    spread=data.number(pick.get("consensus_spread")), total=data.number(pick.get("consensus_total")),
                    spread_side=pick.get("ats_pick_team", ""), total_side=pick.get("ou_direction", ""))))
            if now >= ko and points:
                line = _line(points, ko)
                candidates.append(("close", str(line["quote_at"]), line["quote_at"],
                                   dict(line, at=line["quote_at"])))
            for kind, anchor, at, payload in candidates:
                conn.execute("INSERT INTO ledger_market_milestones(game_id,kind,anchor,at,payload) "
                             "VALUES(%s,%s,%s,%s,%s) ON CONFLICT(game_id,kind,anchor) DO NOTHING",
                             (game.game_id, kind, anchor, at, Jsonb(store.safe_json(payload))))
                row = conn.execute("SELECT * FROM ledger_market_milestones WHERE game_id=%s AND kind=%s AND anchor=%s",
                                   (game.game_id, kind, anchor)).fetchone()
                selected.append(row)
    return selected


def signed_clv(market, side, home_team, entry, closing):
    if entry is None or closing is None or not side:
        return None
    direction = (1 if side == home_team else -1) if market == "Spread" else (1 if side == "Over" else -1)
    return direction*(closing-entry)


def crossings(entry, closing):
    if entry is None or closing is None:
        return ""
    return ", ".join(str(n) for n in (3, 7) if any(
        min(entry, closing) < sign*n < max(entry, closing) for sign in (-1, 1)))


def records(bundle, milestones):
    lookup = {g.game_id: g for g in bundle["schedules"].itertuples(index=False)}
    grouped = {}
    for row in milestones:
        grouped.setdefault(row["game_id"], {})[row["kind"]] = row["payload"]
    rows = []
    for gid, values in grouped.items():
        game = lookup[gid]
        close = values.get("close", {})
        for kind, tier in (("first_sim", "Model"), ("lock", "Locked")):
            if kind not in values:
                continue
            entry = values[kind]
            for market, field in (("Spread", "spread"), ("Total", "total")):
                start, end = entry.get(field), close.get(field)
                side = entry.get(field+"_side", "")
                clv = signed_clv(market, side, game.home_team, start, end)
                # Entry/closing spread numbers shown in the selected team's
                # handicap convention; internal consensus stays home-positive.
                factor = (-1 if side == game.home_team else 1) if market == "Spread" else 1
                rows.append(dict(tier=tier, season=int(game.season), week=int(game.week), game_id=gid,
                                 market=market, side=side, entry=None if start is None else factor*start,
                                 closing=None if end is None else factor*end, clv=clv,
                                 crossed=crossings(start, end) if market == "Spread" else "",
                                 entry_at=entry["at"], closing_at=close.get(field+"_quote_at", close.get("at"))))
    return pd.DataFrame(rows, columns=COLUMNS)
