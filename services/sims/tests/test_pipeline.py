"""Offline tests for cache behavior, schedule selection, and spread signs."""

import pandas as pd
import polars as pl
import pytest

from src import config, data_loader
from src.data_loader import DataUnavailableError, cache_path, load_dataset
from src.project_games import next_unplayed_games, project_games, save_projections
from src.ratings import save_ratings
from src.features import TEAM_FEATURES
from src.game_model import GameModels
import numpy as np


@pytest.fixture
def cache(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "RAW_DIR", tmp_path / "raw")
    monkeypatch.setattr(config, "CURRENT_SEASON", 2026)
    return tmp_path


def write_cache(dataset, season, marker=1):
    path = cache_path(dataset, season)
    path.parent.mkdir(parents=True, exist_ok=True)
    pl.DataFrame({"season": [season], "marker": [marker]}).write_parquet(path)


def test_past_cache_never_redownloads(cache, monkeypatch):
    write_cache("pbp", 2025)
    def unexpected(_):
        pytest.fail("Past season must not hit the network")
    monkeypatch.setattr(data_loader.nfl, "load_pbp", unexpected)
    assert load_dataset("pbp", 2025, refresh_current=True)["marker"][0] == 1


@pytest.mark.parametrize("dataset", ["pbp", "schedules", "snap_counts"])
def test_current_refreshes_but_subsequent_read_uses_cache(cache, monkeypatch, dataset):
    write_cache(dataset, 2026)
    calls = []
    def download(season):
        calls.append(season)
        return pl.DataFrame({"season": [season], "marker": [2]})
    name = {"pbp": "load_pbp", "schedules": "load_schedules", "snap_counts": "load_snap_counts"}[dataset]
    monkeypatch.setattr(data_loader.nfl, name, download)
    assert load_dataset(dataset, 2026, refresh_current=True)["marker"][0] == 2
    assert load_dataset(dataset, 2026)["marker"][0] == 2
    assert calls == [2026]


def test_failed_refresh_preserves_cache_but_does_not_silently_use_it(cache, monkeypatch):
    write_cache("pbp", 2026)
    def fail(_):
        raise ConnectionError("offline")
    monkeypatch.setattr(data_loader.nfl, "load_pbp", fail)
    with pytest.raises(DataUnavailableError, match="offline"):
        load_dataset("pbp", 2026, refresh_current=True)
    assert pl.read_parquet(cache_path("pbp", 2026))["marker"][0] == 1


def test_corrupt_cache_requires_explicit_repair(cache):
    path = cache_path("pbp", 2025)
    path.parent.mkdir(parents=True)
    path.write_bytes(b"broken")
    with pytest.raises(DataUnavailableError, match="Invalid cache"):
        load_dataset("pbp", 2025)


def test_empty_download_never_replaces_existing_cache(cache, monkeypatch):
    write_cache("pbp", 2026)
    monkeypatch.setattr(data_loader.nfl, "load_pbp", lambda _: pl.DataFrame())
    with pytest.raises(DataUnavailableError, match="no rows"):
        load_dataset("pbp", 2026, refresh_current=True)
    assert pl.read_parquet(cache_path("pbp", 2026)).height == 1


def test_cache_initially_downloads_missing_historical_season(cache, monkeypatch):
    monkeypatch.setattr(data_loader.nfl, "load_pbp", lambda y: pl.DataFrame({"season": [y]}))
    assert load_dataset("pbp", 2025).height == 1
    assert cache_path("pbp", 2025).exists()


def schedule():
    frame = pd.DataFrame([
        {"season": 2026, "week": 7, "game_id": "played", "home_team": "BUF",
         "away_team": "KC", "home_score": 24, "away_score": 21, "spread_line": 3},
        {"season": 2026, "week": 7, "game_id": "remaining", "home_team": "PHI",
         "away_team": "DAL", "home_score": None, "away_score": None, "spread_line": 2.5},
        {"season": 2026, "week": 8, "game_id": "later", "home_team": "KC",
         "away_team": "BUF", "home_score": None, "away_score": None, "spread_line": None},
    ])
    for column, value in {
        "game_type": "REG", "home_rest": 7, "away_rest": 7, "div_game": 1,
        "location": "Home", "roof": "outdoors", "temp": 60, "wind": 5,
        "total_line": 45.5,
    }.items():
        frame[column] = value
    return frame


def ratings():
    frame = pd.DataFrame({
        "team": ["PHI", "DAL"], "season": [2026, 2026],
        "as_of_week": [7, 7], "net_overall": [0.10, -0.05],
    })
    for column in TEAM_FEATURES:
        frame[column] = 0.1
    frame["net_pass"] = frame["net_overall"]
    frame["net_rush"] = frame["net_overall"]
    return frame


class ConstantModel:
    def __init__(self, value):
        self.value = value

    def predict(self, features):
        return np.full(len(features), self.value)


def models():
    return GameModels(ConstantModel(7.5), ConstantModel(46.0), 2026, (2025,), 200)


def test_partial_week_selects_only_remaining_games():
    week, games = next_unplayed_games(schedule(), 2026)
    assert week == 7
    assert games["game_id"].tolist() == ["remaining"]


def test_completed_season_has_no_projections():
    done = schedule().fillna({"home_score": 0, "away_score": 0})
    week, games = next_unplayed_games(done, 2026)
    assert week is None and games.empty
    assert project_games(games, ratings(), models()).empty


def test_missing_schedule_is_not_treated_as_completed():
    with pytest.raises(DataUnavailableError, match="No schedule"):
        next_unplayed_games(schedule(), 2025)


def test_margin_and_vegas_use_same_home_positive_sign():
    _, games = next_unplayed_games(schedule(), 2026)
    table = project_games(games, ratings(), models())
    assert table.iloc[0]["projected_margin"] == 7.5
    assert table.iloc[0]["projected_total"] == 46
    assert table.iloc[0]["projected_home_score"] == pytest.approx((46 + 7.5) / 2)
    assert table.iloc[0]["projected_away_score"] == pytest.approx((46 - 7.5) / 2)
    assert table.iloc[0]["vegas_spread"] == 2.5
    assert table.iloc[0]["spread_difference"] == 5.0
    assert table.iloc[0]["total_difference"] == 0.5


def test_missing_vegas_line_stays_missing_not_zero():
    _, games = next_unplayed_games(schedule(), 2026)
    games["spread_line"] = float("nan")
    table = project_games(games, ratings(), models())
    assert pd.isna(table.iloc[0]["vegas_spread"])
    assert pd.isna(table.iloc[0]["spread_difference"])
    assert pd.notna(table.iloc[0]["projected_margin"])


def test_projection_rejects_wrong_cutoff():
    _, games = next_unplayed_games(schedule(), 2026)
    table = ratings()
    table["as_of_week"] = 8
    with pytest.raises(ValueError, match="cutoff"):
        project_games(games, table, models())


def test_projection_requires_ratings_for_both_teams():
    _, games = next_unplayed_games(schedule(), 2026)
    with pytest.raises(DataUnavailableError, match="No net rating"):
        project_games(games, ratings().iloc[:1], models())


def test_output_paths_and_roundtrip(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "PROCESSED_DIR", tmp_path / "processed")
    save_ratings(ratings())
    _, games = next_unplayed_games(schedule(), 2026)
    projections = project_games(games, ratings(), models())
    save_projections(projections, 7)
    assert pd.read_csv(config.PROCESSED_DIR / "team_ratings.csv").shape == ratings().shape
    assert pd.read_csv(config.PROCESSED_DIR / "projections_week_7.csv").shape == (1, 9)


def test_dropped_connection_is_retried_before_failing(cache, monkeypatch):
    calls = []
    def flaky(season):
        calls.append(season)
        if len(calls) < 3:
            raise ConnectionError("('Connection aborted.', ConnectionResetError(104, 'Connection reset by peer'))")
        return pl.DataFrame({"season": [season], "marker": [7]})
    monkeypatch.setattr(data_loader.nfl, "load_snap_counts", flaky)
    monkeypatch.setattr(data_loader.time, "sleep", lambda _: None)
    assert load_dataset("snap_counts", 2026, refresh_current=True)["marker"][0] == 7
    assert len(calls) == 3


def test_persistent_drop_still_fails_without_using_the_cache(cache, monkeypatch):
    write_cache("snap_counts", 2026)
    calls = []
    def down(season):
        calls.append(season)
        raise ConnectionError("Connection reset by peer")
    monkeypatch.setattr(data_loader.nfl, "load_snap_counts", down)
    monkeypatch.setattr(data_loader.time, "sleep", lambda _: None)
    with pytest.raises(DataUnavailableError, match="Connection reset"):
        load_dataset("snap_counts", 2026, refresh_current=True)
    assert len(calls) == len(data_loader.DOWNLOAD_RETRY_DELAYS) + 1
