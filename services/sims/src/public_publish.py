"""Authenticated publication boundary. Copies allowlisted display values, never inference."""
from __future__ import annotations

from datetime import datetime, timezone
import copy
import math
import re
import pandas as pd
from psycopg.types.json import Jsonb

from src import simlab_store as store

# Explicitly allowed leaves: no raw provider response or arbitrary results/inputs.
SUMMARY = {
    "game_id", "season", "week", "home_team", "away_team", "matchup", "draws",
    "projected_margin", "projected_total", "win_probability_home",
    "home_cover_probability", "over_probability", "consensus_spread", "consensus_total",
    "home_projected_score", "away_projected_score", "home_qb_name", "away_qb_name",
}
STATS = ("points", "passing_yards", "rushing_yards", "pass_attempts", "completions",
         "rush_attempts", "sacks", "interceptions", "offensive_plays",
         "passing_tds", "rushing_tds", "field_goals")
SUMMARY |= {f"{side}_{stat}_{q}" for side in ("home", "away")
            for stat in STATS for q in ("mean", "median", "p10", "p90")}
PLAYER = {"player_id", "player_name", "team", "position", "stat", "mean", "median", "p10", "p90"}
PLAYER |= {f"{s}_{q}" for s in ("passing_yards", "rushing_yards", "receiving_yards", "receptions",
                              "pass_yards", "rush_yards", "pass_attempts", "rush_attempts")
           for q in ("mean", "median", "p10", "p90")}
# Touchdowns, interceptions, catches and targets, so other Set the Edge tools can turn a projection into fantasy points.
PLAYER |= {f"{s}_mean" for s in ("passing_tds", "pass_tds", "rushing_tds", "rush_tds", "receiving_tds", "rec_tds",
                                 "interceptions", "ints", "completions", "targets")}
PLAYER |= {"projected_snap_share","depth_rank","depth_chart_starter"}
PLAYER_LINE = {"game_id","season","week","player_id","player_name","team","position","opponent","stat","line",
    "median","probability","price","book","edge","over_probability","under_probability","over_price","over_book",
    "under_price","under_book","over_edge","under_edge","books","check"}
PROP = LEAF_PROP = {"game_id","season","week","home_team","away_team","team","opponent","kickoff",
    "player_id","player_name","position","role","stat","category","side","line","book","price",
    "probability","probability_edge","ev","strength","status","result","units","risk","tier",
    "sim_timestamp","line_timestamp","timestamp","qualified"}
GRADE = {
    "game_id", "season", "week", "tier", "home_team", "away_team", "projected_margin", "projected_total",
    "line_spread", "line_total", "ats_edge", "ou_edge", "home_score", "away_score",
    "ats_result", "ou_result", "status", "as_of", "sim_timestamp",
    "spread_source", "total_source", "spread_timestamp", "total_timestamp",
    "spread_fallback", "total_fallback", "ats_pick_team", "ou_direction", "ats_pick", "ou_pick",
    "locked_at", "consensus_spread", "consensus_total", "ats_handicap",
    "ats_clv", "ou_clv", "spread_clv", "total_clv", "clv_source", "closing_spread", "closing_total",
}
LEAN = {"market", "pick", "probability", "probability_edge", "edge", "strength", "book", "price",
        "timestamp", "sim_timestamp", "line_timestamp", "side", "line", "player_id", "stat",
        "result", "subject", "sim_time_fallback"}
LEAN |= {"category","label","implied_probability"}
LEAN |= {"source_updated_at", "quote_age_minutes", "consensus_line", "book_valid_until"}
PICK = {"game_id", "locked_at", "ats_pick_team", "ats_handicap", "ats_pick", "ou_pick", "ou_direction",
        "consensus_spread", "consensus_total", "projected_margin", "projected_total", "ats_price", "ou_price", "winner_pick"}


def publish_pick_only(pick, conn):
    """All DB lock writers publish their exact immutable pick in the same commit.

    Workspace CLI locks need not have a team/player simulation. Do not invent
    scores, probabilities or a simulation timestamp for those records.
    """
    with conn.transaction():
        summary = {key: pick[key] for key in ("home_qb_name", "away_qb_name") if key in pick}
        summary.update(projected_margin=float(pick["model_margin"]), projected_total=float(pick["model_total"]))
        payload = dict(game_id=pick["game_id"], season=int(pick["season"]), week=int(pick["week"]),
            home_team=pick["home_team"], away_team=pick["away_team"], kickoff=pick["kickoff_utc"],
            simulated_at="", published_at=pick["locked_at"], locked_at=pick["locked_at"], tier="Locked",
            summary=summary, team_stats=[], players=[], leans=[], lean_grades=[], distributions={},
            first_line={}, published_line=dict(timestamp=pick.get("odds_pull_timestamp"),
                 spread=float(pick["consensus_spread"]), total=float(pick["consensus_total"])),
            line_history=[], locked_pick=leaves(pick, PICK), grade={},
            conditions={"qbs": {pick[s+"_team"]: pick.get(s+"_qb_name") for s in ("home", "away")},
                        "injuries": [], "weather": {}},
            provenance={"simulation_time_note": "Detailed simulation timestamp not retained for this lock; lock time is exact.",
                        "publication_policy": "Automatically published immutable official lock; detail publication may follow."})
        insert(payload, conn)


def leaves(mapping, allowed):
    """Only scalar fields survive, even if malicious nested data uses an allowed key."""
    return {k: v for k, v in mapping.items() if k in allowed
            and (v is None or isinstance(v, (str, int, float, bool)))
            and not (isinstance(v, float) and not math.isfinite(v))}


def histogram(value):
    if not isinstance(value, dict):
        return {}
    x, n = value.get("values", []), value.get("counts", [])
    if len(x) != len(n) or len(x) > 5000:
        return {}
    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in x+n):
        return {}
    return {"values": x, "counts": n}


def ranked_props(game, result, quotes, *, locked=False):
    """A sim's props against saved prices, as a publication lists them.

    Shared by a full publication and the midweek props-only update (src/prop_topup.py).
    """
    from src.props_report import rank
    reviewed = rank(game, result, quotes)
    # A play that looks like an availability mismatch (edge over 30 points, or a
    # player projected for under a quarter of the snaps) is a stale book line,
    # not an edge. It is never published.
    from src.official_props import suspect
    snaps = {str(p.get("player_id")): float(p["projected_snap_share"]) for p in result.get("players", [])
             if p.get("projected_snap_share") is not None}
    reviewed = [p for p in reviewed if not suspect(p, snaps)]
    for prop in reviewed:
        prop.update(tier="Locked" if locked else "Unlocked",status="locked" if locked else "open")
    return reviewed


def snapshot(game, observation, *, record=None, pick=None, line_history=(), leans=(),
             lean_grades=(), first_line=None, published_at=None):
    """Pure, testable allowlist serializer for one reviewed immutable version."""
    result = observation["results"]
    summary = leaves(result["summary"], SUMMARY)
    now = published_at or datetime.now(timezone.utc).isoformat()
    saved = str(observation["saved_at"] or "")
    inputs = observation.get("inputs") or result.get("inputs") or {}
    from src.prediction_log import kickoff_time
    ko = kickoff_time(game)
    # Caller supplies only pre-kickoff captured consensus, not raw quote objects.
    history = [leaves(p, {"timestamp", "spread", "total", "home_moneyline", "away_moneyline"}) for p in line_history]
    market = dict(observation.get("market") or result.get("market") or {})
    line = history[-1] if history else {
        "timestamp": market.get("quoted_at"), "spread": market.get("spread"), "total": market.get("total")}
    for side in ("home", "away"):
        price = market.get("consensus_"+side+"_moneyline")
        if price is not None and not history:
            line[side+"_moneyline"] = price
    grade = leaves(record or {}, GRADE)
    # Only reviewed observation may be graded on the public page. A later private
    # last-pre-kickoff sim must not silently enter the published record.
    if grade and grade.get("tier") != "Locked" and str(grade.get("sim_timestamp")) != saved:
        grade = {}
    # Freeze the reviewed selection at publication, never at display/grade time.
    published_pick = {}
    if not pick and not record and line.get("spread") is not None:
        m, market_margin = summary.get("projected_margin"), float(line["spread"])
        if m is not None:
            team = game.home_team if m >= market_margin else game.away_team
            handicap = -market_margin if team == game.home_team else market_margin
            published_pick.update(ats_pick_team=team, ats_handicap=handicap,
                         ats_pick=f"{team} {handicap:+g}", ats_edge=m-market_margin)
        if line.get("total") is not None and summary.get("projected_total") is not None:
            direction = "Over" if summary["projected_total"] >= line["total"] else "Under"
            published_pick.update(ou_direction=direction, ou_pick=f"{direction} {line['total']:g}")
    if grade:
        for field in ("home_score", "away_score"):
            grade[field] = store.safe_json(game.get(field))
        if grade.get("tier") == "Locked":
            # grade_picks retains canonical locked row field names.
            grade["closing_spread"] = record.get("final_spread")
            grade["closing_total"] = record.get("final_total")
        # CLV is display evidence for this published pick, never a new pick side.
        if ko and pd.Timestamp.now(tz="UTC") >= pd.Timestamp(ko):
            from src.simlab_market_clv import signed_clv
            for market, entry_field, close_field, side_field, target in (
                ("Spread", "line_spread", "closing_spread", "ats_pick_team", "ats_clv"),
                ("Total", "line_total", "closing_total", "ou_direction", "ou_clv")):
                key = "spread" if market == "Spread" else "total"
                retained = [p for p in history if p.get(key) is not None]
                if retained:
                    grade[close_field] = retained[-1][key]
                    grade[target] = signed_clv(market, grade.get(side_field), game.home_team,
                                               grade.get(entry_field), retained[-1][key])
    distribution = result.get("lean_distributions") or {}
    conditions = {
        "qbs": {str(k): str(v) for k, v in (inputs.get("qbs") or {}).items()
                if k in (game.home_team, game.away_team) and isinstance(v, str)},
        "unit_indices": {r["team"]+":"+r["unit"]: r["missing_index"] for r in result.get("availability", {}).get("units", [])},
        "weather": leaves(inputs.get("weather") or {}, {"roof", "temperature", "wind", "precipitation"}),
        # Scenario-level injury choices used in this sim, not raw injury-provider records.
        "injuries": [leaves(p, {"team", "player_name", "status", "tier", "position"})
                     for p in inputs.get("players", []) if p.get("status") == "out"],
        "injury_note": "Retained scenario absences and skill-player statuses; full historical injury reports may be unavailable.",
    }
    names = {(p.get("team"), p.get("player_name")) for p in conditions["injuries"]}
    for player in result.get("players", []):
        if player.get("is_out") and (player.get("team"), player.get("player_name")) not in names:
            conditions["injuries"].append({
                **leaves(player, {"team", "player_name", "position"}), "status": "out"})
    team_stats = [
        {"team": game[side+"_team"], "stat": stat,
         **{q: summary.get(f"{side}_{stat}_{q}") for q in ("mean", "median", "p10", "p90")}}
        for side in ("away", "home") for stat in STATS
        if any(f"{side}_{stat}_{q}" in summary for q in ("mean", "median", "p10", "p90"))
    ]
    reviewed_props = ranked_props(game, result, observation.get("prop_quotes",[]), locked=bool(pick))
    # Every priced line per player, for the player pages. Never blocks a publication.
    try:
        from src.player_lines import build as build_lines
        player_lines = [leaves(r, PLAYER_LINE) for r in build_lines(game, result, observation.get("prop_quotes",[]))]
    except Exception:
        import logging
        logging.getLogger(__name__).exception("Player lines unavailable for %s", game.game_id)
        player_lines = []
    return store.safe_json(dict(
        game_id=str(game.game_id), season=int(game.season), week=int(game.week),
        home_team=game.home_team, away_team=game.away_team,
        kickoff=ko.isoformat() if ko else None, simulated_at=saved, published_at=now,
        locked_at=(pick or {}).get("locked_at"),
        tier="Locked" if pick else observation["tier"],
        summary=summary, team_stats=team_stats,
        players=[leaves(p, PLAYER) for p in result.get("players", [])],
        leans=[leaves(p, LEAN) for p in leans],
        props=[leaves(p,PROP) for p in reviewed_props],
        player_lines=player_lines,
        lean_grades=[leaves(p, LEAN) for p in lean_grades],
        distributions={
            "spread": histogram(distribution.get("spread")),
            "total": histogram(distribution.get("total")),
            "scores": [leaves(p, {"team", "score", "probability"})
                       for p in result.get("distribution", [])][:5000]},
        first_line=leaves(first_line or {}, {"timestamp", "spread", "total", "source"}),
        published_line=line, line_history=history, locked_pick=leaves(pick or {}, PICK),
        published_pick=published_pick,
        grade=grade, conditions=conditions,
        provenance={"model_version": str(result.get("model_version", "")),
                    "publication_policy": "Reviewed snapshot; no live private updates",
                    "first_line_note": "Earliest captured line when the first saved model saw this game; not a true opener"},
    ))


def insert(payload, conn=None, *, publication=False):
    if conn is None:
        with store.connect() as conn:
            return insert(payload, conn, publication=publication)
    conn.execute("SELECT pg_advisory_xact_lock(739201)")
    if payload.get("system_update"):
        latest=conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id DESC LIMIT 1",(payload["game_id"],)).fetchone()
        if latest:
            current=copy.deepcopy(latest["payload"])
            if payload.get("replay") and payload.get("simulated_at")==current.get("simulated_at"):
                current["replay"]=payload["replay"]
            payload=dict(current,system_update=True)
    # Resolve by server publication time, never a later private/public revision.
    from src.props_records import public_entry
    payload = dict(payload,prop_record=public_entry(payload,conn))
    if payload.get("kickoff") and pd.Timestamp.now(tz="UTC")>=pd.Timestamp(payload["kickoff"]):
        payload["props"]=copy.deepcopy(payload["prop_record"])
    from src.official_public import enrich
    now=conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
    pre=bool(payload.get("kickoff") and now<pd.Timestamp(payload["kickoff"]))
    if publication and not pre:
        raise ValueError("Kickoff has passed. Republishing a pick is not allowed.")
    if not pre and not payload.get("system_update"):
        return False  # Late outbox retries cannot replace the frozen forecast.
    if pre and not payload.get("system_update"):
        # The lock's minimal display copy has no win probability or full inputs.
        # Its durable outbox supplies the exact full simulation; never let the
        # minimal copy erase an early-week publication or invent a winner.
        if not publication and payload.get("summary",{}).get("win_probability_home") is None:
            return False
        from src.publication_runtime import prepare
        payload = prepare(payload, conn, now, strict=publication)
        if payload is None:
            return False
    if pre and not payload.get("system_update"):
        # Material-change evidence stays private. Public cards receive only the
        # plain-word trigger, never internal availability indices or fit scales.
        units=payload.get("conditions",{}).pop("unit_indices",{})
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) DO NOTHING",
            ("publication-evidence:"+payload["game_id"]+":"+payload["published_at"],Jsonb(dict(unit_indices=units))))
    payload.pop("margin_sigma",None)
    payload=enrich(payload,conn,candidate=pre and not payload.get("system_update"))
    if not pre:
        payload["system_update"]=True
    if publication or (pre and not payload.get("system_update")):
        written=conn.execute("INSERT INTO ledger_public_versions(game_id,payload) SELECT %s,%s "
            "WHERE clock_timestamp()<%s RETURNING id",(payload["game_id"],Jsonb(payload),pd.Timestamp(payload.get("freeze_at") or payload["kickoff"]).to_pydatetime())).fetchone()
        if not written: raise ValueError("The pick freeze deadline passed. Nothing was published.")
    else:
        conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES (%s,%s)",
                     (payload["game_id"], Jsonb(payload)))
    return True


def publish(bundle, game_ids):
    """Explicit authenticated UI calls only. No pulls, inference, or data refresh."""
    ids = list(dict.fromkeys(game_ids))
    if not ids:
        raise ValueError("Select at least one saved game.")
    from src.simlab_scores import display_schedule
    from src.simlab_market_data import history, timeline
    from src.simlab_market import quote_rows
    from src.simlab_record import grade_record
    from src import simlab_leans
    games = display_schedule(bundle)
    games = games.loc[games.game_id.isin(ids)]
    if len(games) != len(ids):
        raise ValueError("A selected game is not in the published model schedule.")
    observations = []
    for season in games.season.unique():
        observations.extend(store.observations(int(season)))
    picks = {p["game_id"]: p for p in store.picks() if p["game_id"] in ids}
    quotes = simlab_leans.evidence(bundle, ids)
    wide = history(bundle, quote_rows(ids))
    records = grade_record(games, list(picks.values()), observations, wide)
    grades = {} if records.empty else records.set_index("game_id").to_dict("index")
    output = []
    for _, game in games.iterrows():
        available = [o for o in observations if o["game_id"] == game.game_id]
        if not available:
            raise ValueError(f"No saved simulation for {game.game_id}; run and review it first.")
        # Use exact lock evidence if it exists, never relabel a later scenario as Locked.
        pick = picks.get(game.game_id)
        if pick:
            with store.connect() as conn:
                prior = conn.execute(
                    "SELECT payload FROM ledger_public_versions WHERE game_id=%s "
                    "AND payload->>'tier'='Locked' ORDER BY id DESC LIMIT 1", (game.game_id,)).fetchone()
            if prior:
                payload = copy.deepcopy(prior["payload"])
                payload["published_at"] = datetime.now(timezone.utc).isoformat()
                payload["grade"] = leaves(grades.get(game.game_id, {}), GRADE)
                # Reuse the pure serializer to add current reviewed finals/CLV;
                # never substitute any new private simulation for the locked one.
                minimal = dict(results={"summary":payload["summary"]},
                               inputs={}, saved_at=payload["simulated_at"], tier="Locked")
                derived = snapshot(game, minimal, record=grades.get(game.game_id),
                                   pick=pick, line_history=timeline(wide, game))
                payload["grade"] = derived["grade"]
                payload["line_history"] = derived["line_history"]
                output.append(payload)
                continue
            raise ValueError("This older lock has no exact public simulation snapshot. "
                             "Do not publish a later private sim as that lock.")
        selected = reviewed_observation(available, grades.get(game.game_id))
        points = timeline(wide, game)
        first_saved = min(pd.Timestamp(o["saved_at"]) for o in available)
        seen = [p for p in points if pd.Timestamp(p["timestamp"]) <= first_saved]
        first = seen[-1] if seen else {}
        if not first:
            earliest = min(available, key=lambda o: pd.Timestamp(o["saved_at"]))
            initial = earliest.get("market", {})
            if (initial.get("quoted_at") and
                    pd.Timestamp(initial["quoted_at"]) <= first_saved and
                    "manual" not in str(initial).lower()):
                first = {"timestamp": initial["quoted_at"], "spread": initial.get("spread"),
                         "total": initial.get("total")}
        first = dict(first, source="Captured consensus at first saved simulation") if first else {}
        props = simlab_leans.prop_quotes(game.game_id)
        selected = dict(selected,prop_quotes=props)
        lean_rows = simlab_leans.current(game, selected["results"],
                       [q for q in quotes if q["game_id"] == game.game_id], props)
        with store.connect() as conn:
            finals = {r["player_id"]: r["payload"] for r in conn.execute(
                "SELECT player_id,payload FROM ledger_prop_finals WHERE season=%s AND week=%s",
                (int(game.season), int(game.week)))}
        from src.prediction_log import kickoff_time
        ko = kickoff_time(game)
        lean_grades = (simlab_leans.grade(game, selected,
                       [q for q in quotes if q["game_id"] == game.game_id], props, finals)
                       if ko and pd.Timestamp(selected["saved_at"]) < pd.Timestamp(ko) else [])
        output.append(snapshot(game, selected, record=grades.get(game.game_id),
                               first_line=first, line_history=points, leans=lean_rows,
                               lean_grades=lean_grades))
    # Whole-week publication is atomic; do not partially publish a failed review.
    with store.connect() as conn:
        for payload in output:
            insert(payload, conn, publication=True)
    return len(output)


def reviewed_observation(available, record=None):
    """Completed record uses its exact eligible save, not an after-game scenario."""
    stamp = (record or {}).get("sim_timestamp")
    if stamp:
        eligible = [o for o in available
                    if pd.Timestamp(o["saved_at"]) == pd.Timestamp(stamp)]
        if eligible:
            return eligible[-1]
    return max(available, key=lambda o: pd.Timestamp(o["saved_at"]))


def publish_lock(bundle, game_id, inputs, result, pick):
    """Called AFTER official lock commits. Failure never changes the lock."""
    from src.simlab import fixture
    from src.simlab_market import quote_rows
    from src.simlab_market_data import history, timeline
    from src.simlab_leans import current, evidence, prop_quotes
    game = fixture(bundle, game_id)
    observations = [o for o in store.observations(int(game.season)) if o["game_id"] == game_id]
    points = timeline(history(bundle, quote_rows([game_id])), game)
    first_saved = min((pd.Timestamp(o["saved_at"]) for o in observations),
                      default=pd.Timestamp(pick["locked_at"]))
    seen = [p for p in points if pd.Timestamp(p["timestamp"]) <= first_saved]
    # The lock's result is retained independently, even if never saved as a scenario.
    observation = dict(results=result, inputs=inputs, tier="Locked",
                       saved_at=result.get("simmed_at", pick["locked_at"]), market=result.get("market", {}),
                       prop_quotes=prop_quotes(game_id))
    payload = snapshot(game, observation, pick=pick, first_line=seen[-1] if seen else {},
                       line_history=points,
                       leans=current(game, result, evidence(bundle, [game_id]), prop_quotes(game_id)))
    # Publish/lock lines must be the actual immutable lock consensus, not an
    # unrelated market pull arriving between commit and this display copy.
    payload["published_line"] = dict(timestamp=pick["locked_at"],
        spread=float(pick["consensus_spread"]), total=float(pick["consensus_total"]))
    return insert(payload)


def page_views():
    """Private admin drain of bounded in-memory counters; no public analytics API."""
    import socket
    import json
    from pathlib import Path
    path = Path("/tmp/sunday-ledger-telemetry/views.sock")
    if path.exists():
        try:
            with socket.socket(socket.AF_UNIX) as sock:
                sock.settimeout(2)
                sock.connect(str(path))
                sock.sendall(b"drain\n")
                content = b""
                while chunk := sock.recv(65536):
                    content += chunk
                    if len(content) > 100000:
                        raise ValueError("Invalid telemetry response")
            counts = json.loads(content)
            with store.connect() as conn:
                for row in counts:
                    if re.fullmatch(r"/(?:|last-week|props|players|record|about|player/[A-Za-z0-9_-]{1,40}|game/[A-Za-z0-9_-]{1,80})", row["path"]):
                        conn.execute("INSERT INTO ledger_public_views(day,path,views) VALUES(%s,%s,%s) "
                                     "ON CONFLICT(day,path) DO UPDATE SET views=ledger_public_views.views+EXCLUDED.views",
                                     (row["day"], row["path"], min(int(row["views"]), 100000000)))
        except (OSError, ValueError):
            pass  # Stored counts remain visible if the separate process is offline.
    with store.connect() as conn:
        return conn.execute("SELECT day,path,views FROM ledger_public_views ORDER BY day DESC,path LIMIT 500").fetchall()
