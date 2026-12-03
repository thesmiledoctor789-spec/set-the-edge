"""Free-source intake for descriptive engine research. Never imported by models."""
from datetime import datetime, timezone
import json
from pathlib import Path
import urllib.request

import nflreadpy as nfl
from nflreadpy.config import update_config
import pandas as pd

from src import config
from src.data_loader import load_dataset

AUDIT = config.PROCESSED_DIR / "engine_audit"
SOURCE_TYPES = {"ngs": ("passing", "receiving", "rushing"),
                "pfr": ("pass", "rush", "rec", "def")}


def atomic_parquet(frame, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".parquet.tmp")
    frame.write_parquet(temp, compression=config.PARQUET_COMPRESSION)
    temp.replace(path)


def intake(refresh=False):
    """Cache full source files; unavailable seasons are explicitly inventoried."""
    AUDIT.mkdir(parents=True, exist_ok=True)
    update_config(cache_mode="off", timeout=45)
    rows = []
    for family, kinds in SOURCE_TYPES.items():
        for kind in kinds:
            seasons = list(range(2018, config.CURRENT_SEASON + 1))
            missing = [y for y in seasons if not (config.RAW_DIR / f"{family}_{kind}_{y}.parquet").exists()
                       or (refresh and y == config.CURRENT_SEASON)]
            combined, error = None, ""
            # NGS publishes one all-season file per type; fetch it only once.
            if family == "ngs" and missing:
                try:
                    combined = nfl.load_nextgen_stats(missing, stat_type=kind)
                except Exception as exc:
                    error = str(exc)
            for year in seasons:
                path = config.RAW_DIR / f"{family}_{kind}_{year}.parquet"
                try:
                    if year in missing:
                        frame = (combined.filter(combined["season"] == year) if family == "ngs"
                                 and combined is not None else
                                 nfl.load_pfr_advstats(year, stat_type=kind, summary_level="week")
                                 if family == "pfr" else None)
                        if frame is None or frame.is_empty():
                            raise ValueError(error or "Source contains no season rows")
                        if "season" not in frame.columns or set(frame["season"].to_list()) != {year}:
                            raise ValueError("Invalid season partition")
                        atomic_parquet(frame, path)
                    frame = pd.read_parquet(path)
                    rows.append(source_row(f"{family}_{kind}", year, frame, path))
                except Exception as exc:
                    rows.append(source_row(f"{family}_{kind}", year, None, path, str(exc)))
                print(f"{family}_{kind} {year}: {rows[-1]['rows']} rows; {rows[-1]['status']}", flush=True)
    for source, years in (("participation", range(2016, config.CURRENT_SEASON + 1)),
                          ("ftn_charting", range(2022, config.CURRENT_SEASON + 1))):
        for year in years:
            path = config.RAW_DIR / f"{source}_{year}.parquet"
            try:
                frame = load_dataset(source, year,
                    refresh_current=refresh and year == config.CURRENT_SEASON).to_pandas()
                rows.append(source_row(source, year, frame, path))
            except Exception as exc:
                rows.append(source_row(source, year, None, path, str(exc)))
            print(f"{source} {year}: {rows[-1]['rows']} rows; {rows[-1]['status']}", flush=True)
    for source in ("pbp", "schedules", "player_stats", "snap_counts"):
        for year in range(2016, config.CURRENT_SEASON + 1):
            path = config.RAW_DIR / f"{source}_{year}.parquet"
            try:
                if year == config.CURRENT_SEASON:
                    frame = load_dataset(source, year, refresh_current=refresh).to_pandas()
                elif path.exists():
                    frame = pd.read_parquet(path, columns=["season"])
                else:
                    raise ValueError("Historical cache absent; not downloaded by this research intake")
                rows.append(source_row(source, year, frame, path))
            except Exception as exc:
                rows.append(source_row(source, year, None, path, str(exc)))
    # The loader's prior-season guard is not proof of upstream absence.
    url = ("https://api.github.com/repos/nflverse/nflverse-data/releases/tags/"
           "pbp_participation")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "SundayLedger-free-source-audit"})
        with urllib.request.urlopen(req, timeout=30) as response:
            release = json.load(response)
        assets = [a["name"] for a in release.get("assets", [])
                  if f"participation_{config.CURRENT_SEASON}." in a["name"]]
        probe = dict(checked_at=datetime.now(timezone.utc).isoformat(), url=url,
                     current_season_assets=assets,
                     status="available upstream" if assets else "no current-season asset in release")
    except Exception as exc:
        probe = dict(checked_at=datetime.now(timezone.utc).isoformat(), url=url,
                     status="upstream check failed; availability unconfirmed", error=str(exc))
    (AUDIT / "participation_upstream_check.json").write_text(json.dumps(probe, indent=2))
    manifest = pd.DataFrame(rows)
    manifest.to_csv(AUDIT / "source_inventory.csv", index=False)
    return manifest


def source_row(source, season, frame, path, error=""):
    return dict(source=source, season=season, status="unavailable" if frame is None else "cached",
                rows=0 if frame is None else len(frame),
                latest_week=None if frame is None or "week" not in frame else frame.week.max(),
                checked_at=datetime.now(timezone.utc).isoformat(), path=str(path.relative_to(config.PROJECT_ROOT)),
                cache_modified_at=datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat() if path.exists() else "",
                error=error[:1200])


def cached(source, season):
    path = config.RAW_DIR / f"{source}_{season}.parquet"
    manifest = AUDIT / "source_inventory.csv"
    if path.exists() and manifest.exists():
        rows = pd.read_csv(manifest)
        failed = rows.loc[rows.source.eq(source) & rows.season.eq(season) & rows.status.eq("unavailable")]
        if not failed.empty:
            raise ValueError(f"{source} {season}: latest intake failed; refusing silent stale-cache fallback. Rerun intake.")
    return pd.read_parquet(path) if path.exists() else pd.DataFrame()


def before_week(frame, season, week):
    if frame.empty:
        return frame.copy()
    result = frame
    if "season" in result:
        result = result.loc[pd.to_numeric(result.season, errors="coerce").eq(season)]
    if "week" in result:
        result = result.loc[pd.to_numeric(result.week, errors="coerce").between(1, week - 1)]
    for col in ("season_type", "game_type"):
        if col in result:
            result = result.loc[result[col].eq("REG")]
    return result.copy()


def join_charting(pbp, chart, source):
    """Strict one-to-one play keys. Never join on play_id alone."""
    if chart.empty:
        return pbp.copy()
    other = chart.copy()
    other["game_id"] = other["nflverse_game_id"]
    key = "nflverse_play_id" if source == "ftn" else "play_id"
    other["play_id"] = pd.to_numeric(other[key], errors="coerce")
    if other.duplicated(["game_id", "play_id"]).any():
        raise ValueError(f"Duplicate {source} play keys; refusing a many-to-many join")
    columns = [c for c in other if c not in ("game_id", "play_id")]
    other = other.rename(columns={c: source + "__" + c for c in columns})
    return pbp.merge(other, on=["game_id", "play_id"], how="left", validate="one_to_one")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-current", action="store_true")
    intake(parser.parse_args().refresh_current)
