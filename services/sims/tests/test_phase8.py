import csv
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import pytest

from src import config
from src.availability import Availability, completed_team_weeks, require_snap_coverage
from src.availability_effects import fit_effect
from src.model_version import model_version
from src.player_sim import allocate
from src.prediction_log import LOG_FIELDS, append_predictions
from tests.test_player_fixes import qb_players
from tests.test_player_layer import team_draws


def layer():
    h = pd.DataFrame([dict(season=2023, week=w, team="GB", player_id=p, player_name=p,
        position="CB", unit="CB", snap_share=snap, expected_snap_share=expected,
        tick=(2023-2017)*20+w, status="ACT") for w,p,snap,expected in [
            (1,"a",.8,0.),(1,"b",.5,0.),(2,"a",0.,.8),(2,"b",.6,.5)]])
    roster = h.drop(columns=["snap_share", "expected_snap_share", "tick"])
    injury = pd.DataFrame([dict(season=2023,week=2,team="GB",gsis_id="a",report_status="Questionable")])
    contracts = pd.DataFrame([dict(player_id="a",position="CB",year_signed=2022,apy=10.),
        dict(player_id="b",position="CB",year_signed=2022,apy=2.),
        dict(player_id="a",position="CB",year_signed=2024,apy=1000.)])
    return Availability(h, roster, injury, contracts, "contract history")


def test_historical_proxy_and_vectorized_indices_agree():
    a = layer()
    p = a.snapshot(2023, 2, "GB", historical=True)
    actual = a.indices(2023, 2, "GB", historical=True)
    assert p.loc[p.player_id.eq("a"), "is_out"].all()
    assert actual["CB"] == p.loc[p.unit.eq("CB"), "missing_index"].sum() == .8
    assert actual["cb1_out"] == 1.
    assert a.quality(2023)["a"] == 1.
    assert a.quality(2023)["b"] == .5


def test_completed_game_filter_normalizes_historical_franchise_names():
    s = pd.DataFrame([dict(week=1,home_team="OAK",away_team="SD",home_score=20.,away_score=17.)])
    assert completed_team_weeks(s) == {(1,config.TEAM_ALIASES["OAK"]), (1,config.TEAM_ALIASES["SD"])}


def test_missing_snap_feed_cannot_be_called_an_inactive_proxy():
    from src.data_loader import DataUnavailableError
    schedule = pd.DataFrame([dict(week=1,home_team="GB",away_team="CHI",home_score=20.,away_score=17.)])
    snaps = pd.DataFrame([dict(week=1,team="GB",offense_pct=1.,defense_pct=0.),
                          dict(week=1,team="CHI",offense_pct=1.,defense_pct=1.)])
    with pytest.raises(DataUnavailableError,match="no inactive proxy inferred"):
        require_snap_coverage(snaps,schedule,2026)
    snaps.loc[0,"defense_pct"] = 1.
    require_snap_coverage(snaps,schedule,2026)


def test_live_questionable_and_tier_override(monkeypatch):
    a = layer()
    monkeypatch.setattr(config, "PLAYER_QUESTIONABLE_PLAYS", False)
    override = pd.DataFrame([dict(season=2023,week=2,team="GB",player_name="a",
        name_key="a",status="out",tier="backup")])
    p = a.snapshot(2023, 2, "GB", historical=False, overrides=override)
    row = p.loc[p.player_id.eq("a")].iloc[0]
    assert row.is_out and row.quality_weight == .25
    assert np.isclose(row.missing_index, .8*.25)


def test_effect_fit_cannot_use_target_or_later_season_outcomes():
    rng = np.random.default_rng(7)
    f = pd.DataFrame(dict(season=np.repeat([2021,2022,2023,2024],100),
        game_id=[str(i) for i in range(400)], x=rng.normal(size=400)))
    f["y"] = 2*f.x+rng.normal(size=400)
    before = fit_effect(f,"y",["x"],2023)
    f.loc[f.season.ge(2023),"y"] = 1e10
    after = fit_effect(f,"y",["x"],2023)
    np.testing.assert_array_equal(before.beta,after.beta)
    assert before.training_max_season == 2022
    assert np.isfinite(before.se).all()


@pytest.mark.parametrize("groups",[{}, {(2026,8,"GB"):None}])
def test_unpublished_current_thursday_snaps_do_not_block_sunday_waves(groups):
    from types import SimpleNamespace
    from src.availability_effects import AvailabilityEffects
    from src.team_stats import STATS
    e = AvailabilityEffects.__new__(AvailabilityEffects)
    e.layer = SimpleNamespace(_groups=groups)
    e.stat_columns = ["own_OL"]
    rows = []
    for side,team in (("home","GB"),("away","CHI")):
        row = dict(season=2026,week=8,game_id="g",team=team,side=side,home_team="GB",away_team="CHI",
                   points=20.,own_OL=1.,projected_points=22.)
        row.update({"predicted_"+s:10. for s in STATS})
        rows.append(row)
    t = pd.DataFrame(rows);e.teams=t
    e.model = lambda *a: SimpleNamespace(predict=lambda f: f.own_OL.to_numpy()*2)
    g = pd.DataFrame([dict(season=2026,week=8,game_id="g",home_team="GB",away_team="CHI",
        actual_margin=3.,projected_margin=4.,projected_total=44.,projected_home_score=24.,projected_away_score=20.)])
    a,b = e.apply_components(g,t)
    assert a.availability_unobserved.all()
    assert a.projected_margin.iloc[0] == 4.
    assert (b.predicted_passing_yards == 10.).all()


def test_two_part_scramble_mean_and_accounting():
    p = qb_players()
    p["scramble_rate"],p["designed_run_share"],p["kneel_share"] = .1,.06,.01
    t = pd.concat([team_draws()]*25,ignore_index=True)
    result = allocate(t,p,two_part_rushing=True,qb_exit=dict(full_game_probability=1.,exit_fractions=[.5]))
    mean = result["scrambles"].sum(axis=1).mean()
    assert abs(mean-(30+2)*.1/.9) < .1
    qb = p.position.eq("QB").to_numpy()
    np.testing.assert_array_equal((result["scrambles"]+result["designed_runs"])[:,qb],
                                  result["rush_attempts"][:,qb])
    np.testing.assert_array_equal(result["rush_attempts"].sum(axis=1),t.rush_attempts)
    np.testing.assert_array_equal(result["rush_yards"].sum(axis=1),t.rushing_yards)


def test_start_miss_and_exit_partition_both_run_types():
    p = qb_players()
    result = allocate(team_draws(),p,two_part_rushing=True,
        qb_exit=dict(full_game_probability=.8,exit_fractions=[.4],start_probability=0.))
    assert (result["pass_attempts"][:,0] == 0).all()
    assert (result["scrambles"][:,0] == 0).all()
    qb = p.position.eq("QB").to_numpy()
    np.testing.assert_array_equal((result["scrambles"]+result["designed_runs"])[:,qb],
                                  result["rush_attempts"][:,qb])


def test_model_hash_changes_with_key_setting(monkeypatch):
    version = model_version()
    assert version == model_version()
    monkeypatch.setattr(config,"AVAILABILITY_RIDGE_ALPHA",config.AVAILABILITY_RIDGE_ALPHA+1)
    assert model_version() != version


def test_start_probability_never_fits_holdout_outcomes(tmp_path,monkeypatch):
    from src import qb_bias
    path = tmp_path/"start.csv"
    pd.DataFrame(dict(season=[2022]*10+[2024]*100,
        fallback=[False]*110,started=[True]*9+[False]*101)).to_csv(path,index=False)
    monkeypatch.setattr(qb_bias,"PATH",path)
    qb_bias.start_probability.cache_clear()
    assert np.isclose(qb_bias.start_probability(2024,False),.9)
    assert np.isclose(qb_bias.start_probability(2026,False),.9)
    qb_bias.start_probability.cache_clear()


def test_qb_before_after_does_not_add_newly_meaningful_backups():
    from src.phase8_reporting import freeze_primary_qbs
    reference = pd.DataFrame([dict(game_id="g",team="GB",player_id="starter",role="QB",meaningful_pre_game=True)])
    rows = pd.DataFrame([dict(game_id="g",team="GB",player_id=p,role="QB",
        meaningful_pre_game=True,meaningful_actual_snaps=False) for p in ("starter","backup")])
    frozen = freeze_primary_qbs(rows,reference)
    assert list(frozen.player_id) == ["starter"]


def test_live_game_adjustment_keeps_unadjusted_baseline():
    from src.availability_weekly import apply_game_availability
    class Effects:
        layer = type("Layer",(),{"_groups":{}})()
        def game_adjustments(self,*args,**kwargs):
            return dict(margin=2.,total=-4.)
    g = pd.DataFrame([dict(game_id="new",season=2026,week=8,home_team="GB",away_team="CHI")])
    p = pd.DataFrame([dict(game_id="new",projected_margin=4.,projected_total=44.,
                           projected_home_score=24.,projected_away_score=20.)])
    result = apply_game_availability(p,g,effects=Effects()).iloc[0]
    assert result.projected_margin == 6. and result.projected_total == 40.
    assert result.projected_home_score == 23. and result.projected_away_score == 17.
    assert result.baseline_projected_margin == 4. and result.baseline_projected_total == 44.


def test_prediction_versions_are_forward_only(tmp_path):
    path = tmp_path/"predictions.csv"
    with path.open("w",newline="") as s:
        w = csv.DictWriter(s,fieldnames=LOG_FIELDS);w.writeheader()
        w.writerow(dict(run_id="original",game_id="old",model_version="phase7-original"))
    previous = path.read_bytes()
    g = pd.DataFrame([dict(game_id="new",season=2026,week=8,gameday="2026-10-29",gametime="20:15")])
    p = dict(game_id="new",matchup="GB @ CHI",projected_margin=3.,projected_total=44.,
             vegas_spread=2.,vegas_total=43.)
    for side in ("home","away"):
        p.update({side+"_starter_qb_id":side,side+"_starter_qb_name":side,side+"_qb_source":"test"})
    append_predictions(pd.DataFrame([p]),g,path=path,timestamp=datetime(2026,10,26,tzinfo=timezone.utc))
    assert path.read_bytes().startswith(previous)
    rows = list(csv.DictReader(path.open()))
    assert rows[0]["model_version"] == "phase7-original"
    assert rows[1]["model_version"] == model_version()
