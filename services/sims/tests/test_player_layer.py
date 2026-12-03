"""No-network tests for availability, no leakage, role defense and conservation."""

from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from src import config
from src.features import MODEL_FEATURES, QB_NUMERIC_FEATURES
from src.game_model import fit_models, predict_games
from src.player_availability import ALLOC_SHARES, availability, load_player_overrides, redistribute
from src.player_efficiency import PlayerEfficiency
from src.player_sim import allocate, integer_yards, multinomial_rows
from src.player_usage import COUNTS, EXTRA, SHARES, PlayerData


def players():
    rows = []
    for i, (position, role, target, carry) in enumerate([
        ("QB", "QB", 0., .1), ("WR", "WR1", .5, .0), ("WR", "WR2", .3, .1), ("RB", "RB1", .2, .8),
    ]):
        rows.append(dict(
            season=2026, week=8, team="GB", player_id=str(i), player_name=f"Player {i}",
            position=position, role=role, is_out=False, target_share=target, carry_share=carry,
            red_zone_target_share=target, red_zone_carry_share=carry, goal_line_carry_share=carry,
            catch_rate=.65, yards_per_reception=12., yards_per_carry=4.5, scramble_rate=.04,
            designed_run_share=.03, snap_share=.8, availability_source="fixture", injury_report_week=7,
        ))
    return pd.DataFrame(rows)


def team_draws(n=1000):
    return pd.DataFrame(dict(pass_attempts=[30] * n, sacks=[2] * n, rush_attempts=[25] * n,
                             passing_yards=[225] * n, rushing_yards=[100] * n, passing_tds=[2] * n,
                             rushing_tds=[1] * n, interceptions=[1] * n))


def test_all_player_stats_conserve_exactly_per_draw_and_catches_bound_tds():
    team = team_draws()
    output = allocate(team, players())
    expected = dict(targets=30, pass_attempts=30, pass_yards=225, receiving_yards=225,
                    pass_tds=2, receiving_tds=2, rush_attempts=25, rush_yards=100, rush_tds=1, ints=1)
    for stat, total in expected.items():
        assert (output[stat].sum(axis=1) == total).all()
    assert (output["receptions"] <= output["targets"]).all()
    assert (output["receiving_tds"] <= output["receptions"]).all()
    assert (output["rush_tds"] <= output["rush_attempts"]).all()
    assert (output["completions"].sum(axis=1) == output["receptions"].sum(axis=1)).all()
    assert (output["completions"].sum(axis=1) + output["ints"].sum(axis=1) <= 30).all()


def test_out_player_zero_and_override_position_first_redistribution():
    p = players()
    p.loc[1, "is_out"] = True
    available, moves = redistribute(p)
    assert available.loc[1, "target_share"] == 0.
    assert available.loc[2, "target_share"] == pytest.approx(.7)
    assert available.loc[3, "target_share"] == pytest.approx(.3)
    result = allocate(team_draws(), available)
    assert all((v[:, 1] == 0).all() for v in result.values())
    assert not moves.empty


def test_zero_share_override_cannot_receive_displaced_volume():
    p = players()
    p["share_multiplier"] = 1.
    p.loc[1, "is_out"] = True
    p.loc[2, "share_multiplier"] = 0.
    p.loc[2, list(ALLOC_SHARES)] = 0.
    available, _ = redistribute(p)
    assert (available.loc[2, list(ALLOC_SHARES)] == 0).all()


def test_player_source_gate_waits_for_both_teams(monkeypatch):
    from src import player_data
    from src.data_loader import DataUnavailableError
    schedule = pd.DataFrame([dict(week=7, game_type="REG", home_team="GB", away_team="CHI",
                                   home_score=20., away_score=17.)])
    stats = pd.DataFrame([dict(week=7, season_type="REG", team="GB", targets=10, carries=10, attempts=10)])
    frames = {"schedules": schedule, "player_stats": stats}
    monkeypatch.setattr(player_data, "load_dataset", lambda dataset, *args, **kwargs:
                        SimpleNamespace(to_pandas=lambda: frames[dataset]))
    with pytest.raises(DataUnavailableError, match="CHI"):
        player_data.require_prior_player_week(2026, 8)
    frames["player_stats"] = pd.concat([stats, stats.assign(team="CHI")])
    player_data.require_prior_player_week(2026, 8)
    frames["schedules"] = schedule.assign(home_score=np.nan)
    with pytest.raises(DataUnavailableError, match="not final"):
        player_data.require_prior_player_week(2026, 8)


def test_scramble_without_passer_id_still_counts_a_qb_dropback(monkeypatch):
    from src import player_usage
    pbp = pd.DataFrame([dict(game_id="2017_01_CHI_GB", week=1, season_type="REG", posteam="GB",
                             receiver_player_id=None, rusher_player_id="qb", passer_player_id=None,
                             qb_scramble=1., qb_kneel=0., rush_attempt=1., pass_attempt=0., sack=0.,
                             yardline_100=15., two_point_attempt=0., rushing_yards=7.,
                             down=2,ydstogo=10,half_seconds_remaining=500,play_type="run")])
    monkeypatch.setattr(player_usage.pd, "read_parquet", lambda *args, **kwargs: pbp.copy())
    result = player_usage._pbp_usage(2017)
    assert result.loc[result.player_id.eq("qb"), "dropbacks"].sum() == 1.


def test_reproducible_and_nonzero_dirichlet_extra_variance():
    p = players()
    a, b = allocate(team_draws(), p), allocate(team_draws(), p)
    for key in a:
        np.testing.assert_array_equal(a[key], b[key])
    rng = np.random.default_rng(1)
    samples = multinomial_rows(np.full(10000, 30), [.5, .5, 0], rng, concentration=10)
    assert samples[:, 0].var() > 30 * .5 * .5
    assert (samples.sum(axis=1) == 30).all()
    assert (samples[:, 2] == 0).all()


def test_signed_integer_yards_and_zero_events():
    totals = np.array([10, -10, 0, 13])
    result = integer_yards(totals, np.array([[1., 2., 3.]] * 4))
    np.testing.assert_array_equal(result.sum(axis=1), totals)
    team = team_draws().assign(**{col: 0 for col in team_draws().columns})
    result = allocate(team, players())
    assert all((values == 0).all() for values in result.values())


def test_backup_qb_has_zero_stats_without_disappearing():
    p = players()
    p["is_starting_qb"] = p.position.eq("QB")
    backup = p.iloc[0].copy()
    backup["is_starting_qb"], backup["player_id"] = False, "backup"
    for share in ALLOC_SHARES:
        backup[share] = 0.
    p = pd.concat([p, backup.to_frame().T], ignore_index=True)
    p["is_out"] = p.is_out.astype(bool)
    result = allocate(team_draws(), p)
    assert all((values[:, -1] == 0).all() for values in result.values())


def test_overrides_win_and_questionable_default_and_no_future_report(tmp_path, monkeypatch):
    p = players()
    p["status"] = "ACT"
    injuries = pd.DataFrame([
        dict(season=2026, week=7, team="GB", gsis_id="1", report_status="Out"),
        dict(season=2026, week=7, team="GB", gsis_id="2", report_status="Questionable"),
        dict(season=2026, week=9, team="GB", gsis_id="3", report_status="Out"),
    ])
    data = SimpleNamespace(injuries=injuries, rosters=p.assign(week=7))
    path = tmp_path / "overrides.csv"
    path.write_text("season,week,team,player_name,status,share_multiplier\n2026,8,GB,Player 1,in,2\n")
    result = availability(p, data, 2026, 8, overrides=load_player_overrides(path))
    assert not result.is_out.any()
    assert result.loc[1, "target_share"] == 1.
    monkeypatch.setattr(config, "PLAYER_QUESTIONABLE_PLAYS", False)
    assert availability(p, data, 2026, 8).loc[2, "is_out"]


def test_same_week_unstamped_injuries_are_not_historical_forecast_inputs():
    p = players().assign(status="ACT")
    injuries = pd.DataFrame([dict(season=2026, week=8, team="GB", gsis_id="1", report_status="Out")])
    data = SimpleNamespace(injuries=injuries, rosters=p.assign(week=7))
    assert not availability(p, data, 2026, 8, historical=True).is_out.any()
    assert availability(p, data, 2026, 8, historical=False).loc[1, "is_out"]


def test_role_defense_uses_prior_weeks_only_and_keeps_roles_separate():
    instance = PlayerEfficiency.__new__(PlayerEfficiency)
    instance.defense_cache = {}
    instance.prior_cache = {2026: pd.DataFrame([
        dict(role=role, catch_rate=.65, yards_per_target=7.5, yards_per_carry=4.3)
        for role in ("WR1", "WR2", "WR3/slot", "TE1", "TE2", "RB1", "RB2", "QB", "OTHER")
    ]).set_index("role")}
    instance.history = pd.DataFrame([
        dict(season=2026, week=1, tick=181, opponent_team="GB", defense_role="WR1",
             targets=20., carries=1., catch_residual=-5., receiving_residual=-100., rush_residual=-2.),
        dict(season=2026, week=1, tick=181, opponent_team="GB", defense_role="WR2",
             targets=20., carries=1., catch_residual=5., receiving_residual=100., rush_residual=2.),
        dict(season=2026, week=3, tick=183, opponent_team="GB", defense_role="WR1",
             targets=1000., carries=1., catch_residual=999., receiving_residual=9999., rush_residual=0.),
    ])
    defense, _ = instance.defense(2026, 3)
    indexed = defense.set_index("defense_role")
    assert indexed.loc["WR1", "catch_delta"] < 0 < indexed.loc["WR2", "catch_delta"]
    assert indexed.loc["WR1", "targets"] < 21
    assert indexed.loc["WR1", "opponent_adjusted_catch_rate_allowed"] < .65


def test_recent_margin_fit_excludes_target_season_and_updates_home_intercept():
    rows = []
    for year in range(2017, 2027):
        for i in range(4):
            row = dict.fromkeys(MODEL_FEATURES + QB_NUMERIC_FEATURES, 0.)
            row.update(season=year, week=3, roof="outdoors", eligible=True, ratings_available=True,
                       qb_available=True, actual_margin=7. if year < 2021 else 1., actual_total=44.,
                       spread_line=0., total_line=44.)
            rows.append(row)
    f = pd.DataFrame(rows)
    recent = fit_models(f, 2026, include_qb=True, margin_half_life_seasons=2.)
    uniform = fit_models(f, 2026, include_qb=True, margin_half_life_seasons=0.)
    target = f.loc[f.season.eq(2026)]
    assert predict_games(recent, target).projected_margin.mean() < predict_games(uniform, target).projected_margin.mean()
    changed = f.copy()
    changed.loc[changed.season.eq(2026), ["actual_margin", "actual_total"]] = 1e6
    other = fit_models(changed, 2026, include_qb=True)
    np.testing.assert_allclose(predict_games(other, target).projected_margin, predict_games(recent, target).projected_margin)
    assert max(recent.training_seasons) == 2025


def test_snapshot_ignores_target_outcomes_and_postgame_depth_capture():
    fields = set(COUNTS) | set(EXTRA) | {d for _, d in SHARES.values()}
    h = pd.DataFrame([{**dict.fromkeys(fields, 0.), "season": 2026, "week": 1, "tick": 181,
                       "player_id": "p", "team": "GB", "position": "WR", "role": "WR1", "snap_share": .8,
                       "targets": 8., "team_targets": 30.}])
    roster = pd.DataFrame([dict(season=2026, week=2, team="GB", player_id="p",
                                player_name="Player", position="WR", status="ACT")])
    depth = pd.DataFrame([dict(season=2026, team="GB", team_code="GB", dt="2027-03-01T00:00:00Z",
                               _captured=pd.Timestamp("2027-03-01T00:00:00Z"), gsis_id="p", pos_rank=1)])
    d = PlayerData(h, roster, depth, pd.DataFrame())
    first = d.snapshot(2026, 2, "GB", "2026-09-20T10:00Z")
    future = h.copy().assign(week=2, tick=182, targets=9999.)
    d.history = pd.concat([h, future], ignore_index=True)
    second = d.snapshot(2026, 2, "GB", "2026-09-20T10:00Z")
    assert first.depth_rank.iloc[0] == 99.
    np.testing.assert_allclose(first.target_share, second.target_share)
