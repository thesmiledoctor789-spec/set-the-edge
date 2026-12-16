"""Player numbers lean on the market's team scoring (src/prop_anchor.py)."""
import numpy as np
import pandas as pd
import pytest

from src import prop_anchor
from src.player_usage import retained_usage


def games(n=10000, home=26., away=16.):
    rng = np.random.default_rng(1)
    h, a = rng.normal(home, 9.5, n).round().clip(0), rng.normal(away, 9.5, n).round().clip(0)
    return pd.DataFrame(dict(simulation=np.arange(n, dtype=np.int32), home_points=h, away_points=a,
                             home_passing_tds=(h / 12).round(), away_passing_tds=(a / 12).round()))


def test_targets_keep_a_small_part_of_the_models_disagreement():
    draws = games()
    anchor = prop_anchor.targets(draws, 3.5, 40.5, weight=.15)   # market: home 22, away 18.5
    assert anchor["market"] == dict(home=22., away=18.5)
    assert anchor["home"] == pytest.approx(22 + .15 * (draws.home_points.mean() - 22))
    assert anchor["away"] == pytest.approx(18.5 + .15 * (draws.away_points.mean() - 18.5))
    assert prop_anchor.targets(draws, None, 40.5) is None and prop_anchor.targets(draws, 3.5, float("nan")) is None


def test_redraw_moves_points_and_everything_tied_to_them():
    draws = games()
    anchor = prop_anchor.targets(draws, 3.5, 40.5, weight=.15)
    moved = prop_anchor.redraw(draws, anchor, seed=7)
    assert len(moved) == len(draws) and list(moved.simulation) == list(range(len(draws)))
    assert moved.home_points.mean() == pytest.approx(anchor["home"], abs=.25)
    assert moved.away_points.mean() == pytest.approx(anchor["away"], abs=.25)
    assert moved.home_passing_tds.mean() < draws.home_passing_tds.mean()      # whole games are re-drawn
    assert set(map(tuple, moved[["home_points", "away_points"]].to_numpy())) <= set(map(tuple, draws[["home_points", "away_points"]].to_numpy()))
    assert moved.equals(prop_anchor.redraw(draws, anchor, seed=7))            # same seed, same games


def test_a_market_out_of_reach_backs_off_instead_of_using_a_handful_of_games():
    draws = games()
    moved = prop_anchor.redraw(draws, dict(home=60., away=0.), seed=7)
    assert len(set(moved.index)) == len(moved) and moved.home_points.mean() < 45


def test_old_sims_replay_without_it_and_new_ones_with_their_saved_anchor():
    draws = games()
    live, did = prop_anchor.apply(draws, 3.5, 40.5, seed=7)
    assert did is not None and live.home_points.mean() < draws.home_points.mean() - 2
    with retained_usage({"player_usage_policy": "situational-usage-v1.4"}):   # saved before the anchor
        same, none = prop_anchor.apply(draws, 3.5, 40.5, seed=7)
    assert none is None and same is draws
    with retained_usage({"player_usage_policy": "situational-usage-v1.4", "prop_anchor": did}):
        again, _ = prop_anchor.apply(draws, -9., 55., seed=7)                 # today's market is ignored
    assert again.equals(live)
