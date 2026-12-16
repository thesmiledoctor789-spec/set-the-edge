"""A player back from injury is projected from the games he played."""
import pandas as pd

from src.player_availability import ALLOC_SHARES, availability
from src.player_usage import retained_usage
from src.situational_usage import ABSENCE_POLICY, COUNTS, LEGACY_POLICY, POLICY, apply


def _history():
    rows = []
    # Weeks 1-4: Starter carries 20 of 30. Weeks 5-8: he is hurt, Backup carries 25 of 30.
    for week in range(1, 9):
        hurt = week >= 5
        for pid, carries in (("starter", 0 if hurt else 20), ("backup", 25 if hurt else 5),
                             ("bench", 0)):
            row = dict(season=2026, week=week, team="HOU", player_id=pid, carries=carries, targets=0,
                       team_carries=30, team_targets=30, offense_snaps=60 if carries else 0,
                       snap_share=.6 if carries else 0.)
            for col in COUNTS:
                row[col] = carries if col == "redzone_carries" else 0
                row["team_" + col] = 30 if col == "redzone_carries" else 0
            rows.append(row)
    return pd.DataFrame(rows)


def _rosters():
    rows = []
    for week in range(1, 9):
        rows += [dict(season=2026, week=week, team="HOU", player_id="starter",
                      status="INA" if week >= 5 else "ACT"),
                 dict(season=2026, week=week, team="HOU", player_id="backup", status="ACT"),
                 # Healthy, dressed, never used: his zeros are real.
                 dict(season=2026, week=week, team="HOU", player_id="bench", status="ACT")]
    return pd.DataFrame(rows)


def _injuries():
    return pd.DataFrame([dict(season=2026, week=float(week), team="HOU", gsis_id="starter",
                              report_status="Out") for week in range(5, 9)])


def _players():
    return pd.DataFrame([dict(player_id=pid, player_name=pid.title(), position="RB", team="HOU")
                         for pid in ("starter", "backup", "bench")])


def test_returning_player_uses_games_he_played():
    result = apply(_players(), _history(), 2026, 9, rosters=_rosters(), injuries=_injuries()).set_index("player_id")
    assert abs(result.loc["starter", "carry_share"] - 20/30) < 1e-9
    assert result.loc["starter", "snap_share"] == .6
    assert result.loc["starter", "_absent_carry_share"] == 0
    assert result.loc["bench", "carry_share"] == 0
    assert set(result.situational_usage_status) == {POLICY}


def test_inactive_without_an_injury_listing_is_not_an_absence():
    result = apply(_players(), _history(), 2026, 9, rosters=_rosters(), injuries=_injuries().iloc[:0]).set_index("player_id")
    assert result.loc["starter", "carry_share"] == 0


def test_retained_forecasts_keep_the_original_window():
    with retained_usage({"player_usage_policy": LEGACY_POLICY}):
        result = apply(_players(), _history(), 2026, 9, rosters=_rosters(), injuries=_injuries()).set_index("player_id")
    assert result.loc["starter", "carry_share"] == 0
    assert "_absent_carry_share" not in result
    assert set(result.situational_usage_status) == {LEGACY_POLICY}


def test_still_out_player_hands_out_only_what_he_held():
    players = apply(_players(), _history(), 2026, 9, rosters=_rosters(), injuries=_injuries())
    for col in ALLOC_SHARES:
        players[col] = players.get(col, 0.)

    class Data:
        injuries = pd.DataFrame([dict(season=2026, week=9, team="HOU", gsis_id="starter", report_status="Out")])
        rosters = pd.DataFrame(columns=["season", "team", "week", "player_id", "status"])

    result = availability(players, Data, 2026, 9).set_index("player_id")
    assert result.loc["starter", "is_out"] and result.loc["starter", "carry_share"] == 0
    assert result.loc["backup", "carry_share"] > .8


def _room(carries_by_player, weeks=4):
    """One team, ``weeks`` games of 30 carries; each player's carries listed oldest first."""
    rows = []
    for pid, carries in carries_by_player.items():
        for week, count in enumerate(carries, start=1):
            row = dict(season=2026, week=week, team="HOU", player_id=pid, carries=count, targets=2,
                       team_carries=30, team_targets=30, offense_snaps=40, snap_share=.5)
            for col in COUNTS:
                row[col], row["team_" + col] = 0, 0
            rows.append(row)
    players = pd.DataFrame([dict(player_id=pid, player_name=pid.title(), position="RB", team="HOU")
                            for pid in carries_by_player])
    return players, pd.DataFrame(rows)


def test_one_blowout_game_does_not_make_a_carry_role():
    players, history = _room(dict(lead=[16, 15, 17, 12], mopup=[0, 5, 0, 15], rising=[2, 3, 12, 14]))
    result = apply(players, history, 2026, 5).set_index("player_id")
    with retained_usage({"player_usage_policy": ABSENCE_POLICY}):
        before = apply(players, history, 2026, 5).set_index("player_id")
    # 15 carries against a next-best 5: only a quarter of the gap counts.
    assert result.loc["mopup", "carry_share"] < .6 * before.loc["mopup", "carry_share"]
    # A steady lead back and a role confirmed by a second game are untouched.
    for pid in ("lead", "rising"):
        assert result.loc[pid, "carry_share"] == before.loc[pid, "carry_share"]
    assert set(result.situational_usage_status) == {POLICY}
    assert set(before.situational_usage_status) == {ABSENCE_POLICY}


def _crowded():
    from src.player_availability import ALLOC_SHARES
    shares = dict(lead=(.35, 1), second=(.33, 2), third=(.22, 3), fourth=(.14, 4), fifth=(.10, 5))
    people = pd.DataFrame([dict(player_id=pid, player_name=pid.title(), position="RB", team="HOU",
                                carry_share=share, depth_rank=rank, target_share=.05)
                           for pid, (share, rank) in shares.items()]
                          + [dict(player_id="qb", player_name="Qb", position="QB", team="HOU",
                                  carry_share=.10, depth_rank=1, target_share=0.),
                             dict(player_id="wr", player_name="Wr", position="WR", team="HOU",
                                  carry_share=0., depth_rank=1, target_share=.75)])
    for col in ALLOC_SHARES:
        people[col] = people.get(col, 0.)
    return people


class _NoReports:
    injuries = pd.DataFrame(columns=["season", "week", "team", "gsis_id", "report_status"])
    rosters = pd.DataFrame(columns=["season", "team", "week", "player_id", "status"])


def _override(name, status="in", multiplier=1.):
    from src.player_usage import name_key
    return pd.DataFrame([dict(season=2026, week=9, team="HOU", player_name=name, status=status,
                              share_multiplier=multiplier, name_key=name_key(name), tier="")])


def test_crowded_backfield_is_thinned_from_the_bottom_of_the_depth_chart():
    from src.player_availability import redistribute
    result = availability(_crowded(), _NoReports, 2026, 9).set_index("player_id")
    # 1.24 of carries were claimed; the .24 extra comes off the fifth, fourth, then third back.
    assert result.loc["lead", "carry_share"] == .35 and result.loc["second", "carry_share"] == .33
    assert abs(result.loc["fifth", "carry_share"] - .025) < 1e-9
    assert abs(result.loc["fourth", "carry_share"] - .035) < 1e-9
    assert abs(result.carry_share.sum() - 1) < 1e-9
    final, _ = redistribute(result.reset_index())
    assert abs(final.set_index("player_id").loc["lead", "carry_share"] - .35) < 1e-9
    with retained_usage({"player_usage_policy": ABSENCE_POLICY}):
        old = availability(_crowded(), _NoReports, 2026, 9).set_index("player_id")
    assert old.loc["fifth", "carry_share"] == .10


def test_room_with_the_starter_out_is_not_thinned():
    result = availability(_crowded(), _NoReports, 2026, 9, overrides=_override("Lead", "out")).set_index("player_id")
    assert result.loc["fifth", "carry_share"] == .10 and result.loc["fourth", "carry_share"] == .14


def test_raising_a_back_takes_carries_from_the_room_but_not_its_targets():
    from src.player_availability import redistribute
    people = _crowded()
    people.loc[people.player_id.isin(["fourth", "fifth"]), "carry_share"] = 0.     # room adds up to exactly 1
    raised = availability(people, _NoReports, 2026, 9, overrides=_override("Lead", multiplier=1.5))
    final = redistribute(raised)[0].set_index("player_id")
    assert final.loc["lead", "carry_share"] > .5 and final.loc["second", "carry_share"] < .33
    # Lead's targets go up 1.5x; every teammate gives up the same small fraction.
    assert abs(final.loc["second", "target_share"] / final.loc["wr", "target_share"] - .05 / .75) < 1e-9
    assert final.loc["second", "target_share"] > .045
    with retained_usage({"player_usage_policy": ABSENCE_POLICY}):
        old = redistribute(availability(people, _NoReports, 2026, 9, overrides=_override("Lead", multiplier=1.5)))[0]
    assert old.set_index("player_id").loc["second", "target_share"] < .045
