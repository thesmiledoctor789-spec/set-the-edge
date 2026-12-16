"""Phase 11a-1: free-source inventory and descriptive tables, isolated from models."""
import argparse
from datetime import datetime, timezone
import json
import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from src import config
from src.coverage_audit import observed
from src.engine_intake import AUDIT, before_week, cached, intake, join_charting
from src import engine_tables as tables
from src import engine_coverage as coverage

# Every requested raw engine input has an explicit source/denominator.
FIELDS = {
    "ngs_passing": ["avg_time_to_throw", "avg_intended_air_yards", "completion_percentage", "attempts"],
    "ngs_receiving": ["avg_separation", "avg_cushion", "targets", "avg_yac"],
    "ngs_rushing": ["efficiency", "percent_attempts_gte_eight_defenders", "rush_attempts", "rush_yards_over_expected"],
    "pfr_pass": ["times_pressured", "times_hurried", "times_blitzed", "passing_drops", "passing_bad_throws"],
    "pfr_rec": ["receiving_drop"],
    "pfr_def": ["def_times_blitzed", "def_times_hurried", "def_times_hitqb"],
    "ftn_charting": ["is_play_action", "is_motion", "is_shift", "is_screen_pass", "is_rpo",
        "n_blitzers", "n_pass_rushers", "n_defense_box", "is_qb_out_of_pocket", "is_throw_away",
        "read_thrown", "is_catchable_ball", "is_contested_ball", "is_drop"],
    "participation": ["defense_man_zone_type", "defense_coverage_type", "offense_personnel",
        "defense_personnel", "route", "time_to_throw", "was_pressure", "offense_players", "defense_players"],
    "pbp": ["run_location", "run_gap", "pass_location", "air_yards", "yards_after_catch",
        "down", "ydstogo", "yardline_100", "play_type", "kick_distance", "timeout", "timeout_team",
        "posteam_timeouts_remaining", "defteam_timeouts_remaining", "game_seconds_remaining",
        "time_of_day", "play_clock", "drive_time_of_possession", "no_huddle", "xpass", "pass_oe", "epa"],
}


def inventory(p, season, week, computed):
    rows = []
    for source, fields in FIELDS.items():
        available = {field: [] for field in fields}
        # Inspect real observations, not just the existence of a column/file.
        for year in range(2016 if source in ("participation", "pbp") else 2022 if source == "ftn_charting" else 2018,
                          config.CURRENT_SEASON + 1):
            path = config.RAW_DIR / f"{source}_{year}.parquet"
            if not path.exists():
                continue
            columns = [f for f in fields if f in pq.ParquetFile(path).schema_arrow.names]
            data = pd.read_parquet(path, columns=columns)
            for field in columns:
                if observed(data[field]).any():
                    available[field].append(year)
        current = before_week(cached(source, season), season, week) if source not in ("pbp", "ftn_charting", "participation") else None
        for field in fields:
            if source in ("pbp", "ftn_charting", "participation"):
                key = field if source == "pbp" else ("ftn__" if source == "ftn_charting" else "part__") + field
                eligible = tables.scrimmage(p)
                if field in ("defense_man_zone_type", "defense_coverage_type", "was_pressure", "time_to_throw",
                             "n_blitzers", "n_pass_rushers", "is_play_action",
                             "is_screen_pass", "is_qb_out_of_pocket", "is_throw_away", "read_thrown"):
                    eligible &= tables.num(p, "qb_dropback").eq(1)
                if field in ("is_catchable_ball", "is_contested_ball", "is_drop", "route"):
                    eligible &= p.receiver_player_id.notna() & tables.num(p, "pass_attempt").eq(1)
                if field in ("run_location", "run_gap", "n_defense_box"):
                    eligible &= tables.num(p, "rush_attempt").eq(1)
                if field == "kick_distance":
                    eligible = p.play_type.isin(["field_goal", "extra_point", "punt", "kickoff"])
                values = p.loc[eligible, key] if key in p else pd.Series(dtype=float)
                denominator = int(eligible.sum())
                scope = "eligible PBP plays before requested week; joined on game + play"
            else:
                values = current[field] if field in current else pd.Series(dtype=float)
                denominator = len(current)
                scope = "available source player-week rows, excluding week 0; not league-wide player coverage"
            count = int(observed(values).sum())
            note = "" if count else "Unavailable or unobserved; never imputed as zero"
            if source == "participation":
                note = coverage.LABEL + "; no direct 2026 play-level participation release; private aggregates reported separately"
            if field == "route":
                note += "; target route only, not a complete player-route participation denominator"
            if field == "is_shift":
                note = "Separate shift flag absent; motion is not relabelled as shift"
            rows.append(dict(field=field, source=source, source_column=field,
                seasons_covered=",".join(map(str, available[field])), audit_season=season,
                as_of_week=week, filled_rows=count, eligible_rows=denominator,
                fill_rate=count/denominator if denominator else np.nan, denominator=scope, gap=note))
    for family, frame in computed.items():
        for field in frame.select_dtypes(include="number").columns:
            count = int(frame[field].notna().sum())
            rows.append(dict(field=field, source="computed_" + family, source_column=field,
                seasons_covered=str(season), audit_season=season, as_of_week=week,
                filled_rows=count, eligible_rows=len(frame), fill_rate=count/len(frame) if len(frame) else np.nan,
                denominator=family + " table rows, not plays",
                gap=("No 2026 per-play pressure labels to partition passing yards" if field in ("ypa_under_pressure", "ypa_clean")
                     else "Separate shift flag absent; do not substitute motion" if field == "shift_rate"
                     else "Unavailable" if not count else "See methodology for definition and source denominator")))
    return pd.DataFrame(rows)


def latest_complete_week(schedule):
    """Last regular-season week in which every game has a final score.

    The week in progress does not count. The old test used the newest week with
    any play-by-play, so the current week's coverage profiles went empty as soon
    as its Thursday game was played, and every kit after that failed.
    """
    if schedule.empty:
        return 0
    games = schedule.loc[schedule.game_type.eq("REG")] if "game_type" in schedule else schedule
    done = (games.home_score.notna() & games.away_score.notna()).groupby(games.week).all()
    return int(done[done].index.max()) if done.any() else 0


def run(season=None, week=None):
    season = config.CURRENT_SEASON if season is None else season
    p = cached("pbp", season)
    if p.empty:
        raise ValueError("PBP cache missing; run existing free-data intake first.")
    week = int(p.loc[p.season_type.eq("REG"), "week"].max()) + 1 if week is None else int(week)
    if not 1 <= week <= 23:
        raise ValueError("As-of week must be 1..23; only weeks strictly before it are included.")
    p = before_week(p, season, week)
    if p.empty:
        raise ValueError("No completed-week PBP rows before this cutoff; no tables written.")
    p = tables.play_clock_intervals(p)
    ftn = before_week(cached("ftn_charting", season), season, week)
    p = join_charting(p, ftn, "ftn")
    part = cached("participation", season)
    if not part.empty:
        # Participation has no week: play-key merge restricts it to cutoff PBP.
        p = join_charting(p, part, "part")
    schedule = before_week(cached("schedules", season), season, week)
    history = []
    for year in range(max(2016, season-4), season):
        h = coverage.narrow_pbp(year, ["game_id", "play_id", "play_type", "no_play", "down",
            "ydstogo", "yardline_100", "qtr", "wp", "season_type"])
        if not h.empty:
            history.append(h.loc[h.season_type.eq("REG")])
    benchmark = tables.fourth_benchmark(pd.concat(history, ignore_index=True) if history else pd.DataFrame())
    offense, defense = tables.team_tables(p, schedule, benchmark)
    qbs, pressures = tables.qb_table(p, season, week)
    if not pressures.empty:
        agg = pressures.groupby("defteam")[["pressures", "blitzes", "denominator"]].sum(min_count=1)
        defense["pressure_rate"] = defense.team.map(agg.pressures / agg.denominator)
        defense["blitz_rate"] = defense.team.map(agg.blitzes / agg.denominator)
        defense["pfr_pressure_dropbacks"] = defense.team.map(agg.denominator)
    teams = set(schedule.home_team) | set(schedule.away_team)
    priors, splits = coverage.build(teams) if season >= 2026 else (pd.DataFrame(), pd.DataFrame())
    from src.engine_coverage_current import profiles
    # A newly uploaded season-to-date table is not a historical as-of source: it
    # applies to the week in progress and later, never to a finished week.
    current_profiles, coverage_changes = (
        profiles(coverage.coverage_plays(2025), p, teams)
        if season == 2026 and week > latest_complete_week(cached("schedules", season))
        else (pd.DataFrame(), pd.DataFrame()))
    frames = {"team_offense": offense, "quarterbacks": qbs, "team_defense": defense}
    inv = inventory(p, season, week, frames)
    if not current_profiles.empty:
        from src.engine_coverage_current import ALL_RATES, RATES
        uploaded_inventory = [dict(field=rate, source="private_uploaded_coverage",
            source_column=rate if rate in RATES else "derived remainder", seasons_covered="2026",
            audit_season=season, as_of_week=week, filled_rows=len(current_profiles),
            eligible_rows=len(current_profiles), fill_rate=1.0,
            denominator="uploaded team aggregate rows, not plays",
            gap="Private upload; charted sample sizes unavailable; PBP dropback proxies approved")
            for rate in ALL_RATES]
        inv = pd.concat([inv, pd.DataFrame(uploaded_inventory)], ignore_index=True)
    folder = AUDIT / f"season_{season}_before_week_{week:02d}"
    folder.mkdir(parents=True, exist_ok=True)
    frames.update(field_inventory=inv, coverage_priors=priors, player_coverage_splits=splits)
    frames.update(coverage_profiles_2026=current_profiles, coverage_changes_2026=coverage_changes)
    if not current_profiles.empty:
        from src.engine_coverage_current import ALL_RATES
        frames["coverage_scale_comparison"] = pd.DataFrame([
            {"category": rate, **{
                stage: current_profiles[stage+"_"+rate].mean()
                for stage in ("profile_2025","uploaded_2026","calibrated_2026","blended_2026")}}
            for rate in ALL_RATES])
    for name, frame in frames.items():
        frame.to_csv(folder / (name + ".csv"), index=False)
    qbs.head(25).to_csv(folder / "quarterbacks_top25.csv", index=False)
    # Narrow raw-derived clock audit only, never the full joined/raw provider data.
    p[["game_id", "play_id", "week", "time_between_plays_game_clock"]].to_parquet(
        folder / "play_clock_audit.parquet", index=False)
    metadata = dict(season=season, as_of_week=week, included_weeks=sorted(map(int, p.week.unique())),
        generated_at=datetime.now(timezone.utc).isoformat(), pbp_rows=len(p),
        games=p.game_id.nunique(), coverage_data_label=(
            "2026 uploaded coverage blended with 2025 participation" if not current_profiles.empty else coverage.LABEL),
        current_coverage_available=not current_profiles.empty,
        player_coverage_data_label=coverage.PLAYER_LABEL,
        completed_schedule_games=int(schedule.loc[schedule.home_score.notna() & schedule.away_score.notna()].game_id.nunique()),
        missing_pbp_games=sorted(set(schedule.loc[schedule.home_score.notna() & schedule.away_score.notna()].game_id) - set(p.game_id)),
        fourth_down_benchmark_seasons=list(range(max(2016, season-4), season)),
        timing_limit="Game-week cutoff, not archived release timestamps; later source corrections may be present.",
        missing=["Separate shift flag", "Complete player-route denominators",
                 "2026 pressure/clean passing yardage splits", "Direct 2026 play-level participation",
                 "Actual charted sample sizes for the uploaded 2026 aggregate coverage"],
        policy="Audit only; no FantasyLife, no fitted model, simulation, grading or public-site changes")
    (folder / "metadata.json").write_text(json.dumps(metadata, indent=2))
    (AUDIT / "latest.json").write_text(json.dumps({"folder": folder.name, **metadata}, indent=2))
    print(json.dumps(metadata, indent=2))
    print("\nTEAM OFFENSE\n" + offense.to_string(index=False))
    print("\nTOP 25 QB BY DROPBACKS\n" + qbs.head(25).to_string(index=False))
    if not coverage_changes.empty:
        print("\nPRIVATE COVERAGE CHANGES VS 2025 (PERCENTAGE POINTS)\n" +
              coverage_changes.to_string(index=False))
    return folder, frames


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    parser.add_argument("--as-of-week", type=int)
    parser.add_argument("--intake", action="store_true")
    parser.add_argument("--refresh-current", action="store_true")
    args = parser.parse_args()
    if args.intake:
        intake(args.refresh_current)
    run(args.season, args.as_of_week)
