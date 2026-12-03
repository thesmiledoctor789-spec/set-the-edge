"""Historical spend gates, resumption, timing, first/last logs, and early metrics."""

import json
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
import pytest

from src import config
from src.backtest_early import fair_snapshot_features, historical_lines, historical_unmatched_report
from src.early_metrics import evaluate_early, movement_statistics
from src.grade_log import print_logged_record, select_bet_records
from src.historical_backfill import historical_backfill, historical_plan
from src.odds import OddsError, load_snapshots, read_pulls

NOW = datetime(2026, 10, 1, tzinfo=timezone.utc)


def schedule():
    return pd.DataFrame([
        {"game_id": "2026_03_NYJ_CLE", "season": 2026, "week": 3, "game_type": "REG",
         "home_team": "CLE", "away_team": "NYJ", "gameday": "2026-09-24", "gametime": "20:15"},
        {"game_id": "2026_03_DAL_PHI", "season": 2026, "week": 3, "game_type": "REG",
         "home_team": "PHI", "away_team": "DAL", "gameday": "2026-09-27", "gametime": "13:00"},
    ])


def board():
    return [{
        "id": event, "home_team": home, "away_team": away, "commence_time": kickoff,
        "bookmakers": [{"key": "fixture_book", "title": "Fixture",
            "markets": [
                {"key": "spreads", "outcomes": [{"name": home, "point": -3, "price": -110},
                                                {"name": away, "point": 3, "price": -110}]},
                {"key": "totals", "outcomes": [{"name": "Over", "point": 45, "price": -110},
                                               {"name": "Under", "point": 45, "price": -110}]},
            ]}],
    } for event, home, away, kickoff in (
        ("thursday", "Cleveland Browns", "New York Jets", "2026-09-25T00:15:00Z"),
        ("sunday", "Philadelphia Eagles", "Dallas Cowboys", "2026-09-27T17:00:00Z"),
    )]


@pytest.fixture
def backfill_args(tmp_path, monkeypatch):
    monkeypatch.setenv("ODDS_API_KEY", "offline-fixture-only")
    return dict(now=NOW, snapshots_path=tmp_path / "h.parquet",
                pulls_path=tmp_path / "h.jsonl", live_pulls_path=tmp_path / "live.jsonl")


def test_tuesday_friday_eastern_plan_and_future_skip():
    plan = historical_plan(schedule(), now=NOW)
    assert plan["requested_timestamp"].tolist() == [
        "2026-09-22T16:00:00+00:00", "2026-09-25T16:00:00+00:00",
    ]
    assert historical_plan(schedule(), now=datetime(2026, 9, 24, tzinfo=timezone.utc)).snapshot.tolist() == ["EARLY"]
    january = schedule().iloc[:1].copy()
    january["season"], january["week"], january["gameday"] = 2025, 18, "2026-01-04"
    winter = historical_plan(january, now=NOW)
    assert winter.iloc[0].requested_timestamp == "2025-12-30T17:00:00+00:00"


def test_prior_week_delayed_game_is_flagged_not_assumed_complete():
    prior = schedule().iloc[:1].copy()
    prior["week"], prior["gameday"], prior["gametime"] = 2, "2026-09-22", "19:00"
    plan = historical_plan(pd.concat([prior, schedule()]), now=NOW)
    week3 = plan.loc[plan.week.eq(3)].set_index("snapshot")
    assert not week3.loc["EARLY", "fair_information"]
    assert week3.loc["MIDWEEK", "fair_information"]
    assert "2026_03_NYJ_CLE" in week3.loc["EARLY", "unsafe_prior_games"]


def test_zero_approval_never_calls_api(backfill_args):
    result = historical_backfill(schedule(), fetcher=lambda _: pytest.fail("paid request"), **backfill_args)
    assert result["status"] == "approval_required"
    assert result["estimated_credits"] == 40
    with pytest.raises(OddsError, match="below"):
        historical_backfill(schedule(), approved_credits=20, fetcher=lambda _: pytest.fail("paid request"), **backfill_args)


def test_backfill_uses_two_whole_boards_preserves_rows_and_resumes(backfill_args):
    calls = []
    def fetch(params):
        assert params["regions"] == "us" and params["markets"] == "spreads,totals"
        assert "commenceTimeFrom" not in params
        calls.append(params["date"])
        return {"timestamp": params["date"], "data": board()}, {
            "x-requests-remaining": str(500 - 20 * len(calls)), "x-requests-last": "20",
        }, None
    result = historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    assert result["credits_used_this_run"] == 40 and result["remaining"] == 460
    assert len(calls) == 2
    history = load_snapshots(backfill_args["snapshots_path"])
    # Thursday game is in EARLY but not the Friday board.
    assert history.game_id.value_counts().to_dict() == {"2026_03_DAL_PHI": 2, "2026_03_NYJ_CLE": 1}
    before = history.copy()
    again = historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    assert again["pending_calls"] == 0 and len(calls) == 2
    assert again["remaining"] == 460 and again["credits_used_all_recorded_calls"] == 40
    pd.testing.assert_frame_equal(before, load_snapshots(backfill_args["snapshots_path"]))
    lines = historical_lines(schedule(), history, read_pulls(backfill_args["pulls_path"]), now=NOW)
    thursday_friday = lines.loc[lines.game_id.eq("2026_03_NYJ_CLE") & lines.snapshot.eq("MIDWEEK")].iloc[0]
    assert pd.isna(thursday_friday.snapshot_spread)
    assert thursday_friday.snapshot_status == "already_started"


def test_quota_reserve_stops_before_next_paid_call(backfill_args):
    backfill_args["live_pulls_path"].write_text(json.dumps({
        "pull_timestamp": "2026-09-01T00:00:00+00:00", "remaining": 49, "status": "ok",
    }) + "\n")
    calls = []
    def fetch(params):
        calls.append(1)
        return {"timestamp": params["date"], "data": board()}, {
            "x-requests-remaining": "29", "x-requests-last": "20",
        }, None
    result = historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    assert len(calls) == 1 and result["status"] == "quota_stopped"
    assert result["remaining"] == 29 and result["pending_calls"] == 1
    # Rerun under the same low quota: no repeated snapshot and no new paid call.
    historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    assert len(calls) == 1


def test_historical_access_error_stops_once_and_accounts_header(backfill_args, capsys):
    calls = []
    def fetch(params):
        calls.append(1)
        return None, {"x-requests-remaining": "500", "x-requests-last": "0"}, 401
    result = historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    assert result["status"] == "error" and len(calls) == 1
    assert result["credits_used_this_run"] == 0 and result["pending_calls"] == 2
    assert "offline-fixture-only" not in capsys.readouterr().out


@pytest.mark.parametrize("minutes", [-1, 16])
def test_future_or_excessively_old_response_timestamp_is_rejected(backfill_args, minutes):
    def fetch(params):
        stamp = pd.Timestamp(params["date"]) - timedelta(minutes=minutes)
        return {"timestamp": stamp.isoformat(), "data": board()}, {
            "x-requests-remaining": "480", "x-requests-last": "20",
        }, None
    result = historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    assert result["status"] == "error" and result["saved_snapshots"] == 0
    assert result["credits_used_this_run"] == 20


def test_previous_snapshot_recovered_after_interrupted_ledger_write(backfill_args, monkeypatch):
    import src.historical_backfill as module
    original = module._record_pull
    calls = []
    def fetch(params):
        calls.append(1)
        return {"timestamp": params["date"], "data": board()}, {
            "x-requests-remaining": "480", "x-requests-last": "20",
        }, None
    def interrupted(*args):
        raise OSError("simulated crash after parquet save")
    monkeypatch.setattr(module, "_record_pull", interrupted)
    with pytest.raises(OSError):
        historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    monkeypatch.setattr(module, "_record_pull", original)
    result = historical_backfill(schedule(), approved_credits=40, fetcher=fetch, **backfill_args)
    assert len(calls) == 1 and result["status"] == "quota_stopped"
    assert read_pulls(backfill_args["pulls_path"])[0]["status"] == "recovered"


def log_rows():
    base = {
        "game_id": "one", "prospective": "True", "kickoff_utc": "2026-09-27T17:00:00+00:00",
        "actual_margin": "7", "ats_result": "W", "ou_result": "W",
        "spread_clv": "1", "total_clv": "0",
    }
    return pd.DataFrame([
        {**base, "run_timestamp": "2026-09-22T16:00:00+00:00", "run_id": "first"},
        {**base, "run_timestamp": "2026-09-27T16:59:00+00:00", "run_id": "last",
         "ats_result": "L", "spread_clv": "-1"},
        {**base, "run_timestamp": "2026-09-27T17:00:00+00:00", "run_id": "at-kickoff", "prospective": "False"},
    ])


def test_official_first_and_last_pregame_records_are_separate(capsys):
    rows = log_rows()
    before = rows.copy()
    official, last = select_bet_records(rows)
    assert official.run_id.tolist() == ["first"] and last.run_id.tolist() == ["last"]
    print_logged_record(rows)
    output = capsys.readouterr().out
    assert "OFFICIAL BET RECORD" in output and "SEPARATE COMPARISON" in output
    assert "ATS: 1-0-0" in output and "ATS: 0-1-0" in output
    pd.testing.assert_frame_equal(rows, before)


def test_retrospective_first_is_not_promoted_to_a_later_bet():
    rows = log_rows()
    rows.loc[0, "prospective"] = "False"
    official, last = select_bet_records(rows)
    assert not official.iloc[0].prospective and last.iloc[0].run_id == "last"


def test_unknown_kickoff_and_postkickoff_rows_cannot_be_last_pregame():
    rows = log_rows()
    rows["kickoff_utc"] = ""
    assert select_bet_records(rows)[1].empty


def test_rescheduled_earlier_kickoff_uses_final_timing_without_mutating_log():
    rows = log_rows()
    rows["grading_kickoff_utc"] = "2026-09-27T16:00:00+00:00"
    official, last = select_bet_records(rows)
    assert last.run_id.tolist() == ["first"]
    assert rows.iloc[1].prospective == "True"  # The original field was not changed.


def test_kickoff_weather_and_realized_roof_do_not_enter_early_features():
    original = pd.DataFrame({"temperature": [20, 90], "wind": [1, 40],
                             "roof": ["open", "outdoors"], "dome": [0.0, 0.0]})
    fair = fair_snapshot_features(original)
    assert fair[["temperature", "wind"]].isna().all().all()
    assert fair.iloc[0].roof == "retractable_unspecified" and pd.isna(fair.iloc[0].dome)
    assert original.iloc[0].temperature == 20


def metric_rows():
    edges = np.array([-3.0, -2, -1, 1, 2, 3, 4])
    return pd.DataFrame({
        "game_id": [str(i) for i in range(len(edges))], "qb_mode": "pre_week",
        "season": 2023, "snapshot": "EARLY", "fair_information": True,
        "snapshot_spread": 0.0, "snapshot_total": 45.0,
        "projected_margin": edges, "projected_total": 45 + edges,
        "closing_spread": edges / 2, "closing_total": 45 + edges / 2,
        "actual_margin": 7.0, "actual_total": 50.0,
    })


def test_movement_regression_and_clv_signs_strict_thresholds():
    data = metric_rows()
    mae, records, movement, clv = evaluate_early(data)
    select = (movement.qb_mode.eq("pre_week") & movement.scope.eq("headline_holdout")
              & movement.snapshot.eq("EARLY") & movement.target.eq("margin"))
    row = movement.loc[select].iloc[0]
    assert row.slope == pytest.approx(0.5) and row.correlation == pytest.approx(1)
    assert row.slope_p_value < 0.001
    picked = clv.loc[clv.qb_mode.eq("pre_week") & clv.scope.eq("headline_holdout")
                     & clv.snapshot.eq("EARLY") & clv.target.eq("margin")].set_index("disagreement_threshold")
    assert picked.bets.to_dict() == {1.0: 5, 2.0: 3, 3.0: 1}
    assert picked["mean_simulated_clv"].gt(0).all()
    valid = records.loc[records.win_pct.notna()]
    assert valid.ci_low.le(valid.win_pct).all() and valid.ci_high.ge(valid.win_pct).all()


def test_fair_information_exclusions_and_matched_mae_samples():
    data = metric_rows()
    data.loc[0, "fair_information"] = False
    data.loc[1, "closing_spread"] = np.nan
    mae, records, _, _ = evaluate_early(data)
    row = mae.loc[mae.qb_mode.eq("pre_week") & mae.scope.eq("headline_holdout")
                  & mae.snapshot.eq("EARLY") & mae.target.eq("margin")].iloc[0]
    assert row.games == 5
    expected = data.loc[data.fair_information & data.closing_spread.notna()]
    assert row.snapshot_line_mae == pytest.approx((expected.actual_margin - expected.snapshot_spread).abs().mean())
    record = records.loc[records.qb_mode.eq("pre_week") & records.scope.eq("headline_holdout")
                         & records.target.eq("margin") & records.bucket.eq("all")].iloc[0]
    assert record.games == 6  # Closing missing does not erase an early bet result.


def test_empty_or_constant_movement_is_explicitly_not_a_significant_result():
    for edge, change in (([], []), ([1, 2], [1, 2]), ([1, 2, 3], [0, 0, 0])):
        result = movement_statistics(edge, change)
        assert result["status"] == "insufficient_variation"
        assert np.isnan(result["correlation_p_value"]) and np.isnan(result["slope"])


def test_unmatched_report_keeps_the_failed_mapping_and_identifies_target_pair():
    history = pd.DataFrame([{
        "pull_id": "pull", "event_id": "event", "game_id": None,
        "pull_timestamp": "2026-09-22T16:00:00+00:00", "home_team": "PHI", "away_team": "DAL",
        "commence_time": "2026-09-27T21:25:00+00:00", "book": "fixture",
    }])
    ledger = [{"pull_id": "pull", "season": 2026, "week": 3, "snapshot": "EARLY",
               "requested_timestamp": "2026-09-22T16:00:00+00:00"}]
    row = historical_unmatched_report(history, ledger, schedule()).iloc[0]
    assert row.target_week_candidate == "2026_03_DAL_PHI"
    assert row.reason == "target_week_team_pair_but_time_mismatch"
    assert history["game_id"].isna().all()  # Audit does not silently repair raw data.
