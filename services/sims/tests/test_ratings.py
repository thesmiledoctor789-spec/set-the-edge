"""Offline regression tests: cutoff safety, filters, weighting, and fitted effects."""

import numpy as np
import pandas as pd
import pytest
from pandas.testing import assert_frame_equal

from src import config
from src.data_loader import DataUnavailableError
from src.ratings import (
    _descriptive_stats,
    _fit_split,
    filter_plays,
    get_ratings,
    recency_weights,
)


def play(**changes):
    row = {
        "season": 2026, "week": 1, "game_id": "2026_01_KC_BUF",
        "posteam": "BUF", "defteam": "KC", "home_team": "BUF",
        "away_team": "KC", "play_type": "pass", "qb_kneel": 0,
        "qb_spike": 0, "home_wp": 0.5, "qtr": 1, "epa": 0.2,
        "down": 1, "half_seconds_remaining": 700, "location": "Home",
    }
    return row | changes


@pytest.fixture
def sample():
    rows = []
    for season, weeks in [(2025, [20, 21, 22]), (2026, [1, 2, 3])]:
        for week in weeks:
            for home, away in [("BUF", "KC"), ("PHI", "DAL")]:
                for offense, defense in [(home, away), (away, home)]:
                    for kind, epa in [("pass", 0.3), ("run", -0.1)]:
                        rows.append(play(
                            season=season, week=week,
                            game_id=f"{season}_{week:02}_{away}_{home}",
                            posteam=offense, defteam=defense,
                            home_team=home, away_team=away,
                            play_type=kind, epa=epa + (0.1 if offense == "BUF" else 0),
                        ))
    return pd.DataFrame(rows)


def test_future_and_target_week_cannot_change_any_rating_or_stat(sample):
    before = get_ratings(2026, 3, pbp=sample)
    poisoned = sample.copy()
    future = poisoned["season"].eq(2026) & poisoned["week"].ge(3)
    poisoned.loc[future, "epa"] = 1e9
    poisoned.loc[future, "posteam"] = "INVALID_FUTURE_TEAM"
    # Invalid future rows must be excluded even before schema/team validation.
    poisoned = pd.concat([
        poisoned, pd.DataFrame([play(season=2027, epa=-1e12), play(season=2024, epa=1e12)])
    ], ignore_index=True)
    after = get_ratings(2026, 3, pbp=poisoned)
    assert_frame_equal(before, after, check_exact=True)
    # Removing future data altogether is equivalent to poisoning it.
    cutoff = sample.loc[~(sample["season"].eq(2026) & sample["week"].ge(3))]
    assert_frame_equal(before, get_ratings(2026, 3, pbp=cutoff), check_exact=True)


def test_week_one_uses_only_prior_season(sample):
    table = get_ratings(2026, 1, pbp=sample)
    assert table.attrs["current_season_plays"] == 0
    assert table.attrs["previous_season_plays"] == 24
    assert table["as_of_week"].eq(1).all()
    assert len(table) == 32
    for split in ("overall", "pass", "rush"):
        assert table[f"off_{split}"].mean() == pytest.approx(0, abs=1e-8)
        assert table[f"def_{split}"].mean() == pytest.approx(0, abs=1e-8)


@pytest.mark.parametrize(
    "change",
    [
        {"play_type": "no_play"},
        {"play_type": "punt"},
        {"qb_kneel": 1},
        {"qb_spike": 1},
        {"no_play": 1},
        {"epa": float("nan")},
        {"epa": float("inf")},
        {"qtr": 4, "home_wp": 0.049},
        {"qtr": 4, "home_wp": 0.951},
        {"qtr": 4, "home_wp": float("nan")},
    ],
)
def test_excluded_plays(change):
    assert filter_plays(pd.DataFrame([play(**change)])).empty


@pytest.mark.parametrize("quarter,probability", [(4, 0.05), (4, 0.95), (3, 0.01), (5, 0.99)])
def test_garbage_filter_is_only_fourth_quarter_and_bounds_inclusive(quarter, probability):
    assert len(filter_plays(pd.DataFrame([play(qtr=quarter, home_wp=probability)]))) == 1


def test_recency_half_life_and_prior_discount(monkeypatch):
    monkeypatch.setattr(config, "RECENCY_HALF_LIFE_WEEKS", 6.0)
    data = pd.DataFrame([
        play(week=7), play(week=1),
        play(season=2025, week=22), play(season=2025, week=16),
    ])
    weights = recency_weights(data, 2026, 8)
    assert weights[0] == pytest.approx(1)
    assert weights[1] == pytest.approx(0.5)
    assert weights[2] == pytest.approx(0.3 * 2 ** (-7 / 6))
    assert weights[3] == pytest.approx(weights[2] / 2)
    previous = data.loc[data["season"].eq(2025)]
    assert recency_weights(previous, 2026, 1)[0] == pytest.approx(0.3)


def test_prior_weight_zero_excludes_prior_from_all_metrics(sample, monkeypatch):
    monkeypatch.setattr(config, "PREVIOUS_SEASON_WEIGHT", 0)
    with_prior = get_ratings(2026, 3, pbp=sample)
    current = sample.loc[sample["season"].eq(2026)]
    assert_frame_equal(with_prior, get_ratings(2026, 3, pbp=current), check_exact=True)


def test_team_relocations_are_one_franchise():
    data = pd.DataFrame([play(
        posteam="SD", defteam="OAK", home_team="SD", away_team="OAK"
    )])
    clean = filter_plays(data)
    assert clean.iloc[0]["posteam"] == "LAC"
    assert clean.iloc[0]["defteam"] == "LV"


def test_neutral_situations_success_and_weighted_plays_per_game():
    rows = [
        play(epa=0.1),  # neutral pass
        play(play_type="run", epa=-0.1),  # neutral rush
        play(down=3, epa=0),  # not neutral
        play(half_seconds_remaining=120),  # excluded at the two-minute mark
        play(home_wp=0.9),
        play(week=2, game_id="second", play_type="run", home_wp=0.2),
    ]
    frame = pd.DataFrame(rows)
    frame["weight"] = [1, 1, 1, 1, 1, 0.5]
    stats = _descriptive_stats(frame).loc["BUF"]
    assert stats["success_rate"] == pytest.approx(3.5 / 5.5)
    assert stats["neutral_pass_rate"] == pytest.approx(1 / 2.5)
    assert stats["plays_per_game"] == pytest.approx(5.5 / 1.5)


def test_ridge_separates_offense_defense_and_home(monkeypatch):
    teams = ("BUF", "KC", "PHI", "DAL")
    monkeypatch.setattr(config, "TEAMS", teams)
    monkeypatch.setattr(config, "RIDGE_ALPHA", 0.001)
    offense = dict(zip(teams, [0.15, 0.05, -0.05, -0.15]))
    defense = dict(zip(teams, [-0.12, -0.04, 0.04, 0.12]))
    rows = []
    for repeat in range(20):
        for home in teams:
            for away in teams:
                if home == away:
                    continue
                for attacking, defending in [(home, away), (away, home)]:
                    rows.append(play(
                        posteam=attacking, defteam=defending,
                        home_team=home, away_team=away,
                        epa=0.02 + offense[attacking] + defense[defending]
                        + (0.07 if attacking == home else 0),
                    ) | {"weight": 1.0})
    fitted, diagnostics = _fit_split(pd.DataFrame(rows), "overall")
    for team in teams:
        assert fitted.loc[team, "off_overall"] == pytest.approx(offense[team], abs=1e-5)
        assert fitted.loc[team, "def_overall"] == pytest.approx(defense[team], abs=1e-5)
    assert diagnostics["home_epa_coefficient"] == pytest.approx(0.07, abs=1e-5)
    assert fitted.loc["BUF", "def_overall"] < fitted.loc["DAL", "def_overall"]


def test_neutral_site_has_no_home_indicator():
    frame = pd.DataFrame([
        play(location="Neutral", epa=0.3),
        play(location="Neutral", posteam="KC", defteam="BUF", epa=-0.1),
    ])
    frame["weight"] = 1.0
    _, diagnostics = _fit_split(frame, "overall")
    assert diagnostics["home_epa_coefficient"] == 0


def test_missing_split_is_explicit(sample):
    with pytest.raises(DataUnavailableError, match="rush"):
        get_ratings(2026, 3, pbp=sample.loc[sample["play_type"].eq("pass")])


def test_no_pre_cutoff_data_is_explicit():
    with pytest.raises(DataUnavailableError, match="No qualifying"):
        get_ratings(2016, 1, pbp=pd.DataFrame([play(season=2016)]))


@pytest.mark.parametrize("week", [0, 24, 2.5, True])
def test_invalid_week_rejected(sample, week):
    with pytest.raises(ValueError, match="Week"):
        get_ratings(2026, week, pbp=sample)
