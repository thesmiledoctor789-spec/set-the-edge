"""Read-only Python view adapters shared by admin services; no import-time work."""

import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd

from src import config
from src.odds import load_snapshots, utc_now
from src.odds_history import closing_lines, summarize_odds
from src.pick_context import prior_week_errors, provisional_assumptions
from src.picks import load_review_holds, read_picks
from src.qb_features import load_overrides
from src.phase9_diagnostic import diagnostic
from src.prediction_log import kickoff_time

PANEL_DIR = config.PROJECT_ROOT / "generated-artifacts/control-panel"


def read_frame(path):
    path = Path(path)
    if not path.exists():
        return pd.DataFrame()
    return pd.read_parquet(path) if path.suffix == ".parquet" else pd.read_csv(path)


def fingerprint():
    from src.model_version import model_version
    digest = hashlib.sha256(model_version().encode())
    from src import simlab_store as store
    if store.enabled():
        for kind in ("qb", "player"):
            digest.update(store.overrides(kind).to_csv(index=False).encode())
    for path in (config.QB_OVERRIDES_PATH, config.PLAYER_OVERRIDES_PATH, config.QB_REVIEW_HOLDS_PATH):
        digest.update(path.read_bytes() if path.exists() else b"")
    # Detect newly published sources as well as edits, without loading their data.
    for path in sorted(config.RAW_DIR.glob("*.parquet")):
        stat = path.stat()
        digest.update(f"{path.name}:{stat.st_size}:{stat.st_mtime_ns}".encode())
    return digest.hexdigest()


def seasons():
    return sorted(int(p.stem.split("_")[-1]) for p in config.RAW_DIR.glob("schedules_*.parquet"))


def schedule(season):
    frame = read_frame(config.RAW_DIR / f"schedules_{int(season)}.parquet")
    if frame.empty:
        raise ValueError("No cached schedule. Refresh inputs explicitly using the existing pipeline.")
    return frame.loc[frame.game_type.eq("REG")].copy()


def slate(season, week):
    frame = schedule(season)
    return frame.loc[frame.week.eq(week)].sort_values(["gameday", "gametime", "game_id"]).copy()


def saved_game(season, week, game_id):
    folder = PANEL_DIR / str(season) / str(week) / game_id
    meta = folder / "metadata.json"
    if not meta.exists():
        return {}, []
    info = json.loads(meta.read_text())
    stale = info.get("fingerprint") != fingerprint()
    warning = [f"{game_id}: saved projections predate current overrides/config; re-run game."] if stale else []
    storage = folder / info["storage"] if info.get("storage") else folder
    result = {key: read_frame(storage / f"{key}.parquet")
              for key in ("summary", "draws", "players", "availability", "adjustments")}
    result["metadata"] = info
    result["stale"] = stale
    return result, warning


def week_board(season, week):
    games = slate(season, week)
    board = games.copy()
    warnings = []
    board = board.merge(summarize_odds(load_snapshots(), games, as_of=utc_now()), on="game_id", how="left")
    picks = read_picks()
    locked = {p["game_id"]: p for p in picks}
    holds = load_review_holds(season, week, load_overrides())
    board["lock_status"] = board.game_id.map(lambda g: "locked" if g in locked else "pending")
    board["qb_review_holds"] = board.apply(
        lambda r: ", ".join(sorted(holds & {r.home_team, r.away_team})), axis=1)
    try:
        assumptions = provisional_assumptions(games, schedule(season), season, week)
        for side in ("home", "away"):
            names = assumptions.set_index(["game_id", "team"]).qb_name
            board[side + "_qb_name"] = [names.get((r.game_id, getattr(r, side + "_team")), "")
                                       for r in board.itertuples()]
        warnings += prior_week_errors(schedule(season), season, week)
    except (ValueError, OSError, KeyError) as exc:
        assumptions = pd.DataFrame()
        warnings.append(f"QB/source readiness unavailable: {exc}")
    meta_path = config.PROCESSED_DIR / "simulation_run.json"
    metadata = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    from src.model_version import model_version
    valid = (metadata.get("season") == season and metadata.get("week") == week
             and metadata.get("status") == "complete" and metadata.get("model_version") == model_version())
    weekly = read_frame(config.PROCESSED_DIR / f"simulation_week_{week}_summary.csv") if valid else pd.DataFrame()
    for idx, row in board.iterrows():
        saved, messages = saved_game(season, week, row.game_id)
        warnings += messages
        summary = saved.get("summary", pd.DataFrame())
        if summary.empty and not weekly.empty:
            summary = weekly.loc[weekly.game_id.eq(row.game_id)]
        if not summary.empty:
            # Current quotes stay separate from probabilities at the simulation's quote.
            for key, value in summary.iloc[0].items():
                if key in ("consensus_spread", "consensus_total"):
                    board.loc[idx, "simulation_" + key] = value
                elif key not in board.columns or key.startswith(("projected_", "win_", "home_cover", "over_prob")):
                    board.loc[idx, key] = value
            board.loc[idx, "projection_status"] = "stale inputs" if saved.get("stale") else "saved"
            if saved.get("metadata"):
                board.loc[idx, "projection_timestamp"] = saved["metadata"].get("run_timestamp", "")
        elif row.game_id in locked:
            for key in ("projected_margin", "projected_total", "home_qb_name", "away_qb_name"):
                source = {"projected_margin": "model_margin", "projected_total": "model_total"}.get(key, key)
                board.loc[idx, key] = locked[row.game_id].get(source, np.nan)
            board.loc[idx, "projection_status"] = "official locked"
        else:
            board.loc[idx, "projection_status"] = "not computed"
    for column in ("projected_margin", "projected_total", "win_probability_home", "home_cover_probability",
                   "over_probability", "simulation_consensus_spread", "simulation_consensus_total"):
        if column not in board:
            board[column] = np.nan
    board["model_home_handicap"] = -pd.to_numeric(board.projected_margin, errors="coerce")
    warnings.append("Opening = earliest saved pre-kickoff quote, not a guaranteed market opener. "
                    "Spread/consensus use home-positive margin; best book numbers are raw handicaps. "
                    "Sim cover probabilities use the saved simulation line, not later quotes. "
                    "Quotes are cached; timestamps show their age.")
    return dict(board=board, assumptions=assumptions, warnings=warnings,
                qb_review_holds=int(board.qb_review_holds.ne("").sum()))


def tendencies(season, week, teams):
    ratings = read_frame(config.PROCESSED_DIR / "ratings_cache.parquet")
    cols = ["team", "off_overall", "off_pass", "off_rush", "def_overall", "def_pass",
            "def_rush", "plays_per_game", "neutral_pass_rate"]
    if ratings.empty:
        result = pd.DataFrame({"team": teams})
    else:
        past = ratings.loc[ratings.season.eq(season) & ratings.as_of_week.le(week) & ratings.team.isin(teams)]
        latest = past.sort_values("as_of_week").drop_duplicates("team", keep="last")
        result = pd.DataFrame({"team": teams}).merge(
            latest.reindex(columns=cols + ["as_of_week"]).rename(columns={"as_of_week": "ratings_as_of_week"}),
            on="team", how="left")
    result["requested_week"] = week
    result["blitz_rate"] = np.nan
    result["pressure_rate"] = np.nan
    result["ftn_dropbacks"] = 0
    result["pressure_definition"] = "unavailable"
    chart_path = config.RAW_DIR / f"ftn_charting_{season}.parquet"
    pbp_path = config.RAW_DIR / f"pbp_{season}.parquet"
    if not chart_path.exists() or not pbp_path.exists():
        return result
    import pyarrow.parquet as pq
    available = pq.read_schema(chart_path).names
    fcols = [c for c in ("nflverse_game_id", "nflverse_play_id", "week", "n_blitzers",
                        "is_pressure", "is_qb_pressure") if c in available]
    chart = pd.read_parquet(chart_path, columns=fcols)
    chart = chart.loc[chart.week.lt(week)]
    pcols = ["game_id", "play_id", "posteam", "defteam", "qb_dropback", "qb_hit", "sack"]
    pbp = pd.read_parquet(pbp_path, columns=pcols)
    joined = chart.merge(pbp, left_on=["nflverse_game_id", "nflverse_play_id"],
                         right_on=["game_id", "play_id"], validate="one_to_one")
    joined = joined.loc[joined.qb_dropback.eq(1)]
    pressure = next((c for c in ("is_pressure", "is_qb_pressure") if c in joined), None)
    joined["_pressure"] = joined[pressure] if pressure else (joined.qb_hit.eq(1) | joined.sack.eq(1))
    for i, row in result.iterrows():
        for side, field in (("defense", "defteam"), ("offense", "posteam")):
            subset = joined.loc[joined[field].replace(config.TEAM_ALIASES).eq(row.team)]
            if subset.empty:
                continue
            valid = subset.n_blitzers.dropna()
            result.loc[i, side + "_blitz_rate"] = valid.gt(0).mean() if len(valid) else np.nan
            result.loc[i, side + "_pressure_rate"] = subset["_pressure"].mean()
            if side == "defense":
                result.loc[i, ["blitz_rate", "pressure_rate", "ftn_dropbacks"]] = [
                    result.loc[i, side + "_blitz_rate"], result.loc[i, side + "_pressure_rate"], len(subset)]
        result.loc[i, "pressure_definition"] = pressure or "PBP hit-or-sack proxy on FTN-covered dropbacks"
    return result


def game_detail(season, week, game_id):
    games = slate(season, week)
    row = games.loc[games.game_id.eq(game_id)]
    if row.empty:
        raise ValueError("Game not in selected slate.")
    game = row.iloc[0]
    saved, warnings = saved_game(season, week, game_id)
    result = {key: saved.get(key, pd.DataFrame())
              for key in ("summary", "draws", "players", "availability", "adjustments")}
    if not saved:
        metadata_path = config.PROCESSED_DIR / "simulation_run.json"
        meta = json.loads(metadata_path.read_text()) if metadata_path.exists() else {}
        from src.model_version import model_version
        if (meta.get("season"), meta.get("week"), meta.get("status"), meta.get("model_version")) == (
                season, week, "complete", model_version()):
            for key, filename in (("summary", f"simulation_week_{week}_summary.csv"),
                                  ("draws", f"simulations_week_{week}.parquet")):
                data = read_frame(config.PROCESSED_DIR / filename)
                result[key] = data.loc[data.game_id.eq(game_id)] if not data.empty else data
            player_meta_path = config.PROCESSED_DIR / "player_run.json"
            pm = json.loads(player_meta_path.read_text()) if player_meta_path.exists() else {}
            if pm.get("season") == season and pm.get("week") == week and pm.get("status") == "complete":
                players = read_frame(config.PROCESSED_DIR / f"player_projections_week_{week}.csv")
                result["players"] = players.loc[players.game_id.eq(game_id)] if not players.empty else players
    if result["summary"].empty:
        warnings.append("No matching saved simulation. Re-run game explicitly when prior-week inputs are complete.")
    result["tendencies"] = tendencies(season, week, [game.away_team, game.home_team])
    warnings.append("Tendencies are descriptive only. FTN uses earlier weeks in this season; "
                    "missing charting/rating data is not zero. Plays/game is the pace measure. "
                    "Ratings_as_of_week identifies the last available snapshot, which may be "
                    "earlier than the selected week; it is not a new forecast. Pressure is "
                    "explicitly labeled as a proxy when FTN lacks a pressure field.")
    result["warnings"] = warnings
    return result


def official_record(season):
    from src.pick_record import grade_picks, record_table, edge_table, version_record_table
    picks = [p for p in read_picks() if int(p["season"]) == season]
    if not picks:
        return {k: pd.DataFrame() for k in ("summary", "edges", "versions", "picks")}
    schedules = schedule(season)
    history = load_snapshots()
    graded = grade_picks(picks, schedules, history)
    lookup = {r.game_id: r for r in schedules.itertuples(index=False)}
    for idx, row in graded.iterrows():
        game = lookup.get(row.game_id)
        if game is None:
            continue
        close = closing_lines(history, game)
        # CLV is unavailable before kickoff: today's latest quote is not a final close.
        kickoff = kickoff_time(game)
        completed_window = kickoff is not None and pd.Timestamp(utc_now()) >= pd.Timestamp(kickoff)
        ats_side = 1 if row.ats_pick_team == game.home_team else -1 if row.ats_pick_team else 0
        ou_side = {"Over": 1, "Under": -1, "": 0}.get(row.ou_direction, 0)
        graded.loc[idx, "spread_clv"] = ats_side * (close["spread"] - float(row.consensus_spread)) if ats_side and completed_window else np.nan
        graded.loc[idx, "total_clv"] = ou_side * (close["total"] - float(row.consensus_total)) if ou_side and completed_window else np.nan
        for market in ("spread", "total"):
            graded.loc[idx, f"snapshot_close_{market}"] = close[market] if completed_window else np.nan
            graded.loc[idx, f"snapshot_close_{market}_timestamp"] = close[market + "_timestamp"] if completed_window else ""
    return dict(summary=record_table(graded), edges=edge_table(graded),
                versions=version_record_table(graded), picks=graded)


# Mutation adapters live separately so merely opening the app cannot run a job.
from src.panel_actions import read_overrides, roster, save_override, lock_review, execute_lock, run_game
