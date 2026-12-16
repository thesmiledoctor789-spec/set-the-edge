"""Kit context files: updated when stale, never replaced by a worse download."""
import os
import time

import polars as pl
import pytest

from src import config, context_refresh


def frame(weeks, season=2026):
    return pl.DataFrame(dict(season=[season] * len(weeks), week=weeks, season_type=["REG"] * len(weeks)))


@pytest.fixture
def raw(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "RAW_DIR", tmp_path)
    monkeypatch.delenv("CONTEXT_REFRESH_HOURS", raising=False)
    return tmp_path


def test_missing_files_are_downloaded(raw):
    rows = context_refresh.refresh(2026, download=lambda source, season: frame([1, 2, 13]))
    assert [r["through_week"] for r in rows] == [13, 13, 13] and all(r["updated"] for r in rows)
    assert pl.read_parquet(raw / "pfr_pass_2026.parquet")["week"].max() == 13
    assert "Time to throw through week 13" in context_refresh.summary(rows)


def test_recent_file_is_left_alone_and_old_file_is_updated(raw):
    calls = []
    def download(source, season):
        calls.append(source)
        return frame([1, 13])
    for source in context_refresh.SOURCES:
        frame([1, 9]).write_parquet(raw / f"{source}_2026.parquet")
    old = time.time() - 7 * 3600
    os.utime(raw / "pfr_pass_2026.parquet", (old, old))
    rows = {r["source"]: r for r in context_refresh.refresh(2026, download=download)}
    assert calls == ["pfr_pass"]
    assert rows["pfr_pass"]["through_week"] == 13 and rows["ngs_passing"]["through_week"] == 9
    # The weekly rebuild forces all three.
    calls.clear()
    context_refresh.refresh(2026, force=True, download=download)
    assert calls == list(context_refresh.SOURCES)


def test_failed_or_shorter_download_keeps_the_saved_file(raw):
    for source in context_refresh.SOURCES:
        frame([1, 13]).write_parquet(raw / f"{source}_2026.parquet")
    def download(source, season):
        if source == "pfr_pass":
            raise TimeoutError("source timed out")
        if source == "ngs_passing":
            return frame([1, 9])           # older than what is saved
        return frame([1, 13], season=2025)  # wrong season
    rows = context_refresh.refresh(2026, force=True, download=download)
    assert not any(r["updated"] for r in rows) and all(r["note"].startswith("update unavailable") for r in rows)
    for source in context_refresh.SOURCES:
        saved = pl.read_parquet(raw / f"{source}_2026.parquet")
        assert saved["week"].max() == 13 and saved["season"].unique().to_list() == [2026]
