"""Synthetic, no-network safety/structure tests for empirical team simulation."""

import numpy as np
import pandas as pd
import pytest

from src import config
from src.simulation import residual_pool, simulate_game, summarize, validation_tables
from src.team_stats import INPUTS, PBP_COLUMNS, STATS, actual_team_stats, fit_stat_heads


def fixture():
    game = dict(game_id="2026_08_CAR_GB", season=2026, week=8, home_team="GB", away_team="CAR")
    teams = pd.DataFrame([
        dict(side=side, team=team, projected_points=score, qb_name=side + " QB",
             **{f"predicted_{stat}": (180. if stat.endswith("yards") else 15.) for stat in STATS},
             **{stat: (score if stat == "points" else 15.) for stat in STATS})
        for side, team, score in (("home", "GB", 24.3), ("away", "CAR", 18.7))
    ])
    rng = np.random.default_rng(31)
    pool = rng.normal(0, 3, (300, 2 * len(STATS)))
    pool -= pool.mean(axis=0)
    return game, teams, pool


def test_reproducibility_counts_score_means_and_relationships():
    game, teams, pool = fixture()
    a = simulate_game(game, teams, pool)
    b = simulate_game(game, teams, pool)
    pd.testing.assert_frame_equal(a, b)
    assert len(a) == 10_000
    for side in ("home", "away"):
        score = teams.loc[teams.side.eq(side), "projected_points"].iloc[0]
        assert abs(a[side + "_points"].mean() - score) <= .0001
        assert (a[side + "_offensive_plays"] == a[side + "_pass_attempts"] +
                a[side + "_sacks"] + a[side + "_rush_attempts"]).all()
        assert a[side + "_passing_tds"].le(a[side + "_pass_attempts"]).all()
        assert a[side + "_rushing_tds"].le(a[side + "_rush_attempts"]).all()
        assert a[side + "_interceptions"].le(a[side + "_pass_attempts"]).all()
        assert a[side + "_points"].ge(0).all()


def test_one_paired_game_is_sampled_for_both_opponents_and_stats():
    game, teams, _ = fixture()
    pool = np.zeros((2, len(STATS) * 2))
    pool[0, :] = -5
    pool[1, :] = 5
    data = simulate_game(game, teams, pool)
    assert data.home_passing_yards.eq(data.away_passing_yards).all()
    assert set(data.home_passing_yards) == {175, 185}


def test_residual_bank_excludes_same_and_future_seasons():
    names = [f"{side}_{stat}" for side in ("home", "away") for stat in STATS]
    pairs = pd.DataFrame([{**dict.fromkeys(names, float(i)), "season": year, "game_id": str(i)}
                          for i, year in enumerate([2024] * 120 + [2025] * 120 + [2026] * 120)])
    selected, pool = residual_pool(pairs, 2025)
    assert set(selected.season) == {2024}
    np.testing.assert_allclose(pool.mean(axis=0), 0, atol=1e-12)
    expected = pairs.loc[pairs.season.eq(2024), names].to_numpy()
    np.testing.assert_allclose(np.cov(pool, rowvar=False), np.cov(expected, rowvar=False))


def test_summary_has_every_stat_distribution_and_market_probabilities():
    game, teams, pool = fixture()
    game.update(consensus_spread=3., consensus_total=43.)
    draws = simulate_game(game, teams, pool)
    summary = summarize(game, teams, draws)
    for side in ("home", "away"):
        for stat in STATS:
            assert all(side + "_" + stat + "_" + q in summary for q in ("mean", "median", "p10", "p90"))
    assert 0 <= summary["home_cover_probability"] <= 1
    metrics, calibration = validation_tables(pd.DataFrame([summary]))
    assert len(metrics) == 22
    assert set(metrics.team_stat) == set(STATS)
    assert calibration.games.sum() == 2


def test_missing_lines_are_explicit_not_fabricated():
    game, teams, pool = fixture()
    summary = summarize(game, teams, simulate_game(game, teams, pool))
    assert np.isnan(summary["consensus_spread"])
    assert np.isnan(summary["home_cover_probability"])
    assert np.isnan(summary["over_probability"])


def test_stat_targets_exclude_sacks_from_attempts_and_normalize_old_franchises():
    schedule = pd.DataFrame([dict(game_id="g", season=2016, week=1, game_type="REG",
                                  home_team="SD", away_team="OAK", home_score=24, away_score=20)])
    plays = []
    for team in ("SD", "OAK"):
        for sack in (0, 1):
            row = {col: 0 for col in PBP_COLUMNS}
            row.update(game_id="g", posteam=team, sack=sack, pass_attempt=1,
                       passing_yards=0 if sack else 12, field_goal_result=None)
            plays.append(row)
    actual = actual_team_stats(pd.DataFrame(plays), schedule)
    assert set(actual.team) == {"LAC", "LV"}
    assert actual.pass_attempts.eq(1).all() and actual.sacks.eq(1).all()
    assert actual.offensive_plays.eq(2).all() and actual.passing_yards.eq(12).all()


def test_stat_fit_cannot_use_heldout_outcomes(monkeypatch):
    monkeypatch.setattr(config, "SIMULATION_MIN_TRAINING_TEAM_GAMES", 5)
    train = pd.DataFrame([{**dict.fromkeys(INPUTS, float(i)), **dict.fromkeys(STATS, float(i))}
                          for i in range(20)])
    test = pd.DataFrame([{**dict.fromkeys(INPUTS, 21.), **dict.fromkeys(STATS, 999.)}])
    original = fit_stat_heads(train, test)
    changed = fit_stat_heads(train, test.assign(**dict.fromkeys(STATS, -999.)))
    for stat in STATS:
        np.testing.assert_array_equal(original["predicted_" + stat].to_numpy(),
                                      changed["predicted_" + stat].to_numpy())


def test_invalid_simulation_count_rejected():
    game, teams, pool = fixture()
    with pytest.raises(ValueError, match="positive"):
        simulate_game(game, teams, pool, draws=0)


def test_mnf_watcher_rechecks_qbs_then_simulates_without_locking(monkeypatch):
    from types import SimpleNamespace
    from src import player_project, simulate, watch_week8
    calls = []
    monkeypatch.setattr(watch_week8, "load_dataset",
                        lambda name, *a, **k: SimpleNamespace(to_pandas=lambda: pd.DataFrame(columns=[
                            "week", "team", "offense_pct", "defense_pct", "home_team", "away_team",
                            "home_score", "away_score"])))
    monkeypatch.setattr(watch_week8, "prior_week_errors", lambda *a: [])
    monkeypatch.setattr(watch_week8, "lock_main", lambda args: calls.append(args) or 0)
    monkeypatch.setattr(simulate, "main", lambda args: calls.append(args) or 0)
    monkeypatch.setattr(watch_week8, "require_prior_player_week", lambda *args, **kwargs: None)
    monkeypatch.setattr(player_project, "main", lambda args: calls.append(args) or 0)
    assert watch_week8.watch(timeout_hours=.01) == 0
    assert len(calls) == 3
    assert "--preview" in calls[0]
    assert calls[1] == ["--season", "2026", "--week", "8"]
    assert calls[2] == calls[1]
