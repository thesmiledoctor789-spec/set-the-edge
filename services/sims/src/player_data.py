"""Public player-source caching and a machine-readable availability ledger."""

import argparse
import time

import pandas as pd

from src import config
from src.data_loader import DataUnavailableError, PLAYER_DATASETS, load_dataset


def require_prior_player_week(season, week, *, refresh_current=False):
    """Do not silently project a new week from stale player-usage totals."""
    if week <= 1:
        return
    schedule = load_dataset("schedules", season).to_pandas()
    schedule = schedule.loc[schedule.week.eq(week - 1) & schedule.game_type.eq("REG")]
    if schedule.empty or schedule[["home_score", "away_score"]].isna().any().any():
        raise DataUnavailableError(f"Prior-week games not final for player projections: {season} week {week-1}")
    stats = load_dataset("player_stats", season, refresh_current=refresh_current).to_pandas()
    stats = stats.loc[stats.week.eq(week - 1) & stats.season_type.eq("REG")]
    active = stats[["attempts", "carries", "targets"]].fillna(0).sum(axis=1).gt(0)
    observed = set(stats.loc[active, "team"].replace(config.TEAM_ALIASES))
    expected = set(pd.concat([schedule.home_team, schedule.away_team]).replace(config.TEAM_ALIASES))
    missing = sorted(expected - observed)
    if missing:
        raise DataUnavailableError(f"Prior-week player statistics not published for {season} week {week-1}: {', '.join(missing)}")


def cache_players(end_season=None):
    end_season = config.CURRENT_SEASON if end_season is None else end_season
    rows = []
    for season in range(2017, end_season + 1):
        for dataset in PLAYER_DATASETS:
            started = time.perf_counter()
            try:
                frame = load_dataset(dataset, season, refresh_current=True)
                row = dict(dataset=dataset, season=season, rows=frame.height, status="available", error="")
                print(f"{dataset} {season}: {frame.height:,} rows; {frame.columns}", flush=True)
            except DataUnavailableError as exc:
                row = dict(dataset=dataset, season=season, rows=0, status="unavailable", error=str(exc))
                print(f"{dataset} {season}: UNAVAILABLE {exc}", flush=True)
            row["seconds"] = time.perf_counter() - started
            rows.append(row)
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    ledger = pd.DataFrame(rows)
    ledger.to_csv(config.PROCESSED_DIR / "player_source_availability.csv", index=False)
    return ledger


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    cache_players(parser.parse_args().season)
