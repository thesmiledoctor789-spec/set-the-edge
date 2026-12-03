"""Research layer invariants: week cutoffs, joins, denominators and shrinkage."""
import numpy as np
import pandas as pd
import pytest
from src.engine_intake import before_week, join_charting
from src import engine_tables as t
from src import engine_coverage as c


def plays():
    return pd.DataFrame([
        dict(game_id="g1", play_id=1, season=2026, week=1, season_type="REG", game_half="Half1",
             game_seconds_remaining=3500, posteam="A", defteam="B", play_type="pass",
             no_play=0, two_point_attempt=0, qb_dropback=1, pass_attempt=1, sack=0,
             rush_attempt=0, qb_scramble=0, qb_kneel=0, down=1, qtr=1, wp=.5,
             ydstogo=10, yardline_100=50, pass_oe=10, epa=.2, yards_gained=10,
             drive=1, drive_time_of_possession="02:30", no_huddle=0, run_location=None,
             ftn__is_motion=False, ftn__is_play_action=False, ftn__n_pass_rushers=4,
             ftn__n_blitzers=0, ftn__n_defense_box=6),
        dict(game_id="g1", play_id=2, season=2026, week=1, season_type="REG", game_half="Half1",
             game_seconds_remaining=3460, posteam="A", defteam="B", play_type="run",
             no_play=0, two_point_attempt=0, qb_dropback=0, pass_attempt=0, sack=0,
             rush_attempt=1, qb_scramble=0, qb_kneel=0, down=2, qtr=1, wp=.5,
             ydstogo=3, yardline_100=40, pass_oe=-40, epa=-.1, yards_gained=3,
             drive=1, drive_time_of_possession="02:30", no_huddle=1, run_location="left",
             ftn__is_motion=np.nan, ftn__is_play_action=np.nan, ftn__n_pass_rushers=np.nan,
             ftn__n_blitzers=np.nan, ftn__n_defense_box=8)])


def test_week_cutoff_excludes_target_future_and_season_aggregate_rows():
    x = pd.DataFrame(dict(season=[2026]*5, week=[0,1,2,3,1],
                          season_type=["REG","REG","REG","REG","POST"]))
    assert before_week(x, 2026, 2).week.tolist() == [1]


def test_chart_join_requires_game_and_play_and_refuses_duplicate_keys():
    p = pd.DataFrame({"game_id":["a","b"],"play_id":[1,1]})
    chart = pd.DataFrame({"nflverse_game_id":["a"],"nflverse_play_id":[1],"is_motion":[True]})
    result = join_charting(p, chart, "ftn")
    assert result["ftn__is_motion"].tolist()[0] is True
    assert pd.isna(result["ftn__is_motion"].iloc[1])
    with pytest.raises(ValueError, match="Duplicate"):
        join_charting(p, pd.concat([chart,chart]), "ftn")


def test_missing_is_not_zero_and_drive_time_not_double_counted():
    p = t.play_clock_intervals(plays())
    schedule = pd.DataFrame([dict(game_id="g1",home_team="A",away_team="B",home_score=21,away_score=10)])
    offense, defense = t.team_tables(p, schedule, ({},np.nan))
    row = offense.iloc[0]
    assert row.possession_minutes == 2.5
    assert row.plays_per_possession_minute == .8
    assert row.motion_rate == 0  # False is observed; unknown second play is not zero.
    assert row.motion_charted_plays == 1
    assert row.neutral_pass_rate_over_expected == pytest.approx(-.15)
    assert row.early_down_pass_rate == .5
    assert pd.isna(row.shift_rate)
    assert pd.isna(defense.iloc[0].pressure_rate)
    assert defense.iloc[0].eight_plus_box_rate == 1


def test_clock_differences_never_cross_halftime():
    p = plays()
    p.loc[1,"game_half"] = "Half2"
    p.loc[1,"game_seconds_remaining"] = 1790
    result = t.play_clock_intervals(p)
    assert result.time_between_plays_game_clock.isna().all()


def test_coaching_change_weakens_team_prior_without_claiming_review():
    x = pd.DataFrame({"defteam":["A"]*20+["B"]*20,
        "coverage":["man"]*18+["zone"]*2+["zone"]*18+["man"]*2,
        "part__defense_coverage_type":["COVER_1"]*20+["COVER_3"]*20})
    coaches = pd.DataFrame([dict(team="A",head_coach_changed="false",
        defensive_coordinator_changed="false",review_status="reviewed")]).set_index("team")
    original = c.defense_profiles(x,["A"],coaches).iloc[0]
    coaches.loc["A","defensive_coordinator_changed"] = "true"
    changed = c.defense_profiles(x,["A"],coaches).iloc[0]
    assert abs(changed.man_rate-.5) < abs(original.man_rate-.5)
    assert changed.prior_team_weight < original.prior_team_weight
    assert changed.coverage_data_label == "2025 coverage data"


def test_player_splits_heavily_shrink_and_never_invent_routes():
    x = pd.DataFrame(dict(pass_attempt=[1]*10,sack=[0]*10,
        passer_player_id=["qb"]*10,passer_player_name=["Quarterback"]*10,
        receiver_player_id=["wr"]*10,receiver_player_name=["Receiver"]*10,
        complete_pass=[1]*10,yards_gained=[50]+[0]*9,passing_yards=[50]+[0]*9,
        coverage=["man"]+["zone"]*9))
    splits = c.player_splits([x], positions={"qb":"QB","wr":"WR"},
                            settings={"min_receiver_targets":1,"min_qb_attempts":1,
                                      "receiver_positions":["WR","TE","RB","FB"]})
    receiver = splits.loc[splits.role.eq("Receiver") & splits.coverage.eq("man")].iloc[0]
    assert receiver.overall_yards_per_opportunity == 5
    assert 5 < receiver.shrunk_yards_per_opportunity < 6
    assert receiver.raw_yards_per_opportunity == 50
    assert splits.yards_per_route.isna().all()
    assert splits.coverage_data_label.eq("Based on 2022-2025 coverage data").all()
    excluded = c.player_splits([x], positions={"qb":"QB","wr":"CB"},
                              settings={"min_receiver_targets":25,"min_qb_attempts":50,
                                        "receiver_positions":["WR","TE","RB","FB"]})
    assert excluded.empty
    positions_filtered = c.player_splits([x], positions={"qb":"QB","wr":"CB"},
                              settings={"min_receiver_targets":1,"min_qb_attempts":1,
                                        "receiver_positions":["WR","TE","RB","FB"]})
    assert positions_filtered.role.eq("QB").all()


def test_fourth_expected_is_explicit_past_empirical_frequency():
    p = plays()
    p["down"] = 4
    p.loc[1,"play_type"] = "punt"
    cells, league = t.fourth_benchmark(p)
    assert league == .5
    assert all(0 <= value <= 1 for value in cells.values())


def test_qb_ngs_team_alias_and_missing_pressure_remains_missing(monkeypatch):
    p = plays().iloc[:1].copy()
    p["posteam"] = "LA"
    p["passer_player_id"], p["passer_player_name"] = "qb", "Example QB"
    p["rusher_player_id"] = None
    p["passing_yards"], p["air_yards"], p["complete_pass"] = 10, 12, 1
    data = {
        "player_stats": pd.DataFrame([dict(season=2026,week=1,position="QB",player_id="qb",player_display_name="Example QB")]),
        "ngs_passing": pd.DataFrame([dict(season=2026,week=1,team_abbr="LAR",player_gsis_id="qb",attempts=1,avg_time_to_throw=2.7)]),
    }
    monkeypatch.setattr(t, "cached", lambda source, season: data.get(source, pd.DataFrame()))
    result, pressures = t.qb_table(p,2026,2)
    assert result.iloc[0].time_to_throw == 2.7
    assert pd.isna(result.iloc[0].pressure_rate)
    assert pd.isna(result.iloc[0].ypa_under_pressure)
    assert pressures.empty
