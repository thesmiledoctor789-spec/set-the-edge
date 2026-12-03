"""QB cutoff, pooling, team context, and starter overrides, without network."""

import json

import numpy as np
import pandas as pd
import pytest
from pandas.testing import assert_frame_equal

from src import config
from src.qb_features import add_qb_features, load_overrides
from src.qb_ratings import get_qb_ratings, prepare_dropbacks, qb_weights


def dropback(**updates):
    return {
        "season": 2016, "week": 17, "game_id": "2016_17_KC_BUF",
        "posteam": "BUF", "defteam": "KC", "home_team": "BUF", "away_team": "KC",
        "play_type": "pass", "qb_kneel": 0, "qb_spike": 0, "home_wp": 0.5,
        "qtr": 2, "epa": 0.3, "down": 1, "half_seconds_remaining": 700,
        "location": "Home", "qb_dropback": 1, "qb_scramble": 0,
        "passer_player_id": "Q1", "passer_player_name": "S.One",
        "rusher_player_id": None, "rusher_player_name": None, "game_date": "2017-01-01",
    } | updates


@pytest.fixture
def qb_data(monkeypatch):
    monkeypatch.setattr(config, "TEAMS", ("BUF", "KC"))
    monkeypatch.setattr(config, "QB_MIN_WEIGHTED_DROPBACKS", 5.0)
    monkeypatch.setattr(config, "QB_RIDGE_ALPHA", 1.0)
    rows = [dropback() for _ in range(10)]
    rows += [dropback(
        posteam="KC", defteam="BUF", passer_player_id="Q3",
        passer_player_name="T.Three", epa=0.1,
    ) for _ in range(10)]
    rows += [dropback(
        season=2017, week=1, game_id="2017_01_KC_BUF", game_date="2017-09-10",
    ) for _ in range(2)]
    rows += [dropback(
        season=2017, week=1, game_id="2017_01_KC_BUF", game_date="2017-09-10",
        passer_player_id="Q2", passer_player_name="B.Two", epa=-0.6,
        qtr=4 if index else 2, home_wp=0.99 if index else 0.5,
    ) for index in range(3)]
    rows += [dropback(
        season=2017, week=1, game_id="2017_01_KC_BUF", game_date="2017-09-10",
        posteam="KC", defteam="BUF", passer_player_id="Q3", passer_player_name="T.Three",
    ) for _ in range(5)]
    schedules = pd.DataFrame([
        {"season": 2016, "week": 17, "gameday": "2017-01-01"},
        {"season": 2017, "week": 1, "gameday": "2017-09-10"},
        {"season": 2017, "week": 2, "gameday": "2017-09-17"},
    ])
    schedules["home_qb_id"], schedules["home_qb_name"] = "Q1", "Starter One"
    schedules["away_qb_id"], schedules["away_qb_name"] = "Q3", "Third Three"
    return pd.DataFrame(rows), schedules


def test_qb_cutoff_excludes_target_future_and_future_names(qb_data):
    pbp, schedules = qb_data
    before = get_qb_ratings(2017, 2, pbp=pbp, schedules=schedules)
    before_context = before.attrs.pop("team_context")
    future = dropback(season=2017, week=2, game_date="2017-09-17",
                      passer_player_id="FUTURE", epa=1e12, posteam="INVALID")
    after = get_qb_ratings(2017, 2, pbp=pd.concat([pbp, pd.DataFrame([future])]),
                           schedules=schedules)
    after_context = after.attrs.pop("team_context")
    assert_frame_equal(before, after, check_exact=True)
    assert_frame_equal(before_context, after_context, check_exact=True)


def test_low_samples_share_learned_replacement_and_default_uses_all_dropbacks(qb_data):
    pbp, schedules = qb_data
    ratings = get_qb_ratings(2017, 2, pbp=pbp, schedules=schedules)
    context = ratings.attrs.pop("team_context").set_index("team")
    table = ratings.set_index("qb_id")
    assert table.loc["Q2", "pooled"]
    assert not table.loc["Q1", "pooled"]
    assert table.loc["Q2", "qb_rating"] == table.loc[config.QB_REPLACEMENT_ID, "qb_rating"]
    assert table.loc[config.QB_REPLACEMENT_ID, "qb_rating"] < 0
    # Q2 has only one quality-filtered play but three raw dropbacks vs Q1's two.
    assert context.loc["BUF", "assumed_qb_id"] == "Q2"
    window = prepare_dropbacks(pbp)
    from src.ratings import recency_weights
    window["weight"] = recency_weights(window, 2017, 2)
    buf = window.loc[window["posteam"].eq("BUF")]
    expected = np.average(buf["qb_id"].map(table["qb_rating"]), weights=buf["weight"])
    assert context.loc["BUF", "team_qb_average"] == pytest.approx(expected)


def test_scramble_identifies_rusher_and_non_dropback_is_removed():
    raw = pd.DataFrame([
        dropback(qb_scramble=1, play_type="run", passer_player_id=None,
                 passer_player_name=None, rusher_player_id="SCRAMBLER", rusher_player_name="Scramble QB"),
        dropback(qb_dropback=0),
    ])
    prepared = prepare_dropbacks(raw)
    assert prepared["qb_id"].tolist() == ["SCRAMBLER"]


def test_qb_calendar_decay_has_no_boundary_reset():
    data = pd.DataFrame({"game_date": pd.to_datetime(["2024-09-01", "2025-09-01"])})
    weights = qb_weights(data, pd.Timestamp("2025-09-01"))
    assert weights[0] == pytest.approx(2 ** (-365 / (1.5 * 365.25)))
    assert weights[1] == 1


def test_qb_carries_across_team_change(qb_data):
    pbp, schedules = qb_data
    current = pbp["season"].eq(2017) & pbp["passer_player_id"].eq("Q1")
    pbp.loc[current, ["posteam", "defteam"]] = ["KC", "BUF"]
    ratings = get_qb_ratings(2017, 2, pbp=pbp, schedules=schedules)
    table = ratings.set_index("qb_id")
    assert table.loc["Q1", "raw_dropbacks"] == 12
    assert table.loc["Q1", "weighted_dropbacks"] > 5


def test_qb_graduates_only_from_pre_week_weighted_history(qb_data, monkeypatch):
    pbp, schedules = qb_data
    monkeypatch.setattr(config, "QB_MIN_WEIGHTED_DROPBACKS", 1.0)
    # One quality Q2 dropback has decayed just below one at the as-of date.
    low = get_qb_ratings(2017, 2, pbp=pbp, schedules=schedules).set_index("qb_id")
    assert low.loc["Q2", "pooled"]
    more = pd.DataFrame([dropback(
        season=2017, week=1, game_date="2017-09-10", game_id="2017_01_KC_BUF",
        passer_player_id="Q2", passer_player_name="B.Two",
    )])
    high = get_qb_ratings(2017, 2, pbp=pd.concat([pbp, more]), schedules=schedules).set_index("qb_id")
    assert not high.loc["Q2", "pooled"]


def snapshot(qb_data):
    pbp, schedules = qb_data
    ratings = get_qb_ratings(2017, 2, pbp=pbp, schedules=schedules)
    context = ratings.attrs.pop("team_context")
    return pd.concat([ratings, context], ignore_index=True)


def games():
    return pd.DataFrame([{
        "game_id": "2017_02_KC_BUF", "season": 2017, "week": 2,
        "home_team": "BUF", "away_team": "KC", "completed": False,
        "home_qb_id": "FUTURE_ROOKIE", "home_qb_name": "Future Known Starter",
        "away_qb_id": "Q3", "away_qb_name": "Third Three",
    }])


def test_upcoming_ignores_schedule_starter_and_honors_known_override(qb_data):
    data = snapshot(qb_data)
    default = add_qb_features(games(), data)
    assert default.iloc[0]["home_starter_qb_id"] == "Q2"
    override = pd.DataFrame([{"season": 2017, "week": 2, "team": "BUF", "qb_name": "Starter One"}])
    changed = add_qb_features(games(), data, override)
    assert changed.iloc[0]["home_starter_qb_id"] == "Q1"
    assert changed.iloc[0]["home_qb_source"] == "override"
    assert changed.iloc[0]["home_qb_delta"] != default.iloc[0]["home_qb_delta"]


def test_roster_id_disambiguates_duplicate_qb_names_without_changing_default(qb_data):
    data = snapshot(qb_data)
    one = data.loc[data.row_type.eq("qb") & data.qb_id.eq("Q1")].copy()
    other = data.loc[data.row_type.eq("qb") & data.qb_id.eq("Q2")].copy()
    assert len(one) == len(other) == 1
    import json
    other["qb_aliases"] = [json.dumps(["Starter One"])]
    data.loc[other.index, "qb_aliases"] = other.qb_aliases
    override = pd.DataFrame([{"season": 2017, "week": 2, "team": "BUF", "qb_name": "Starter One"}])
    with pytest.raises(ValueError, match="Ambiguous"):
        add_qb_features(games(), data, override)
    selected = add_qb_features(games(), data, override, override_ids={"BUF": "Q1"}).iloc[0]
    assert selected.home_starter_qb_id == "Q1"
    assert selected.home_qb_source == "override"


def test_completed_starter_and_unseen_override_use_replacement_not_zero(qb_data):
    data = snapshot(qb_data)
    completed = games()
    completed["completed"] = True
    result = add_qb_features(completed, data).iloc[0]
    replacement = data.loc[data["qb_id"].eq(config.QB_REPLACEMENT_ID), "qb_rating"].iloc[0]
    assert result["home_starter_qb_id"] == "FUTURE_ROOKIE"
    assert result["home_starter_qb_rating"] == replacement
    override = pd.DataFrame([{"season": 2017, "week": 2, "team": "BUF", "qb_name": "Brand New Rookie"}])
    upcoming = add_qb_features(games(), data, override).iloc[0]
    assert upcoming["home_starter_qb_rating"] == replacement
    assert upcoming["home_qb_source"] == "override (unseen name: replacement)"
    assert upcoming["home_starter_qb_name"] == "Brand New Rookie"


def test_bad_override_duplicates_fail_explicitly(tmp_path):
    path = tmp_path / "qb.csv"
    path.write_text("season,week,team,qb_name\n2026,7,PHI,Jalen Hurts\n2026,7,PHI,Jalen Hurts\n")
    with pytest.raises(ValueError, match="Duplicate"):
        load_overrides(path)


def test_qb_cache_computes_only_missing_pairs(qb_data, tmp_path, monkeypatch):
    from src import qb_cache
    pbp, schedules = qb_data
    schedules = schedules.copy()
    schedules["game_type"] = "REG"
    reads = []
    def loader(season):
        reads.append(season)
        return pbp.loc[pbp["season"].eq(season)].copy()
    monkeypatch.setattr(qb_cache, "load_qb_pbp", loader)
    path = tmp_path / "qb.parquet"
    first = qb_cache.precompute_qb_ratings(schedules, end_season=2017, path=path, verbose=False)
    assert reads == [2016, 2017]
    reads.clear()
    second = qb_cache.precompute_qb_ratings(schedules, end_season=2017, path=path, verbose=False)
    assert reads == []
    assert_frame_equal(first, second)
    monkeypatch.setattr(config, "QB_RIDGE_ALPHA", 2.0)
    with pytest.raises(ValueError, match="Incompatible"):
        qb_cache.precompute_qb_ratings(schedules, end_season=2017, path=path, verbose=False)


def test_missing_completed_starter_fails_instead_of_guessing(qb_data):
    frame = games()
    frame["completed"], frame["home_qb_id"] = True, None
    from src.data_loader import DataUnavailableError
    with pytest.raises(DataUnavailableError, match="missing home starting QB"):
        add_qb_features(frame, snapshot(qb_data))


def test_pre_week_ignores_actual_starters_even_for_completed_games(qb_data):
    frame = games()
    frame["completed"] = True
    data = snapshot(qb_data)
    actual = add_qb_features(frame, data)
    early = add_qb_features(frame, data, qb_mode="pre_week")
    assert actual.iloc[0]["home_starter_qb_id"] == "FUTURE_ROOKIE"
    assert early.iloc[0]["home_starter_qb_id"] == "Q2"
    frame["home_qb_id"], frame["home_qb_name"] = "FUTURE_CHANGED", "Hindsight"
    changed = add_qb_features(frame, data, qb_mode="pre_week")
    for field in ("home_qb_delta", "away_qb_delta", "home_starter_qb_id", "away_starter_qb_id"):
        assert early.iloc[0][field] == changed.iloc[0][field]


def test_pre_week_rejects_today_overrides(qb_data):
    overrides = pd.DataFrame([{"season": 2017, "week": 2, "team": "BUF", "qb_name": "Starter One"}])
    with pytest.raises(ValueError, match="present-day"):
        add_qb_features(games(), snapshot(qb_data), overrides, qb_mode="pre_week")
