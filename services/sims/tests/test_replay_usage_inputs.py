import numpy as np
import pandas as pd
from src.player_usage import individual_usage
from src.pbp_sim.story_sanity import screen_players, SanityConfig


def test_personal_wr_te_carries_and_depth_targets():
    rows = []
    for position, role, carries, targets in [
        ("WR", "WR4+", 0, 0), ("TE", "TE2", 1, 0),
        ("WR", "WR1", 15, 30), ("RB", "RB1", 0, 0),
    ]:
        row = dict(position=position, role=role, career_carries=carries, career_targets=targets)
        for stat in ("carries", "rz_carries", "gl_carries", "designed_runs", "targets", "rz_targets"):
            row[stat] = carries if "carr" in stat or stat == "designed_runs" else targets
        for stat in ("team_carries", "team_rz_carries", "team_gl_carries",
                     "team_non_scramble_carries", "team_targets", "team_rz_targets"):
            row[stat] = 500.
        for share in ("carry_share", "red_zone_carry_share", "goal_line_carry_share",
                      "designed_run_share", "target_share", "red_zone_target_share"):
            row[share] = .1
        rows.append(row)
    result = individual_usage(pd.DataFrame(rows))
    assert result.loc[0, "carry_share"] == result.loc[1, "carry_share"] == 0
    assert result.loc[0, "target_share"] == result.loc[1, "target_share"] == 0
    assert 0 < result.loc[2, "carry_share"] < .04
    assert result.loc[2, "target_share"] == .1
    assert result.loc[3, "carry_share"] == .1  # rookie RB not assigned WR prior


def test_sanity_rejects_even_one_carry_for_no_history_but_uses_only_past():
    official = dict(players=[dict(team="CIN", player_id="p", position="WR")])
    history = pd.DataFrame([
        dict(season=2025, week=1, player_id="p", carries=0, targets=0, receptions=0),
        dict(season=2026, week=1, player_id="p", carries=0, targets=0, receptions=0),
        dict(season=2026, week=9, player_id="p", carries=100, targets=0, receptions=0),
    ])
    batch = dict(draws=[0,1], player_arrays={("CIN","p","rusher","carries"):np.array([0,1])})
    rules, _, _ = screen_players(batch, official, history, 2026, 9, SanityConfig())
    assert rules["no_career_carries"].tolist() == [False, True]


def test_redistribution_does_not_reintroduce_zero_history_usage():
    from src.player_availability import redistribute, ALLOC_SHARES
    rows = pd.DataFrame([
        dict(player_name="Out WR", position="WR", role="WR1", is_out=True,
             career_carries=20, career_targets=100, share_multiplier=1.),
        dict(player_name="Unused WR", position="WR", role="WR4+", is_out=False,
             career_carries=0, career_targets=0, share_multiplier=1.),
        dict(player_name="Back", position="RB", role="RB1", is_out=False,
             career_carries=100, career_targets=100, share_multiplier=1.),
    ])
    for col in ALLOC_SHARES:
        rows[col] = [.2, 0, .8]
    result, _ = redistribute(rows)
    assert result.loc[1, list(ALLOC_SHARES)].eq(0).all()
    assert result.loc[2, list(ALLOC_SHARES)].eq(1).all()


def test_deliberate_usage_override_can_pass_no_history_gate():
    official = dict(players=[dict(team="CIN", player_id="p", position="WR", share_multiplier=2)])
    history = pd.DataFrame([
        dict(season=2026, week=1, player_id="p", carries=0, targets=0, receptions=0),
    ])
    batch = dict(draws=[0], player_arrays={("CIN","p","rusher","carries"):np.array([1])})
    rules, _, _ = screen_players(batch, official, history, 2026, 9, SanityConfig())
    assert not rules["no_career_carries"][0]
