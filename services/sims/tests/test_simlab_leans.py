"""Grading/lean provenance regressions; no paid requests."""
import copy
from datetime import datetime, timezone
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest

from src.simlab_record import grade_record, graded_text, edge_summary
from src.simlab_leans import empirical, probability, strength, build, grade, implied
from src.simlab_market_data import ODDS_COLUMNS


def game(**kwargs):
    return pd.Series(dict(game_id="2026_08_LV_NYJ", season=2026, week=8, home_team="NYJ", away_team="LV",
                          gameday="2026-11-01", gametime="13:00", home_score=33, away_score=38, **kwargs))


def observation(at="2026-11-01T08:02:00Z"):
    return dict(game_id="2026_08_LV_NYJ", tier="Unlocked", saved_at=at, as_of=at, model_version="frozen",
                market=dict(spread=1., total=44.5, quoted_at="2026-10-26T18:36:00Z"),
                results=dict(simmed_at=at, summary=dict(projected_margin=4., projected_total=45.8)))


def history(at="2026-11-01T08:43:00Z", total=46):
    rows = [dict.fromkeys(ODDS_COLUMNS) for _ in range(2)]
    for index, row in enumerate(rows):
        row.update(game_id="2026_08_LV_NYJ", book=str(index), pull_timestamp=at,
                   home_spread=-1.5, total=total)
    return pd.DataFrame(rows)


def quotes(at="2026-11-01T08:43:00Z"):
    return [dict(game_id="2026_08_LV_NYJ", market=market, side=side, number=line, price=-110,
                 book=book, pulled_at=at, source_updated_at=at) for market, side, line, book in
            [("spreads", "home", -1.5, "DraftKings"), ("spreads", "away", 1.5, "DraftKings"),
             ("totals", "over", 46., "DraftKings"), ("totals", "under", 46., "DraftKings"),
             ("totals", "over", 46.5, "FanDuel"), ("totals", "under", 46.5, "FanDuel")]]


def test_lv_nyj_last_sim_under_46_l_not_old_over_445_w():
    obs = observation()
    post = observation("2026-11-01T18:00:00Z")
    post["results"]["summary"]["projected_total"] = 100
    before = copy.deepcopy([obs, post])
    frame = grade_record(pd.DataFrame([game()]), [], [obs, post], history())
    row = frame.iloc[0].to_dict()
    assert row["ou_direction"] == "Under" and row["line_total"] == 46 and row["ou_result"] == "L"
    assert row["sim_timestamp"] == obs["saved_at"]
    assert "Under 46.0 · L" in graded_text(row)
    assert not row["total_fallback"]
    assert [obs, post] == before
    assert "No edge" in edge_summary(frame).Group.values


def test_quote_at_kickoff_and_after_never_used():
    h = pd.concat([history(), history("2026-11-01T18:00:00Z", 99),
                   history("2026-11-01T18:01:00Z", 98)])
    row = grade_record(pd.DataFrame([game()]), [], [observation()], h).iloc[0]
    assert row.line_total == 46


def test_no_later_pull_falls_back_to_sim_market_and_flags_each_market():
    row = grade_record(pd.DataFrame([game()]), [], [observation()], history("2026-10-30T08:00:00Z")).iloc[0]
    assert row.line_total == 44.5 and row.ou_result == "W" and row.total_fallback
    assert "fallback" in row.total_source
    assert row.total_timestamp == "2026-10-26T18:36:00Z"


def test_retro_snapshot_is_not_replaced_by_later_lines():
    obs = observation()
    obs["tier"] = "Retro"
    row = grade_record(pd.DataFrame([game()]), [], [obs], history()).iloc[0]
    assert row.line_total == 44.5


@pytest.mark.parametrize("edge,tag", [(0, "No lean"), (.49, "No lean"), (.5, "Slight"), (1.5, "Lean"),
                                     (2.99, "Lean"), (3, "Strong")])
def test_strength_thresholds(edge, tag):
    assert strength(edge) == tag


def test_empirical_probabilities_preserve_push_mass_and_best_book():
    obs = observation()
    result = obs["results"]
    result["lean_distributions"] = dict(spread=empirical([-3, 0, 2, 5]), total=empirical([40, 44, 46, 50]))
    leans = build(game(), result, quotes(), timestamp="2026-11-01T08:43:00Z")
    spread, total = leans
    assert spread["pick"] == "NYJ -1.5" and spread["probability"] == .5
    assert total["pick"] == "Under 46.5" and total["book"] == "FanDuel" and total["probability"] == .75
    assert probability(empirical([40, 46, 50]), 46, "Under") == 1/3
    assert probability({}, 46, "Under") is None


def test_prop_devig_probability_ranking_and_minimum():
    result = observation()["results"]
    result["lean_distributions"] = {"players": {"p": {"receiving_yards": empirical([0, 50, 60, 70])}}}
    prop = dict(player_id="p", player_name="Goedert", stat="receiving_yards", line=49.5,
                over_price=-115, under_price=-105, book="BetMGM", timestamp="2026-11-01T08:43:00Z")
    rows = build(game(), result, [], [prop])
    assert len(rows) == 1 and rows[0]["probability"] == .75
    assert rows[0]["probability_edge"] == pytest.approx(.75-implied(-115)/(implied(-115)+implied(-105)))
    result["lean_distributions"] = {}
    assert build(game(), result, [], [prop]) == []


def test_lean_grading_uses_last_available_pre_kickoff_best_lines():
    obs = observation()
    rows = grade(game(), obs, quotes()+quotes("2026-11-01T18:00:00Z"), [])
    assert rows[1]["pick"] == "Under 46.5" and rows[1]["result"] == "L"
    assert rows[0]["result"] == "L"
    assert not rows[0]["sim_time_fallback"]
    assert grade(game(), observation("2026-11-01T18:00:00Z"), quotes(), []) == []


def test_prop_missing_final_is_pending_and_nflverse_stat_grades():
    obs = observation()
    obs["results"]["lean_distributions"] = {"players": {"p": {"receptions": empirical([6, 7, 8])}}}
    prop = dict(player_id="p", player_name="Receiver", stat="receptions", line=5.5,
                over_price=-110, under_price=-110, book="Book", timestamp="2026-11-01T09:00:00Z")
    pending = [r for r in grade(game(), obs, [], [prop]) if r["market"] == "Props"]
    assert pending[0]["result"] == ""
    graded = [r for r in grade(game(), obs, [], [prop], {"p": {"receptions": 6}}) if r["market"] == "Props"]
    assert graded[0]["result"] == "W"


def test_weather_past_skips_network_and_metadata_failure_isolated(monkeypatch):
    from src import weather
    fetch = Mock(side_effect=AssertionError("No past-game forecast request"))
    monkeypatch.setattr(weather, "_hourly", fetch)
    g = dict(game(), stadium="MetLife Stadium", roof="outdoors")
    result = weather.kickoff_weather(g)
    assert "Game has started" in result["source"] and "ValueError" not in result["source"]
    fetch.assert_not_called()
    broken = weather.kickoff_weather({**g, "roof": None})
    assert broken["temperature"] == 70 and "ValueError" not in broken["source"]


def test_prop_api_disabled_makes_no_calls(monkeypatch):
    from src import simlab_prop_market as props
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "false")
    connect = Mock(side_effect=AssertionError("DB must not be reached"))
    monkeypatch.setattr(props.store, "connect", connect)
    with pytest.raises(ValueError, match="disabled"):
        props.refresh(game(), [])
    connect.assert_not_called()


def test_props_are_on_by_default(monkeypatch):
    from src import simlab_prop_market as props
    monkeypatch.delenv("MARKET_PLAYER_PROPS_ENABLED", raising=False)
    assert props.enabled()
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "false")
    assert not props.enabled()
