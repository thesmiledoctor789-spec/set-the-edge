"""Research prototype checks; not acceptance tests for the full requested engine."""
import json
from pathlib import Path
import numpy as np
import pandas as pd
from src.pbp_sim import training
from src.pbp_sim.core import simulate
from src.pbp_sim.anchoring import anchor, means


def test_situational_bins_are_bounded():
    values = training.situation(np.tile([1,2,3,4],100),np.arange(400),
                                np.arange(400)%100,np.arange(400)*10,np.arange(400)-200)
    assert values.min() >= 0 and values.max() < 480


def test_pressure_conditionals_recover_full_pbp_marginal_event_rates():
    pack = json.loads((training.DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    p = pack["pressure_rate"]
    for metric,value in pack["marginal_event_rates"].items():
        mixture = p*pack["pressure_effects"]["pressure"][metric]+(
            1-p)*pack["pressure_effects"]["clean"][metric]
        assert np.isclose(mixture,value)


def test_training_masks_same_week_future_week_and_future_season(monkeypatch):
    def pbp(year, columns):
        return pd.DataFrame([dict(game_id=f"{year}_{week}",season=year,week=week,season_type="REG")
                             for week in (1,9,18)])
    monkeypatch.setattr(training,"narrow_pbp",pbp)
    monkeypatch.setattr(training,"cached",lambda *args:pd.DataFrame())
    frame = training.history(2025,9)
    assert frame.season.max() == 2025
    assert frame.loc[frame.season.eq(2025),"week"].tolist() == [1]
    assert frame.loc[frame.season.eq(2025),"weight"].eq(3).all()
    assert frame.loc[frame.season.lt(2025),"weight"].eq(1).all()


def test_core_is_seeded_integer_scored_and_preserves_input_pack():
    path = training.DIRECTORY/"kernels_2026_before_week_09.json"
    pack = json.loads(path.read_text())
    before = json.dumps(pack,sort_keys=True)
    first = simulate(pack,"BAL","JAX",sims=64,seed=123,trace_index=0)
    second = simulate(pack,"BAL","JAX",sims=64,seed=123)
    pd.testing.assert_frame_equal(first["draws"],second["draws"])
    assert json.dumps(pack,sort_keys=True) == before
    points = first["draws"][["home_points","away_points"]]
    assert (points>=0).all().all()
    assert np.equal(points,np.floor(points)).all().all()
    yardage = first["draws"][["home_passing_yards","away_passing_yards",
                              "home_rushing_yards","away_rushing_yards"]]
    assert np.equal(yardage,np.floor(yardage)).all().all()
    assert first["play_log"].down.between(1,4).all()
    assert first["play_log"].yardline.between(.5,99.5).all()
    assert "not accepted" in first["status"]


def test_anchor_reports_zero_raw_gap_when_target_already_matches():
    pack = json.loads((training.DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    raw = simulate(pack,"BAL","JAX",sims=64,seed=44)
    result = anchor(pack,"BAL","JAX",means(raw),sims=64,seed=44,iterations=1)
    assert result["converged"]
    assert np.allclose(result["gaps"].raw_gap,0)
    assert result["multipliers"] == [[1.,1.,1.],[1.,1.,1.]]


def test_anchor_never_calls_impossible_target_success():
    pack = json.loads((training.DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    result = anchor(pack,"BAL","JAX",[[1500,1500,150],[1500,1500,150]],sims=32,iterations=1)
    assert not result["converged"]
    assert result["status"] == "raw gap too large"
    assert result["iterations_attempted"] == 0
    assert np.max(result["multipliers"]) <= 1.25


def test_private_baseline_preparation_is_forbidden_in_live_threads():
    from concurrent.futures import ThreadPoolExecutor
    from src.pbp_sim.baseline import prepare
    import pytest
    with ThreadPoolExecutor(max_workers=1) as pool:
        task = pool.submit(prepare)
        with pytest.raises(RuntimeError,match="offline-only"):
            task.result()
