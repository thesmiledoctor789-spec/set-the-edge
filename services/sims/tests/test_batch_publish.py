"""No external calls or official writes: isolate writer dependencies."""
import copy
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock
import pandas as pd
import pytest
from src import admin_batch_publish as batch, market_freshness as fresh

NOW = datetime.now(timezone.utc)


def quote(age=0):
    return dict(consensus_spread=2.5, consensus_total=49.5,
                odds_pull_timestamp=NOW-timedelta(hours=age))


def draft():
    return dict(qbs={"NE": "Drake Maye", "DET": "Jared Goff"}, players=[],
        weather=dict(temperature=70, wind=0, precipitation=0, roof="dome"),
        manual_spread=2.5, manual_total=49.5)


@pytest.mark.parametrize("age,blocked", [(0, False), (5.99, False), (6.01, True)])
def test_publish_age_default_six_hours(monkeypatch, age, blocked):
    monkeypatch.delenv("MARKET_PUBLISH_MAX_AGE_HOURS", raising=False)
    error = fresh.reason(quote(age), now=NOW)
    assert bool(error) == blocked
    if error:
        assert "Update lines before publishing" in error


def test_publish_age_config_and_missing_market(monkeypatch):
    monkeypatch.setenv("MARKET_PUBLISH_MAX_AGE_HOURS", "2")
    assert "limit 2 hours" in fresh.reason(quote(3), now=NOW)
    assert fresh.reason(dict(odds_pull_timestamp=NOW), now=NOW)
    assert fresh.reason(quote(-1), now=NOW)
    with pytest.raises(ValueError):
        fresh.require_reviewed_market(dict(market=fresh.identity(quote())), dict(quote(), consensus_spread=3))
    mixed = dict(quote(), spread_pull_timestamp=NOW-timedelta(hours=8),
                 total_pull_timestamp=NOW)
    assert "for spread" in fresh.reason(mixed, now=NOW)
    assert "for moneyline" in fresh.reason(
        dict(quote(), moneyline_pull_timestamp=NOW-timedelta(hours=8)), now=NOW)


def test_current_final_ready_despite_advisory_changes(monkeypatch):
    game = pd.Series(dict(home_team="DET", away_team="NE", gameday="2099-11-15", gametime="13:00"))
    before = draft()
    snapshot = dict(bundle_id="b", inputs=before, simmed_at="final")
    saved = dict(bundle_id="b", results=dict(simmed_at="final"))
    b = dict(bundle_id="b", errors=[])
    assert batch.blockers(b, game, snapshot, before, saved, quote(), now=NOW) == []
    changed = copy.deepcopy(before)
    changed["qbs"]["NE"] = "Other"
    assert any("qbs.NE" in x for x in batch.blockers(
        b, game, snapshot, changed, saved, quote(), now=NOW))


@pytest.fixture
def environment(monkeypatch):
    from src import publish_model, simlab, official_public, admin_lock_authority, simlab_market
    b = dict(bundle_id="b", season=2026, week=10)
    data = dict(bundle_id="b", season=2026, week=10, confirmation_phrase="PUBLISH 3 PICKS",
                ready=[dict(game_id=g, inputs=draft(), review=dict(identity="i", token="t"))
                       for g in ("one", "two", "three")])
    monkeypatch.setattr(batch, "retained", lambda _: data)
    monkeypatch.setattr(publish_model, "load_model", lambda: b)
    monkeypatch.setattr(publish_model, "model_manifest", lambda: dict(sha256=b["bundle_id"]))
    monkeypatch.setattr(simlab, "default_inputs", lambda *a, **kw: draft())
    monkeypatch.setattr(simlab, "fixture", lambda *a: pd.Series(dict(game_id=a[1])))
    monkeypatch.setattr(batch.db, "weather", lambda _: None)
    monkeypatch.setattr(batch.db, "picks", lambda: [])
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = None
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(batch.db, "connect", connect)
    checks = MagicMock()
    monkeypatch.setattr(admin_lock_authority, "require_current_final", checks)
    monkeypatch.setattr(simlab_market, "quotes", lambda *a: pd.DataFrame([quote()]))
    updates = MagicMock()
    monkeypatch.setattr(batch.queue, "update", updates)
    writer = MagicMock(side_effect=lambda b, gid, *a: (_ for _ in ()).throw(
        ValueError("QB changed")) if gid == "two" else 1)
    monkeypatch.setattr(official_public, "guarded_publish", writer)
    job = dict(id=9, payload=dict(preview_id="preview", confirmed=True, confirmation="PUBLISH 3 PICKS"))
    return SimpleNamespace(data=data, b=b, checks=checks, writer=writer, updates=updates, job=job)


def test_batch_failure_does_not_block_other_games_and_results_survive_brief_view(environment):
    from src.admin_service import job_view
    result = batch.execute(environment.job)
    assert (result["published"], result["failed"]) == (2, 1)
    assert [r["status"] for r in result["games"]] == ["published", "failed", "published"]
    assert environment.checks.call_count == 3
    assert environment.writer.call_count == 3
    view = job_view(dict(kind="admin", payload=dict(admin_action="publish_all_ready"),
                         result=result), brief=True)
    assert view["result"]["games"] == result["games"]
    assert view["result"]["failed"] == 1


def test_batch_rejects_changed_bundle_and_continues(environment):
    environment.b["bundle_id"] = "changed"
    result = batch.execute(environment.job)
    assert result["failed"] == 3
    environment.writer.assert_not_called()


def test_batch_exact_confirmation_and_idempotent_enqueue(environment, monkeypatch):
    command = dict(preview_id="x", confirmation="PUBLISH 3 PICKS", confirmed=True)
    enqueue = MagicMock(return_value=13)
    monkeypatch.setattr(batch.queue, "enqueue", enqueue)
    assert batch.enqueue(command) == dict(job_id=13)
    assert enqueue.call_args.kwargs["slot"] == "publish-all:x"
    for key, value in (("confirmation", "yes"), ("confirmed", False)):
        with pytest.raises(ValueError, match="exact"):
            batch.enqueue(dict(command, **{key: value}))


def test_already_published_game_is_never_rewritten(environment, monkeypatch):
    monkeypatch.setattr(batch.db, "picks", lambda: [dict(game_id="one")])
    result = batch.execute(environment.job)
    assert result["games"][0]["status"] == "failed"
    assert "left unchanged" in result["games"][0]["message"]
    assert all(call.args[1] != "one" for call in environment.writer.call_args_list)


def test_retry_skips_retained_per_game_successes(environment):
    environment.job["result"] = dict(games=[dict(game_id="one", status="published", message="Published")])
    result = batch.execute(environment.job)
    assert len(result["games"]) == 3
    assert all(call.args[1] != "one" for call in environment.writer.call_args_list)


def test_preview_lists_ready_and_blocked_with_current_market_and_no_writer(monkeypatch):
    from src import simlab, admin_lock_authority, public_publish, official_public, simlab_market
    rows = [dict(game_id=g, home_team="DET", away_team="NE", season=2026, week=10,
                 gameday="2099-11-15", gametime="13:00") for g in ("ready", "blocked")]
    b = dict(bundle_id="b", season=2026, week=10, errors=[], fixtures=pd.DataFrame(rows))
    inputs = draft()
    snapshot = dict(bundle_id="b", inputs=inputs, simmed_at="final")
    saved = {r["game_id"]: dict(bundle_id="b", results=dict(simmed_at="final")) for r in rows}
    service = SimpleNamespace(saved=lambda _: saved, defaults=lambda *a: copy.deepcopy(inputs))
    monkeypatch.setattr(batch.queue, "latest_official",
        lambda gid: dict(result=snapshot) if gid == "ready" else None)
    monkeypatch.setattr(batch.db, "picks", lambda: [])
    monkeypatch.setattr(admin_lock_authority, "require_current_final", lambda *a: None)
    monkeypatch.setattr(simlab, "lock_review", lambda *a, **kw:
        dict(result=dict(summary={}), identity="identity", token="token"))
    monkeypatch.setattr(simlab_market, "quotes", lambda *a:
        pd.DataFrame([dict(quote(), game_id=r["game_id"]) for r in rows]))
    serializer = MagicMock(return_value={})
    monkeypatch.setattr(public_publish, "snapshot", serializer)
    picks = dict(spread=dict(pick="DET -2.5", market=-2.5, tag="strong"),
                 total=dict(pick="Over", market=49.5, tag="lean"),
                 winner=dict(pick="DET", market=0.6, tag="close"))
    monkeypatch.setattr(official_public, "evaluate", lambda *a: dict(picks=picks))
    writer = MagicMock(side_effect=AssertionError("A preview must not publish"))
    monkeypatch.setattr(official_public, "guarded_publish", writer)
    conn = MagicMock()
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(batch.db, "connect", connect)
    result = batch.preview(service, b, 2026, 10)
    assert [r["game_id"] for r in result["ready"]] == ["ready"]
    assert result["not_ready"][0]["game_id"] == "blocked"
    assert "No completed Final" in result["not_ready"][0]["reasons"][0]
    assert result["confirmation_phrase"] == "PUBLISH 1 PICKS"
    assert result["ready"][0]["qbs"] == inputs["qbs"]
    assert result["ready"][0]["final_time"] == "final"
    assert [p["market"] for p in result["ready"][0]["picks"]] == ["spread", "total", "winner"]
    assert serializer.call_args.kwargs["line_history"][0]["spread"] == 2.5
    approved = conn.execute.call_args.args[1][1].obj["ready"][0]
    assert approved["review"]["market"] == fresh.identity(quote())
    writer.assert_not_called()


def test_expired_preview_is_rejected(monkeypatch):
    from uuid import uuid4
    conn = MagicMock()
    conn.execute.return_value.fetchone.return_value = dict(payload=dict(
        expires_at=(NOW-timedelta(minutes=1)).isoformat()))
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(batch.db, "connect", connect)
    with pytest.raises(ValueError, match="expired"):
        batch.retained(str(uuid4()))


def test_final_refuses_stale_lines_before_simulating(monkeypatch):
    from src import workflow_actions as stage, simlab, simlab_market, trade_adjustments
    game = pd.Series(dict(game_id="g", home_team="DET", away_team="NE"))
    monkeypatch.setattr(simlab, "fixture", lambda *a: game)
    monkeypatch.setattr(simlab, "assert_ready", lambda *a: None)
    monkeypatch.setattr(trade_adjustments, "require_qb_check", lambda *a: None)
    monkeypatch.setattr(stage, "market", lambda *a: None)
    monkeypatch.setattr(stage.queue, "update", lambda *a, **kw: None)
    monkeypatch.setattr(simlab_market, "quotes", lambda *a: pd.DataFrame([quote(1)]))
    monkeypatch.setattr(simlab, "default_inputs", lambda *a: draft())
    inference = MagicMock(side_effect=AssertionError("Must refuse before simulation"))
    monkeypatch.setattr(simlab, "simulate", inference)
    with pytest.raises(ValueError, match="Lines are"):
        stage.run_stage(dict(id=1, kind="final", game_id="g", payload={}),
                        dict(season=2026, week=10), sources_refreshed=True)
    inference.assert_not_called()
