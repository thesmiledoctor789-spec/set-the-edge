"""Fix-round safeguards: no outcome selection, as-of calibration and exact QB splits."""

import numpy as np
import pandas as pd
import pytest

from src.player_sim import PLAYER_STATS, allocate, multinomial_rows
from src.player_usage import COUNTS, assign_roles
from src.player_validate import ACTUAL, evaluation_rows, metric_tables
from tests.test_player_layer import players, team_draws


def qb_players():
    p = players().assign(depth_rank=1., attempts=10., is_starting_qb=lambda d: d.position.eq("QB"))
    backup = p.iloc[[0]].copy().assign(player_id="backup", player_name="Backup", depth_rank=2., is_starting_qb=False)
    for col in ("target_share", "carry_share", "red_zone_target_share", "red_zone_carry_share", "goal_line_carry_share"):
        backup[col] = 0.
    return pd.concat([p, backup], ignore_index=True)


@pytest.mark.parametrize("probability", [0., .5, 1.])
def test_early_exit_conserves_all_ledgers_and_respects_capacities(probability):
    p = qb_players()
    baseline = allocate(team_draws(), p)
    draws = allocate(team_draws(), p, qb_exit=dict(full_game_probability=probability, exit_fractions=[.5]))
    for stat in PLAYER_STATS:
        np.testing.assert_array_equal(draws[stat].sum(axis=1), baseline[stat].sum(axis=1))
    assert (draws["completions"] + draws["ints"] <= draws["pass_attempts"]).all()
    assert (draws["pass_tds"] <= draws["completions"]).all()
    assert (draws["rush_tds"] <= draws["rush_attempts"]).all()
    assert (draws["pass_yards"][draws["completions"] == 0] == 0).all()
    if probability == 1:
        assert all((values[:, -1] == 0).all() for values in draws.values())
    else:
        assert draws["pass_attempts"][:, -1].sum() > 0


def test_missing_backup_is_explicit_not_a_silent_full_game_assumption():
    p = qb_players()
    p.loc[p.player_id.eq("backup"), "is_out"] = True
    with pytest.raises(ValueError, match="backup QB"):
        allocate(team_draws(), p, qb_exit=dict(full_game_probability=.9, exit_fractions=[.5]))


def test_zero_offense_with_exit_is_valid():
    t = team_draws()
    t.loc[:, :] = 0
    draws = allocate(t, qb_players(), qb_exit=dict(full_game_probability=0., exit_fractions=[.2]))
    assert all((values == 0).all() for values in draws.values())


def test_role_specific_dispersion_preserves_expected_shares():
    n = 70000
    expected = np.array([.4, .3, .2, .1, 0.])
    result = multinomial_rows(np.full(n, 20), expected, np.random.default_rng(17),
                              concentration=np.array([2., 80., 5., 40., 10.]))
    np.testing.assert_allclose(result.mean(axis=0)/20, expected, atol=.008)
    assert (result.sum(axis=1) == 20).all()
    assert (result[:, -1] == 0).all()


def test_fine_roles_and_committee_detection(monkeypatch):
    from src import config
    p = pd.DataFrame([dict(season=2023, week=4, team="GB", player_id=str(i), position="WR",
                           depth_rank=1, target_share=share, carry_share=0.)
                       for i, share in enumerate([.3, .25, .15, .1, .05])])
    rb = pd.DataFrame([dict(season=2023, week=4, team="GB", player_id="rb"+str(i), position="RB",
                            depth_rank=i+1, target_share=.05, carry_share=share)
                        for i, share in enumerate([.42, .37, .04])])
    r = assign_roles(pd.concat([p, rb], ignore_index=True))
    assert r.loc[r.position.eq("WR"), "role"].tolist() == ["WR1", "WR2", "WR3", "WR4+", "WR4+"]
    assert r.loc[r.position.eq("RB"), "role"].tolist() == ["RBcommittee", "RBcommittee", "RB3+"]
    monkeypatch.setattr(config, "PLAYER_COMMITTEE_SHARE_GAP", .01)
    assert assign_roles(rb).role.tolist() == ["RB1", "RB2", "RB3+"]


def test_pre_game_selection_and_bias_do_not_depend_on_actual_snaps():
    actual = pd.DataFrame([dict.fromkeys(COUNTS, 0.) for _ in range(2)])
    actual["player_id"], actual["role"], actual["snap_share"] = ["a", "b"], ["WR3", "WR3"], [0., .9]
    actual.loc[1, "receiving_yards"] = 40.
    forecast = pd.DataFrame(dict(player_id=["a", "b"], role=["WR3", "WR3"],
        meaningful_pre_game=[True, False], projected_snap_share=[.6, .1], projected_usage=[3., .2]))
    for stat in PLAYER_STATS:
        for suffix in ("_median", "_p10", "_p90"):
            forecast[stat+suffix] = 0.
    forecast["receiving_yards_median"] = [30., 20.]
    baseline = pd.DataFrame(0., index=["a", "b"], columns=list(dict.fromkeys(ACTUAL.values())))
    rows = evaluation_rows(actual, forecast, baseline, baseline, season=2024, week=1, team="GB", game_id="test")
    result = metric_tables(rows)
    yard = result.loc[result.stat.eq("receiving_yards") & result.season.eq("2024")]
    assert yard.loc[yard.selection.eq("pre_game"), "median_bias"].iloc[0] == 30.
    assert yard.loc[yard.selection.eq("actual_snaps"), "median_bias"].iloc[0] == -20.
    actual["snap_share"] = [.9, 0.]
    changed = evaluation_rows(actual, forecast, baseline, baseline, season=2024, week=1, team="GB", game_id="test")
    assert changed.loc[changed.meaningful_pre_game, "player_id"].tolist() == ["a"]


def test_qb_exit_estimator_excludes_target_and_later_seasons(tmp_path, monkeypatch):
    from src import qb_exit, config
    path = tmp_path / "spells.csv"
    pd.DataFrame(dict(season=[2017, 2017, 2023, 2024], full_game=[True, False, True, False],
                      starter_fraction=[1., .5, 1., .1])).to_csv(path, index=False)
    monkeypatch.setattr(qb_exit, "PATH", path)
    monkeypatch.setattr(config, "PROCESSED_DIR", tmp_path)
    qb_exit.exit_model.cache_clear()
    try:
        m = qb_exit.exit_model(2022)
        assert m["full_game_probability"] == .5
        assert m["training_seasons"] == [2017]
        assert qb_exit.exit_model(2024)["starter_games"] == 3
    finally:
        qb_exit.exit_model.cache_clear()
