"""Download nflreadpy data and maintain one complete parquet per season/type."""

from pathlib import Path
import time

import nflreadpy as nfl
import pandas as pd
import polars as pl
from nflreadpy.config import update_config

from src import config


class DataUnavailableError(RuntimeError):
    """A required source or cache is missing, empty, or invalid."""

DATASET_LOADERS = {
    "pbp": nfl.load_pbp, "schedules": nfl.load_schedules, "snap_counts": nfl.load_snap_counts,
    "player_stats": nfl.load_player_stats, "rosters": nfl.load_rosters,
    "depth_charts": nfl.load_depth_charts, "injuries": nfl.load_injuries,
    "weekly_rosters": nfl.load_rosters_weekly,
    "participation": nfl.load_participation, "ftn_charting": nfl.load_ftn_charting,
}
PLAYER_DATASETS = ("player_stats", "rosters", "weekly_rosters", "depth_charts", "injuries")
# A dropped connection is retried here so every phase gets it, not only the
# sources phase. The last failure still raises; a stale cache is never used.
TRANSIENT_DOWNLOAD_ERRORS = ("429", "500 server", "502", "503", "504", "timed out", "timeout",
                             "connection reset", "connection aborted", "remote end closed",
                             "incomplete read")
DOWNLOAD_RETRY_DELAYS = (5, 15, 45)


def _download(loader, dataset: str, season: int):
    for attempt in range(len(DOWNLOAD_RETRY_DELAYS) + 1):
        try:
            return loader(season)
        except Exception as exc:
            low = str(exc).lower()
            if attempt == len(DOWNLOAD_RETRY_DELAYS) or not any(t in low for t in TRANSIENT_DOWNLOAD_ERRORS):
                raise
            delay = DOWNLOAD_RETRY_DELAYS[attempt]
            print(f"{dataset} {season}: download interrupted; retry {attempt + 2}/"
                  f"{len(DOWNLOAD_RETRY_DELAYS) + 1} in {delay}s. No stale cache will be used.", flush=True)
            time.sleep(delay)


def cache_path(dataset: str, season: int) -> Path:
    if dataset not in DATASET_LOADERS:
        raise ValueError(f"Unknown dataset: {dataset}")
    return config.RAW_DIR / f"{dataset}_{season}.parquet"


def load_dataset(
    dataset: str, season: int, *, refresh_current: bool = False
) -> pl.DataFrame:
    """Past seasons never refresh; current season refreshes only when requested.

    A failed refresh raises explicitly and never falls back to a stale cache.
    Atomic replacement preserves the old cache if a download/write fails.
    """
    path = cache_path(dataset, season)
    refresh = refresh_current and season == config.CURRENT_SEASON
    if path.exists() and not refresh:
        try:
            frame = pl.read_parquet(path)
        except Exception as exc:
            raise DataUnavailableError(
                f"Invalid cache {path}; remove that file and retry: {exc}"
            ) from exc
        _validate_dataset(frame, dataset, season)
        return frame

    # Our parquet files are the sole cache. Disable nflreadpy's memory cache
    # so a current-season refresh really performs a new request.
    update_config(cache_mode="off", timeout=config.DOWNLOAD_TIMEOUT_SECONDS)
    try:
        # Resolve dynamically to retain monkeypatchability and refresh semantics.
        names = {"pbp": "load_pbp", "schedules": "load_schedules", "snap_counts": "load_snap_counts",
                 "player_stats": "load_player_stats", "rosters": "load_rosters",
                 "depth_charts": "load_depth_charts", "injuries": "load_injuries",
                 "weekly_rosters": "load_rosters_weekly",
                 "participation": "load_participation", "ftn_charting": "load_ftn_charting"}
        frame = _download(lambda year: getattr(nfl, names[dataset])(year), dataset, season)
        if "season" not in frame.columns and dataset == "depth_charts":
            # New timestamped charts are season-partitioned but omit the label.
            # Retain dt verbatim; consumers MUST filter dt at forecast cutoff.
            frame = frame.with_columns(pl.lit(season).alias("season"))
        if "season" not in frame.columns and dataset == "participation":
            game_col = next((c for c in ("nflverse_game_id", "game_id") if c in frame.columns), None)
            if game_col:
                frame = frame.with_columns(pl.col(game_col).cast(pl.String).str.slice(0, 4).cast(pl.Int64).alias("season"))
        _validate_dataset(frame, dataset, season)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".parquet.tmp")
        try:
            frame.write_parquet(temporary, compression=config.PARQUET_COMPRESSION)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
        return frame
    except DataUnavailableError:
        raise
    except Exception as exc:
        raise DataUnavailableError(
            f"{dataset} {season} download/cache failed: {exc}"
        ) from exc


def _validate_dataset(frame: pl.DataFrame, dataset: str, season: int) -> None:
    if frame.is_empty():
        raise DataUnavailableError(f"{dataset} {season}: source has no rows.")
    if "season" not in frame.columns:
        raise DataUnavailableError(f"{dataset} {season}: missing season column.")
    seasons = frame["season"].unique().to_list()
    if seasons != [season]:
        raise DataUnavailableError(
            f"{dataset} {season}: unexpected season values {seasons}."
        )


def cache_all_seasons(end_season: int = config.CURRENT_SEASON) -> None:
    """Cache 2016..end_season, printing row counts without retaining all PBP."""
    if not config.START_SEASON <= end_season <= config.CURRENT_SEASON:
        raise ValueError("End season must be between START_SEASON and CURRENT_SEASON.")
    gaps = []
    for season in range(config.START_SEASON, end_season + 1):
        counts = []
        for dataset in ("pbp", "schedules", "snap_counts"):
            path = cache_path(dataset, season)
            source = (
                "download"
                if season == config.CURRENT_SEASON or not path.exists()
                else "cache"
            )
            try:
                if path.exists() and season != config.CURRENT_SEASON:
                    # Validate narrow metadata without materializing all 350+
                    # PBP columns just to report the cached season's row count.
                    stats = pl.scan_parquet(path).select(
                        pl.len().alias("rows"), pl.col("season").min().alias("first"),
                        pl.col("season").max().alias("last")).collect()
                    count, first, last = stats.row(0)
                    if not count or first != season or last != season:
                        raise DataUnavailableError(f"{dataset} {season}: invalid cached season")
                    counts.append(f"{dataset}={count:,} ({source})")
                    continue
                frame = load_dataset(dataset, season, refresh_current=True)
                counts.append(f"{dataset}={frame.height:,} ({source})")
                del frame
            except DataUnavailableError as exc:
                gaps.append(str(exc))
                counts.append(f"{dataset}=UNAVAILABLE ({exc})")
        print(f"{season}: " + " | ".join(counts), flush=True)
    if gaps:
        raise DataUnavailableError(
            "Required data gaps; no ratings/projections written:\n- "
            + "\n- ".join(gaps)
        )


def load_pbp_for_ratings(season: int) -> pd.DataFrame:
    """Read narrow data from parquet to keep multi-season modeling lightweight."""
    path = cache_path("pbp", season)
    if not path.exists():
        load_dataset("pbp", season)
    try:
        return pd.read_parquet(path, columns=list(config.PBP_COLUMNS))
    except Exception as exc:
        raise DataUnavailableError(
            f"Cannot read required PBP columns from {path}: {exc}"
        ) from exc
