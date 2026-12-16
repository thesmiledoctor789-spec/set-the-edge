"""Who scores a team's touchdowns: usage policy v1.4."""
import numpy as np
import pandas as pd
import pytest

from src.player_usage import retained_usage
from src.situational_usage import (POLICY, SCORING_POLICY, VOLUME_POLICY, WORKLOAD_POLICY, ZONE_PHANTOM, ZONE_TD_CARRY,
                                   flatten, td_weights, zone_expected)

PLAYERS = pd.DataFrame(dict(
    position=["QB", "RB", "RB", "WR", "WR", "TE"],
    target_share=[0., .10, .05, .30, .20, .15], red_zone_target_share=[0., .05, 0., .60, .05, .30],
    carry_share=[.10, .60, .30, 0., 0., 0.], red_zone_carry_share=[.10, .70, .20, 0., 0., 0.],
    goal_line_carry_share=[.05, .90, .05, 0., 0., 0.]))
share = lambda w: w / w.sum()


def test_new_rule_leans_on_overall_usage_and_flattens():
    receiving, rushing = (share(w) for w in td_weights(PLAYERS))
    # A receiver with 60% of recent red-zone targets but 30% of all targets no longer takes most receiving scores.
    assert .30 < receiving[3] < .40 and receiving[4] > .20
    # The lead back keeps the largest part, well under his 90% goal-line share; the QB gets his sneaks.
    assert .50 < rushing[1] < .65 and rushing[0] > .12 and rushing[2] > .20
    assert receiving[0] == 0 and rushing[3] == 0


def test_older_sims_replay_with_the_old_rule():
    with retained_usage({"player_usage_policy": WORKLOAD_POLICY}):
        receiving, rushing = td_weights(PLAYERS)
    assert np.allclose(receiving, PLAYERS.red_zone_target_share)
    assert np.allclose(rushing, .7 * PLAYERS.goal_line_carry_share + .3 * PLAYERS.red_zone_carry_share)
    with retained_usage({"player_usage_policy": POLICY}):
        assert not np.allclose(td_weights(PLAYERS)[0], PLAYERS.red_zone_target_share)
    with retained_usage({"player_usage_policy": "individual-usage-v2"}):
        assert np.allclose(td_weights(PLAYERS)[0], PLAYERS.red_zone_target_share)


def test_targets_and_carries_are_spread_more_evenly_under_the_new_policy_only():
    shares = np.array([.40, .30, .20, .10, 0.])
    flat = flatten(shares)
    assert flat.sum() == pytest.approx(1.) and flat[0] < .40 and flat[3] > .10 and flat[4] == 0
    assert list(np.argsort(flat)) == list(np.argsort(shares))                 # nobody changes places
    for old in (WORKLOAD_POLICY, SCORING_POLICY):
        with retained_usage({"player_usage_policy": old}):
            assert np.array_equal(flatten(shares), shares)
    with retained_usage({"player_usage_policy": POLICY}):
        assert np.allclose(flatten(shares), flat)


def test_field_zone_record_moves_scores_to_the_player_who_gets_the_goal_line_work():
    zoned = PLAYERS.assign(zone_rush_tds=[.05, .20, .45, 0., 0., 0.], zone_rec_tds=[0., .02, 0., .10, .30, .10],
                           is_out=False)
    plain_rec, plain_rush = (share(w) for w in td_weights(PLAYERS))
    receiving, rushing = (share(w) for w in td_weights(zoned))
    # The second back has had most of the scoring-position carries over twelve games: he gains, the lead back gives.
    assert rushing[2] > plain_rush[2] + .10 and rushing[1] < plain_rush[1] - .10 and rushing[1] > rushing[2] * .8
    assert receiving[4] > plain_rec[4] + .05 and receiving[0] == 0
    # A player who is out takes no part of the record, and the rule falls back to shares when there is no record.
    hurt = zoned.assign(is_out=[False, False, True, False, False, False])
    assert share(td_weights(hurt)[1])[2] < rushing[2]
    empty = zoned.assign(zone_rush_tds=0., zone_rec_tds=0.)
    assert np.allclose(share(td_weights(empty)[0]), share(td_weights(PLAYERS.assign(zone_rec_tds=0., zone_rush_tds=0.))[0]))


def test_v15_sims_replay_without_the_field_zone_record():
    zoned = PLAYERS.assign(zone_rush_tds=[.05, .20, .45, 0., 0., 0.], zone_rec_tds=[0., .02, 0., .10, .30, .10])
    with retained_usage({"player_usage_policy": VOLUME_POLICY}):
        old = td_weights(zoned)
        assert np.allclose(old[0], td_weights(PLAYERS)[0]) and np.allclose(old[1], td_weights(PLAYERS)[1])
    with retained_usage({"player_usage_policy": POLICY}):
        assert not np.allclose(td_weights(zoned)[1], old[1])


def test_zone_expected_counts_recent_games_by_where_the_touch_was():
    games = pd.DataFrame(dict(season=2026, week=[1, 2, 3], snap_share=[.6, .6, 0.], carries=[10, 12, 0], targets=[2, 3, 0],
                              inside5_carries=[1, 2, 0], redzone_carries=[3, 4, 0], inside5_targets=0, redzone_targets=[1, 0, 0]))
    rush, rec = zone_expected(games, 2026, 4)
    expected = ZONE_TD_CARRY[0] * 3 + ZONE_TD_CARRY[1] * 4 + ZONE_TD_CARRY[2] * 15
    assert rush == pytest.approx(expected / (2 + ZONE_PHANTOM)) and rec > 0   # the week he did not play is not a game
    assert zone_expected(games, 2028, 1) == (0., 0.)                           # nothing from more than a season ago
    assert zone_expected(games.iloc[:0], 2026, 4) == (0., 0.)
