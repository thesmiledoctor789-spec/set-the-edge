"""Period selection regression; never run inference or touch real records."""
import pandas as pd
import pytest
from src import admin_jobs, publish_model, simlab


def setup(monkeypatch, week=10):
    b = dict(season=2026, week=week, bundle_id="test", trade_reconciliation={"version":1}, fixtures=pd.DataFrame([
        dict(season=2026, week=w, game_id=f"2026_{w:02d}_A_B",
             home_team="B", away_team="A", gameday="2099-11-10", gametime="13:00") for w in (9, 10)]))
    monkeypatch.setattr(publish_model, "load_model", lambda: b)
    monkeypatch.setattr(admin_jobs.queue, "update", lambda *a, **kw: None)
    monkeypatch.setattr(admin_jobs.queue, "log", lambda *a: None)
    monkeypatch.setattr(simlab, "default_inputs", lambda *a: {})
    calls = []
    monkeypatch.setattr(simlab, "run_and_save", lambda b, gid, inputs:
                        (calls.append(gid) or dict(inputs=inputs, summary={}), {}))
    job = dict(id=1, season=2026, week=10, payload=dict(
        admin_action="simulate_week", season=2026, week=10))
    return b, job, calls


def test_selected_week_only(monkeypatch):
    _, job, calls = setup(monkeypatch)
    result = admin_jobs.execute(job)
    assert calls == ["2026_10_A_B"]
    assert result["message"] == "Simmed 1 games, 2026 Week 10"
    assert result["completed"] == calls


def test_stale_bundle_fails_without_simulating(monkeypatch):
    _, job, calls = setup(monkeypatch, week=9)
    with pytest.raises(ValueError, match="weekly refresh"):
        admin_jobs.execute(job)
    assert not calls


def test_old_misqueued_job_fails(monkeypatch):
    _, job, calls = setup(monkeypatch)
    job["week"] = 9
    with pytest.raises(ValueError, match="queued job"):
        admin_jobs.execute(job)
    assert not calls


def test_past_week_cannot_report_success_or_write(monkeypatch):
    b, job, calls = setup(monkeypatch)
    b["fixtures"]["gameday"] = "2000-01-01"
    with pytest.raises(ValueError, match="No eligible"):
        admin_jobs.execute(job)
    assert not calls


def test_period_is_mandatory():
    with pytest.raises(ValueError, match="explicit"):
        admin_jobs.selected_period({})


def test_player_overrides_do_not_shadow_name_key(monkeypatch):
    from types import SimpleNamespace
    from src import player_project
    players = pd.DataFrame([dict(player_id="qb", player_name="Test QB",
                                 position="QB", is_out=False)])
    data = SimpleNamespace(snapshot=lambda *a: players.copy())
    monkeypatch.setattr(player_project, "availability", lambda p, *a, **kw: p)
    result, _, _ = player_project.prepare_team(
        data, None, season=2026, week=10, team="BAL", opponent="PIT",
        qb_name="Test QB", cutoff="2026-11-10",
        overrides=pd.DataFrame([dict(name_key="testqb")]), identity_only=True)
    assert result.is_starting_qb.all()
