"""Leakage, season partitions, feature joins, cache increments, and evaluation."""

import numpy as np
import pandas as pd
import pytest
from pandas.testing import assert_frame_equal

from src import config, ratings_cache
from src.backtest import selection_record, summarize, tune_ratings
from src.features import MODEL_FEATURES, NUMERIC_FEATURES, TEAM_FEATURES, build_features
from src.game_model import fit_models, predict_games, walk_forward


def schedule_fixture():
    return pd.DataFrame([
        {
            "game_id": f"{year}_{week}_BUF_KC", "season": year, "week": week,
            "game_type": "REG", "home_team": "KC", "away_team": "BUF",
            "home_score": 24, "away_score": 20, "home_rest": 10,
            "away_rest": 7, "div_game": 0, "location": "Home",
            "roof": "closed" if week == 3 else "outdoors",
            "temp": 20.0, "wind": 25.0, "spread_line": 3.0, "total_line": 44.0,
        }
        for year in (2025, 2026) for week in (1, 2, 3, 4)
    ])


def rating_fixture():
    return pd.DataFrame([
        {
            "season": year, "as_of_week": week, "team": team,
            **{column: 0.01 * week + (0.1 if team == "KC" else 0) for column in TEAM_FEATURES},
            "net_overall": week * 0.02, "net_pass": week * 0.03, "net_rush": week * 0.01,
        }
        for year in (2025, 2026) for week in (1, 2, 3, 4) for team in ("KC", "BUF")
    ])


def test_exact_asof_join_dome_features_and_early_flags():
    features = build_features(schedule_fixture(), rating_fixture())
    third = features.loc[features["week"].eq(3)].iloc[0]
    assert third["home_off_overall"] == pytest.approx(0.13)
    assert third["away_off_overall"] == pytest.approx(0.03)
    assert third["rest_difference"] == 3
    assert third["temperature"] == 70
    assert third["wind"] == 0
    assert third["dome"] == 1
    assert features.loc[features["week"].le(2), "early_week"].all()
    assert not features.loc[features["week"].le(2), "eligible"].any()
    assert features["actual_margin"].eq(4).all()
    assert features["actual_total"].eq(44).all()


def test_scores_market_and_future_rating_changes_cannot_change_model_features():
    """A game's own line, later lines, scores and later ratings never reach its features.
    Lines from EARLIER weeks do, as the market's rating of the teams through last week."""
    schedule, ratings = schedule_fixture(), rating_fixture()
    original = build_features(schedule, ratings)
    poisoned = schedule.copy()
    poisoned["home_score"], poisoned["away_score"] = 5000, 1000
    last = poisoned.season.eq(2026) & poisoned.week.eq(4)
    poisoned.loc[last, ["spread_line", "total_line"]] = -1000, 9000
    # Extra future ratings must not affect existing game rows.
    future = ratings.loc[ratings["as_of_week"].eq(4)].copy()
    future["as_of_week"] = 5
    future["off_overall"] = 1e12
    changed = build_features(poisoned, pd.concat([ratings, future], ignore_index=True))
    assert_frame_equal(original[list(MODEL_FEATURES)], changed[list(MODEL_FEATURES)])
    assert not {"spread_line", "total_line", "actual_margin", "actual_total"} & set(MODEL_FEATURES)
    if config.MARKET_PRIOR:
        earlier = schedule.copy()
        earlier.loc[earlier.season.eq(2026) & earlier.week.eq(3), "spread_line"] = 9.0
        moved = build_features(earlier, ratings)
        week4 = lambda f: f.loc[f.season.eq(2026) & f.week.eq(4), "market_prior_margin"].iloc[0]
        week3 = lambda f: f.loc[f.season.eq(2026) & f.week.eq(3), "market_prior_margin"].iloc[0]
        assert week4(moved) > week4(original) and week3(moved) == week3(original)


def test_future_games_kept_but_missing_ratings_not_invented():
    ratings = rating_fixture().loc[lambda df: df["as_of_week"].lt(4)]
    features = build_features(schedule_fixture(), ratings)
    fourth = features.loc[features["week"].eq(4)]
    assert not fourth["ratings_available"].any()
    assert not fourth["eligible"].any()
    assert fourth["home_off_overall"].isna().all()


def test_neutral_site_and_outdoor_weather():
    schedule = schedule_fixture()
    schedule["location"] = "Neutral"
    features = build_features(schedule, rating_fixture())
    first = features.iloc[0]
    assert first["neutral_site"] == 1
    assert first["temperature"] == 20 and first["wind"] == 25 and first["dome"] == 0


def training_fixture():
    rows = []
    for year in range(2017, 2027):
        for week in (1, 2, 3, 4, 5):
            rows.append({
                "season": year, "week": week,
                **{column: (year - 2017) * 0.03 + week * 0.02 for column in NUMERIC_FEATURES},
                "roof": "outdoors",
                "eligible": week >= 3, "ratings_available": True,
                "actual_margin": week - 2.0, "actual_total": 40 + week,
                "spread_line": 2.5, "total_line": 44.0,
            })
    return pd.DataFrame(rows)


def test_train_only_before_prediction_season_and_exclude_early_weeks():
    features = training_fixture()
    models = fit_models(features, 2023)
    assert models.training_seasons == tuple(range(2017, 2023))
    assert models.training_games == 6 * 3
    before = predict_games(models, features.loc[features["season"].eq(2023)])
    poisoned = features.copy()
    poisoned.loc[poisoned["season"].ge(2023), ["actual_margin", "actual_total"]] = 1e10
    poisoned.loc[poisoned["week"].le(2), ["actual_margin", "actual_total"]] = 1e10
    after = predict_games(fit_models(poisoned, 2023), features.loc[features["season"].eq(2023)])
    assert_frame_equal(before, after)


def test_walk_forward_metadata_and_derived_scores():
    predictions = walk_forward(training_fixture(), [2019, 2020, 2026])
    assert predictions["training_max_season"].lt(predictions["season"]).all()
    assert predictions["week"].ge(3).all()
    np.testing.assert_allclose(
        predictions["projected_home_score"] - predictions["projected_away_score"],
        predictions["projected_margin"],
    )
    np.testing.assert_allclose(
        predictions["projected_home_score"] + predictions["projected_away_score"],
        predictions["projected_total"],
    )


def test_record_direction_pushes_no_picks_and_percentage():
    data = pd.DataFrame({
        "line": [3.0] * 5, "model": [5, 1, 5, 1, 3],
        "actual": [7, 1, 3, 5, 3],
    })
    assert selection_record(data, "line", "model", "actual") == {
        "w": 2, "l": 1, "p": 1, "no_pick": 1, "win_pct": pytest.approx(200 / 3),
    }


def test_bucket_boundaries_disjoint_and_market_missing_values_excluded():
    data = pd.DataFrame({
        "season": [2026] * 7,
        "spread_line": [0, 0, 0, 0, 0, 0, np.nan],
        "projected_margin": [0, 0.5, 1, 2, 3, 5, 10],
        "actual_margin": [1] * 7,
        "total_line": [40] * 7, "projected_total": [40, 40.5, 41, 42, 43, 45, 50],
        "actual_total": [45] * 7,
    })
    summary = summarize(data)
    current = summary.loc[summary["season"].eq("2026")].set_index("bucket")
    assert current.loc["all", "margin_n"] == 6
    assert current.loc["all", "total_n"] == 7
    assert current.loc["0-1", "margin_n"] == 2
    for bucket in ("1-2", "2-3", "3-5", "5+"):
        assert current.loc[bucket, "margin_n"] == 1
    assert current.loc["all", "ats_no_pick"] == 1
    assert current.drop("all")["margin_n"].sum() == current.loc["all", "margin_n"]


def test_ratings_cache_only_missing_pairs_and_rejects_changed_parameters(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "TEAMS", ("BUF", "KC"))
    monkeypatch.setattr(config, "CURRENT_SEASON", 2026)
    schedules = schedule_fixture().loc[lambda df: df["season"].eq(2026)].copy()
    schedules.loc[schedules["week"].ge(3), ["home_score", "away_score"]] = np.nan
    calls = []
    def fake_ratings(season, week, **kwargs):
        calls.append((season, week))
        return rating_fixture().loc[
            lambda df: df["season"].eq(season) & df["as_of_week"].eq(week)
        ].copy()
    def fake_pbp(season):
        return pd.DataFrame({
            "season": [season] * 4,
            "game_id": [f"{season}_{week}_BUF_KC" for week in (1, 2, 3, 4)],
        })
    monkeypatch.setattr(ratings_cache, "get_ratings", fake_ratings)
    monkeypatch.setattr(ratings_cache, "load_pbp_for_ratings", fake_pbp)
    path = tmp_path / "ratings.parquet"
    first = ratings_cache.precompute_ratings(schedules, path=path, verbose=False)
    assert calls == [(2026, 1), (2026, 2), (2026, 3)]
    calls.clear()
    second = ratings_cache.precompute_ratings(schedules, path=path, verbose=False)
    assert calls == []
    assert_frame_equal(first, second)
    schedules.loc[schedules["week"].eq(3), ["home_score", "away_score"]] = [24, 20]
    ratings_cache.precompute_ratings(schedules, path=path, verbose=False)
    assert calls == [(2026, 4)]
    monkeypatch.setattr(config, "RIDGE_ALPHA", config.RIDGE_ALPHA + 1)
    with pytest.raises(ValueError, match="Incompatible"):
        ratings_cache.precompute_ratings(schedules, path=path, verbose=False)


def test_tuning_receives_no_2023_or_later_data(tmp_path, monkeypatch):
    # Dependency stubs inspect the exact rows handed to each tuning step.
    import src.backtest as backtest
    monkeypatch.setattr(config, "HALF_LIFE_CANDIDATES", (6,))
    monkeypatch.setattr(config, "RATINGS_ALPHA_CANDIDATES", (100,))
    monkeypatch.setattr(config, "PROCESSED_DIR", tmp_path)
    observed = []
    def fake_cache(schedules, **kwargs):
        observed.append(int(schedules["season"].max()))
        return pd.DataFrame()
    monkeypatch.setattr(backtest, "precompute_ratings", fake_cache)
    monkeypatch.setattr(backtest, "build_features", lambda schedules, ratings: schedules)
    def fake_forward(features, seasons):
        assert features["season"].max() == 2022
        assert tuple(seasons) == (2019, 2020, 2021, 2022)
        return pd.DataFrame({
            "projected_margin": [1.0], "actual_margin": [2.0],
            "projected_total": [40.0], "actual_total": [42.0],
        })
    monkeypatch.setattr(backtest, "walk_forward", fake_forward)
    tune_ratings(pd.DataFrame({"season": list(range(2017, 2027))}))
    assert observed == [2022]
