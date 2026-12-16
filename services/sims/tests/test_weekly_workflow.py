"""Workflow behavior only. No network, real DB, model fitting or paid pulls."""
from datetime import datetime, timezone
import copy
from types import SimpleNamespace
from unittest.mock import Mock

import pandas as pd
import pytest

from src import workflow_plan as plan, workflow_store as queue


def game(day="2026-11-05", clock="20:15"):
    # Existing schedule times are US Eastern. Scheduling uses the shared helper.
    return pd.Series(dict(game_id="2026_09_LV_SF", gameday=day, gametime=clock,
                          home_team="SF", away_team="LV", season=2026, week=9))


@pytest.mark.parametrize("day", ["2026-11-05", "2026-11-07", "2026-11-08", "2026-11-09"])
def test_stages_are_relative_to_each_kickoff(day):
    slots = plan.game_stages(game(day))
    local_ko = plan.kickoff_time(game(day)).astimezone(plan.CT)
    assert slots["initial"].astimezone(plan.CT).hour == 10
    assert (local_ko.date()-slots["initial"].astimezone(plan.CT).date()).days == 2
    assert slots["final"].astimezone(plan.CT).hour == 18
    assert (local_ko-slots["game_day"]).total_seconds() == 3*3600
    assert all(v.tzinfo for v in slots.values())


def test_weekly_and_injury_schedule_obey_ct_dst():
    assert plan.weekly_slot(datetime(2026, 10, 28, 15, tzinfo=timezone.utc)).hour == 11
    assert plan.weekly_slot(datetime(2026, 11, 4, 15, tzinfo=timezone.utc)).hour == 12
    assert plan.injury_slot(datetime(2026, 11, 3, 15, tzinfo=timezone.utc)) is None
    assert plan.injury_slot(datetime(2026, 11, 4, 13, tzinfo=timezone.utc)) is None
    assert plan.injury_slot(datetime(2026, 11, 4, 15, tzinfo=timezone.utc)).hour == 14


def test_invalid_stage_offsets_fail_explicitly(monkeypatch):
    monkeypatch.setenv("WORKFLOW_INITIAL_DAYS", "0")
    with pytest.raises(ValueError):
        plan.game_stages(game())


def test_news_confirmation_before_any_database_operation(monkeypatch):
    connect = Mock(side_effect=AssertionError("No database call expected"))
    monkeypatch.setattr(queue.store, "connect", connect)
    with pytest.raises(ValueError, match="Confirm"):
        queue.enqueue("news", 2026, 9, "2026_09_LV_SF")
    with pytest.raises(ValueError, match="Unknown"):
        queue.enqueue("lock", 2026, 9, "2026_09_LV_SF")
    connect.assert_not_called()


def test_credits_are_shared_by_identical_stage_times(monkeypatch):
    from src import simlab_market
    monkeypatch.setattr(simlab_market, "status", lambda: {"remaining": 200})
    b = {"fixtures": pd.DataFrame([game(), game()])}
    result = plan.credit_plan(b)
    assert result["calls"] == 3
    assert result["credits"] == 9
    assert result["remaining"] == 200


@pytest.mark.parametrize("prerequisite", [True, False])
def test_game_day_is_market_only_and_queues_kit(monkeypatch, prerequisite):
    from src import workflow_actions as a
    monkeypatch.setattr(a.simlab, "fixture", lambda *args: game())
    monkeypatch.setattr(a.simlab, "assert_ready", lambda *args: None)
    monkeypatch.setattr(queue, "update", Mock())
    monkeypatch.setattr(queue, "enqueue", Mock(return_value=91))
    monkeypatch.setattr(queue, "latest_official", lambda *_: {"id": 7} if prerequisite else None)
    pull = Mock()
    monkeypatch.setattr(a, "market", pull)
    simulate = Mock(side_effect=AssertionError("Game-day must not simulate"))
    monkeypatch.setattr(a.simlab, "simulate", simulate)
    result = a.run_stage({"id": 8, "game_id": "2026_09_LV_SF", "kind": "game_day", "payload": {}},
                         {"season": 2026, "week": 9})
    assert result["kit_job_id"] == (91 if prerequisite else None)
    assert queue.enqueue.called == prerequisite
    if not prerequisite:
        assert result["kit_status"] == "blocked"
        assert "has not been simmed" in result["message"]
    simulate.assert_not_called()
    pull.assert_called_once()


def test_injury_refresh_retains_fitted_coefficients(monkeypatch):
    from src import workflow_weekly as w, workflow_assets, workflow_sources, publish_model
    from src import availability, player_usage, live_source_refresh, stale_overrides
    old_layer = SimpleNamespace()
    old = dict(season=2026, week=9, effects=SimpleNamespace(layer=old_layer, cache={"fit": [1.2, 3.4]}),
               efficiency=SimpleNamespace(data="old", availability_layer=old_layer,
                                          cb_effects=SimpleNamespace(layer=old_layer, cache={"fit": [2.5]})))
    monkeypatch.setattr(workflow_assets, "ensure_runtime", lambda: None)
    monkeypatch.setattr(workflow_sources, "restore_uploads", lambda: None)
    monkeypatch.setattr(publish_model, "load_model", lambda: copy.deepcopy(old))
    monkeypatch.setattr(w, "refresh_sources", Mock())
    monkeypatch.setattr(availability, "load_availability", Mock(side_effect=AssertionError("No historical rebuild")))
    monkeypatch.setattr(player_usage, "build_history", Mock(side_effect=AssertionError("No PBP rebuild")))
    monkeypatch.setattr(live_source_refresh, "refresh", lambda b: b)
    monkeypatch.setattr(stale_overrides, "flagged", lambda b: [])
    updated = w.refresh_injuries(2026, 9, publish=False)
    assert updated["effects"].cache == old["effects"].cache
    assert updated["efficiency"].cb_effects.cache == old["efficiency"].cb_effects.cache
    assert updated["effects"].layer is updated["efficiency"].availability_layer
    assert updated["efficiency"].data == "old"
    assert old["effects"].layer is old_layer
    w.refresh_sources.assert_called_once_with(2026, injuries_only=True)


def test_retained_forecast_cannot_silently_drift():
    from src.workflow_kit import _same_forecast
    summary = {k: .5 for k in ("win_probability_home", "projected_margin", "projected_total")}
    summary.update({f"{side}_{stat}_median": 25 for side in ("home", "away")
                    for stat in ("points", "passing_yards", "rushing_yards")})
    saved = {"summary": summary, "players": [{"player_id": "a", "passing_yards_median": 250}]}
    _same_forecast(saved, copy.deepcopy(saved))
    changed = copy.deepcopy(saved)
    changed["players"][0]["passing_yards_median"] = 251
    with pytest.raises(AssertionError):
        _same_forecast(saved, changed)


def test_job_logs_redact_provider_urls():
    from src.workflow_worker import redact
    text = redact("Failure https://example.test/?apiKey=private password=hidden token=secret")
    assert "private" not in text and "hidden" not in text and "secret" not in text


def test_unknown_upload_is_rejected_before_storage(monkeypatch):
    from src import workflow_sources
    with pytest.raises(ValueError):
        workflow_sources.save_upload()
    with pytest.raises(ValueError):
        workflow_sources.save_upload(coverage=b"x"*2_000_001)


def test_small_vm_refuses_weekly_fit_before_downloading_or_training(monkeypatch):
    from src import workflow_actions, workflow_weekly
    monkeypatch.setattr(workflow_actions, "runtime_status", lambda: {"memory_limit_mb": 1024})
    with pytest.raises(RuntimeError, match="no fit was started"):
        workflow_weekly.weekly(2026, 9)


def test_failed_phase_reports_its_own_cause():
    import sys
    from src.workflow_weekly import run_phase, phase_failure
    code = ("import sys; print('Refreshing'); "
            "raise RuntimeError('snap_counts 2026 download/cache failed: Connection reset by peer')")
    with pytest.raises(RuntimeError, match="Weekly players phase failed: snap_counts 2026 download/cache failed"):
        run_phase([sys.executable, "-c", code], "players")
    run_phase([sys.executable, "-c", "print('ok')"], "players")
    lines = ["PIPELINE ERROR: Completed pre-cutoff games missing PBP: 2026_11_AAA_BBB\n",
             "Traceback (most recent call last):\n",
             "RuntimeError: Weekly pipeline failed; previous bundle remains active\n",
             "Phase peak RSS: 900.0 MiB\n"]
    assert phase_failure(lines) == "Completed pre-cutoff games missing PBP: 2026_11_AAA_BBB"
