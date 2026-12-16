"""Keep the kit's pressure, time-to-throw and play-charting files current.

A kit reads three current-season files beside the play-by-play:

- `pfr_pass`: how often each QB was pressured and blitzed (QB pressure faced, and each
  defense's pressure and blitz rate).
- `ngs_passing`: time to throw.
- `ftn_charting`: play action, motion, screens, blitzers, box counts (offensive and
  defensive play-calling facts).

Until Dec 10 2026 nothing in the deployed flow downloaded the first two (only the manual
`python -m src.engine_intake --refresh-current` did), and the third was tried once a week.
So a kit could be built on pressure numbers weeks old. That is what stopped every Week 14
kit: a QB's row for his new team had no pressure number.

`refresh` runs in the weekly rebuild and before every kit. A file updated in the last
`CONTEXT_REFRESH_HOURS` (default 6) is left alone, so several kits in a row cost one
download. A failed or shorter download never replaces the file a kit already has, and
never stops the kit.
"""
import os
import time

from src import config

SOURCES = ("pfr_pass", "ngs_passing", "ftn_charting")
LABELS = {"pfr_pass": "Pressure and blitz data", "ngs_passing": "Time to throw",
          "ftn_charting": "Play charting"}


def fresh_hours():
    return max(0., float(os.getenv("CONTEXT_REFRESH_HOURS", "6")))


def _download(source, season):
    import nflreadpy as nfl
    from nflreadpy.config import update_config
    update_config(cache_mode="off", timeout=config.DOWNLOAD_TIMEOUT_SECONDS)
    if source == "pfr_pass":
        return nfl.load_pfr_advstats(season, stat_type="pass", summary_level="week")
    if source == "ngs_passing":
        frame = nfl.load_nextgen_stats([season], stat_type="passing")
        return frame.filter(frame["season"] == season)
    return nfl.load_ftn_charting(season)


def _last_week(frame):
    """Newest regular-season week in a file, 0 when it has none."""
    if frame is None or "week" not in frame.columns or frame.is_empty():
        return 0
    weeks = frame["week"].drop_nulls()
    if "season_type" in frame.columns:
        weeks = frame.filter(frame["season_type"] == "REG")["week"].drop_nulls()
    return int(weeks.max()) if len(weeks) else 0


def _existing(path):
    import polars as pl
    try:
        return pl.read_parquet(path) if path.exists() else None
    except Exception:
        return None   # an unreadable file is replaced by the next good download


def refresh(season=None, *, force=False, download=_download):
    """Update each file; returns one row per file saying what it now holds."""
    from src.engine_intake import atomic_parquet
    season = config.CURRENT_SEASON if season is None else int(season)
    rows = []
    for source in SOURCES:
        path = config.RAW_DIR / f"{source}_{season}.parquet"
        old = _existing(path)
        had = _last_week(old)
        age = (time.time() - path.stat().st_mtime) / 3600 if path.exists() else None
        row = dict(source=source, label=LABELS[source], through_week=had, updated=False, note="")
        if not force and old is not None and age is not None and age < fresh_hours():
            row["note"] = "checked in the last %g hours" % fresh_hours()
        else:
            try:
                new = download(source, season)
                if new is None or new.is_empty():
                    raise ValueError("source has no rows")
                if "season" not in new.columns or set(new["season"].unique().to_list()) != {season}:
                    raise ValueError("source is not this season's file")
                got = _last_week(new)
                if got < had:
                    raise ValueError(f"source stops at week {got}, saved file has week {had}")
                atomic_parquet(new, path)
                row.update(through_week=got, updated=True)
            except Exception as exc:
                # Keep whatever the kit already has; a slow source must not stop a kit.
                row["note"] = "update unavailable (%s: %s)" % (type(exc).__name__, str(exc)[:160])
        print("%s: through week %s%s" % (row["label"], row["through_week"] or "none",
              " (updated)" if row["updated"] else " (" + row["note"] + ")" if row["note"] else ""), flush=True)
        rows.append(row)
    return rows


def summary(rows):
    """One line for a kit's notes."""
    return "; ".join("%s through week %s" % (r["label"], r["through_week"] or "none") for r in rows)


if __name__ == "__main__":
    refresh(force=True)
