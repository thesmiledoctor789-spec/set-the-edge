"""Cutover preparation only: no production writes or real locks."""
from unittest.mock import MagicMock
from src import workflow_store as queue, workflow_worker as worker
from src.workflow_health import lane_sql, status
from src.admin_service import job_view


def test_historical_scalar_job_result_does_not_break_dashboards():
    job = dict(id=510, kind="admin", status="done", result=1)
    assert job_view(job)["result"] == {"value": 1}
    assert job_view(job, brief=True)["result"] == {}
    assert job["result"] == 1


def test_stale_final_gets_new_deduplicated_slot(monkeypatch):
    monkeypatch.setattr(queue, "latest_official", lambda _: {"result": {"bundle_id": "old"}})
    enqueue = MagicMock(return_value=19)
    monkeypatch.setattr(queue, "enqueue", enqueue)
    monkeypatch.setattr(queue, "get", lambda _: {"status": "queued"})
    assert queue.request_final(2026, 9, "2026_09_BUF_MIN", bundle_id="new") == 19
    assert enqueue.call_args.kwargs["slot"] == "2026_09_BUF_MIN:final:bundle:new"
    queue.request_final(2026, 9, "2026_09_BUF_MIN", bundle_id="new")
    assert enqueue.call_args.kwargs["slot"] == "2026_09_BUF_MIN:final:bundle:new"


def test_current_final_keeps_original_slot(monkeypatch):
    monkeypatch.setattr(queue, "latest_official", lambda _: {"id": 20, "result": {"bundle_id": "new"}})
    enqueue = MagicMock(return_value=20)
    monkeypatch.setattr(queue, "enqueue", enqueue)
    monkeypatch.setattr(queue, "get", lambda _: {"status": "done"})
    assert queue.request_final(2026, 9, "g", bundle_id="new") == 20
    enqueue.assert_not_called()


def test_lanes_keep_light_operations_out_of_compute():
    assert "'scores'" in lane_sql("operations")
    assert "'props'" in lane_sql("operations")
    assert lane_sql("media") == "kind='kit'"
    assert "NOT" in lane_sql("compute")


def test_worker_health_reports_missing_heartbeat(monkeypatch):
    connection = MagicMock()
    connection.execute.return_value.fetchall.return_value = [
        dict(id=1, status="running", heartbeat_age_seconds=301),
        dict(id=2, status="running", heartbeat_age_seconds=15),
        dict(id=3, status="queued", heartbeat_age_seconds=900),
    ]
    context = MagicMock()
    context.__enter__.return_value = connection
    monkeypatch.setattr("src.workflow_health.db.connect", lambda: context)
    result = status()
    assert not result["ok"]
    assert result["stale_job_ids"] == [1]


def test_claim_has_cross_lane_fence_and_stale_recovery(monkeypatch):
    connection = MagicMock()
    connection.execute.return_value.fetchone.side_effect = [{"ok": True}, None]
    context = MagicMock()
    context.__enter__.return_value = connection
    monkeypatch.setattr(worker.db, "connect", lambda: context)
    worker.tick("operations")
    sql = [c.args[0] for c in connection.execute.call_args_list]
    assert any("pg_advisory_xact_lock(739415)" in s for s in sql)
    recovery = next(s for s in sql if s.startswith("UPDATE"))
    assert "5 minutes" in recovery and "Interrupted" in recovery
    assert "'scores'" in recovery
    claim = next(s for s in sql if "SELECT * FROM ledger_workflow_jobs" in s)
    assert "active.game_id=ledger_workflow_jobs.game_id" in claim
    assert "weekly" in claim and "injuries" in claim
