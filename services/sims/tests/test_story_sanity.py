import json

import numpy as np
import pandas as pd
import pytest

from src.pbp_sim.story_sanity import SanityConfig, kick_rejections, screen_players, candidates


def state(down=2, quarter=4, seconds=60, diff=-14, fg=True, timeouts=0):
    return dict(active=np.array([True]), fg=np.array([fg]), punt=np.array([not fg]),
                half_clock=np.array([seconds]), timeouts=np.array([[timeouts, 0]]),
                ids=np.array([0]), offense=np.array([0]), quarter=np.array([quarter]),
                differential=np.array([diff]), down=np.array([down]))


@pytest.mark.parametrize("down", [1, 2, 3])
def test_reject_early_kicks(down):
    assert kick_rejections(state(down=down, seconds=500), SanityConfig())["early_down_kick"][0]


def test_half_exception_requires_clock_or_no_timeouts():
    assert not kick_rejections(state(quarter=2, seconds=10), SanityConfig())["early_down_kick"][0]
    assert kick_rejections(state(quarter=2, seconds=10, timeouts=1), SanityConfig())["early_down_kick"][0]
    assert not kick_rejections(state(quarter=2, seconds=5, timeouts=1), SanityConfig())["early_down_kick"][0]


@pytest.mark.parametrize("quarter", [4, 5])
def test_meaningless_kicks_and_tying_fg(quarter):
    config = SanityConfig()
    assert kick_rejections(state(down=4, quarter=quarter), config)["meaningless_late_kick"][0]
    assert not kick_rejections(state(down=4, quarter=quarter, diff=-3), config)["meaningless_late_kick"][0]
    assert kick_rejections(state(down=4, quarter=quarter, diff=-1, fg=False), config)["meaningless_late_kick"][0]
    assert not kick_rejections(state(down=4, quarter=2), config)["meaningless_late_kick"][0]


def test_caps_top_two_and_asof_only():
    official = dict(players=[dict(player_id=str(i), team="BAL", position="RB",
                                 player_name=str(i), carry_share=share)
                             for i, share in enumerate((.7, .2, .1))])
    history = pd.DataFrame([dict(player_id=str(i), season=2026, week=w,
                                 carries=4 if w == 8 else 99, targets=2, receptions=1)
                            for i in range(3) for w in (8, 9)])
    batch = dict(draws=pd.DataFrame(index=range(3)), player_arrays={
        ("BAL", "0", "rusher", "carries"): np.array([6, 7, 4]),
        ("BAL", "2", "rusher", "carries"): np.array([6, 6, 7]),
        ("BAL", "0", "receiver", "targets"): np.array([4, 5, 4])})
    rules, limits, missing = screen_players(batch, official, history, 2026, 9, SanityConfig())
    assert rules["season_high_carries"].tolist() == [False, True, True]
    assert rules["depth_back_carries"].tolist() == [False, False, True]
    assert rules["season_high_targets"].tolist() == [False, True, False]
    assert all(row["season_high"] != 99 for row in limits)
    assert not missing
    rules, _, _ = screen_players(batch, official, history, 2026, 9, SanityConfig(carries_margin=3))
    assert not rules["season_high_carries"].any()
    assert rules["depth_back_carries"][-1]


def test_missing_high_is_not_reported_as_zero():
    history = pd.DataFrame([dict(player_id="other", season=2026, week=8,
                                 carries=1, targets=1, receptions=1)])
    batch = dict(draws=pd.DataFrame(index=range(2)), player_arrays={
        ("BAL", "new", "rusher", "carries"): np.array([0, 1])})
    rules, limits, missing = screen_players(batch, dict(players=[]), history, 2026, 9, SanityConfig())
    assert rules["season_high_carries"].tolist() == [False, True]
    assert limits == []
    assert missing[0]["player_id"] == "new"


def test_negative_margin_is_invalid():
    with pytest.raises(ValueError):
        SanityConfig(carries_margin=-1)


def test_closest_passing_and_retained_reference():
    from src.pbp_sim.story_selection import select
    draws = pd.DataFrame({side+"_"+stat: [10., 20.] for side in ("home", "away")
                          for stat in ("points", "passing_yards", "rushing_yards")})
    official = dict(players=[], summary={k+"_median": 15. for k in draws.columns})
    batch = dict(draws=draws, player_arrays={})
    joint = dict(teams=draws, players={})
    original = select(batch, official, joint, "BAL", "JAX")
    batch["sanity"] = dict(eligible=np.array([False, True]),
                           rules={"test": np.array([True, False])}, limits=[],
                           missing_season_highs=[], config={})
    screened = select(batch, official, {}, "BAL", "JAX",
                      reference_features=original["features"])
    assert screened["index"] == 1
    assert screened["sanity"]["passed"] == 1
    assert screened["sanity"]["unfiltered_rejections"] == ["test"]
    batch["sanity"]["eligible"][:] = False
    with pytest.raises(ValueError, match="No typical-game"):
        select(batch, official, joint, "BAL", "JAX")
    batch["sanity"]["eligible"][:] = True
    original["features"][0]["official_median"] = 99
    with pytest.raises(ValueError, match="Retained team median"):
        select(batch, official, {}, "BAL", "JAX", reference_features=original["features"])


def test_second_kit_for_the_same_sim_keeps_the_td_features():
    from src.pbp_sim.story_selection import select
    n = 50; rng = np.random.default_rng(1)
    draws = pd.DataFrame({side+"_"+stat: rng.normal(20, 5, n) for side in ("home", "away")
                          for stat in ("points", "passing_yards", "rushing_yards")})
    official = dict(players=[dict(team="LA", player_id="q", player_name="QB One", pass_yards_median=250.,
                                  receiving_yards_median=0., rush_yards_median=0.)],
                    summary={k+"_median": float(np.median(draws[k])) for k in draws.columns})
    batch = dict(draws=draws, player_arrays={("LA", "q", "QB", "passing_yards"): rng.normal(250, 40, n)},
                 touchdown_arrays={("LA", "q", "passing_tds"): rng.poisson(2, n)},
                 sanity=dict(eligible=np.ones(n, bool), rules={}, limits=[], missing_season_highs=[], config={}))
    joint = dict(teams=draws, players={"q": dict(passing_yards=rng.normal(250, 40, n), passing_tds=rng.poisson(2, n))})
    first = select(batch, official, joint, "LA", "GB")
    assert "QB One passing_tds" in [f["feature"] for f in first["features"]]
    # He is also the panel's receiver and rusher here, with nothing to match: left out both times.
    assert first["omitted"] and "QB One rushing_yards" in first["omitted"]
    again = select(batch, official, {}, "LA", "GB", reference_features=first["features"])
    assert again["index"] == first["index"] and again["distance"] == pytest.approx(first["distance"])
    assert again["omitted"] == first["omitted"]
    assert [f["feature"] for f in again["features"]] == [f["feature"] for f in first["features"]]
    # A kit whose numbers can no longer be produced is still refused.
    for broken in (dict(batch, touchdown_arrays={}), dict(batch, player_arrays={})):
        with pytest.raises(ValueError, match="feature population differs"):
            select(broken, official, {}, "LA", "GB", reference_features=first["features"])


def test_observer_identical_same_seed_outputs():
    from src.pbp_sim.phase11b import FROZEN, parameters
    from src.pbp_sim.core import simulate
    files = list((FROZEN / "inputs").glob("*_SF_LV.json"))
    if not files:
        pytest.skip("Private frozen input fixture unavailable")
    pack = json.loads(files[0].read_text())
    pack["flow_parameters"] = parameters()[0]
    official = dict(players=[])
    history = pd.read_parquet("data/raw/player_stats_2026.parquet")
    plain = simulate(pack, "SF", "LV", sims=32, seed=71, collect_players=True)
    screened = candidates(pack, "SF", "LV", official, history, 2026, 9, sims=32, seed=71)
    pd.testing.assert_frame_equal(plain["draws"], screened["draws"])
    assert plain["player_arrays"].keys() == screened["player_arrays"].keys()
    for key in plain["player_arrays"]:
        np.testing.assert_array_equal(plain["player_arrays"][key], screened["player_arrays"][key])
    assert plain["flow_audit"] == screened["flow_audit"]
