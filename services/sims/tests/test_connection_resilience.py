"""Long jobs and concurrent display polling cannot consume every HTTP lease."""
from contextlib import contextmanager
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest

from src import simlab_store as db, workflow_worker
from src.admin_service import AdminService


def test_worker_lock_bypasses_exhausted_api_pool(monkeypatch):
    class Exhausted:
        def connection(self):
            pytest.fail("Worker lock borrowed a request pool connection")

    monkeypatch.setattr(db, "_api_pool", Exhausted())
    monkeypatch.setenv("DATABASE_URL", "postgresql://unused/unused")
    captured = {}
    sentinel = object()
    def connect(*args, **kwargs):
        captured.update(kwargs)
        return sentinel
    monkeypatch.setattr(db.psycopg, "connect", connect)
    assert db.worker_lock_connection() is sentinel
    assert captured["connect_timeout"] == 5
    assert "statement_timeout=30000" in captured["options"]
    assert "lock_timeout=5000" in captured["options"]


@pytest.mark.parametrize("lane", ["compute", "operations", "media"])
def test_lane_retains_dedicated_lock_through_child_execution(monkeypatch, lane):
    held = []
    queries = []
    class Cursor:
        def __init__(self, value):
            self.value = value
        def fetchone(self):
            return self.value
    class Conn:
        def execute(self, query, params=None):
            queries.append((query, params))
            if "pg_try_advisory_lock" in query:
                return Cursor({"ok": True})
            if "FOR UPDATE SKIP LOCKED" in query:
                return Cursor({"id": 123})
            return Cursor(None)
        def commit(self):
            pass
    @contextmanager
    def dedicated():
        held.append(True)
        try:
            yield Conn()
        finally:
            held.pop()
    monkeypatch.setattr(db, "worker_lock_connection", dedicated)
    monkeypatch.setattr(db, "connect", lambda: pytest.fail("Lane used HTTP pool"))
    def child(job):
        assert held and job["id"] == 123
        assert not any("pg_advisory_unlock" in q for q, _ in queries)
    monkeypatch.setattr(workflow_worker, "execute", child)
    workflow_worker.tick(lane)
    assert not held
    assert "pg_advisory_unlock" in queries[-1][0]


def test_cold_polling_builds_same_view_only_once():
    service = AdminService(None)
    entered, release, follower_waiting = threading.Event(), threading.Event(), threading.Event()
    calls = []
    def build():
        calls.append(1)
        entered.set()
        assert release.wait(2)
        return {"value": "shared"}
    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(service.memo, "same", build)
        assert entered.wait(1)
        original = service.inflight[(0, "same")]
        class ObservedEvent:
            def wait(self, timeout):
                follower_waiting.set()
                return original.wait(timeout)
        service.inflight[(0, "same")] = ObservedEvent()
        second = executor.submit(service.memo, "same", build)
        assert follower_waiting.wait(1)
        release.set()
        assert first.result() == second.result() == {"value": "shared"}
    assert len(calls) == 1


def test_cold_view_waits_for_a_builder_slot_instead_of_failing():
    """Right after a click the cache is cold and several views load at once."""
    import threading
    service = AdminService(None)
    assert service.display_slots.acquire(False)
    assert service.display_slots.acquire(False)
    threading.Timer(.2, service.display_slots.release).start()
    try:
        assert service.memo("cold", lambda: {"ok": True}) == {"ok": True}
        assert not service.inflight
    finally:
        service.display_slots.release()


def test_cold_view_wait_is_bounded_and_starts_no_extra_work():
    service = AdminService(None)
    service.cold_wait = .05
    assert service.display_slots.acquire(False)
    assert service.display_slots.acquire(False)
    try:
        with pytest.raises(RuntimeError, match="busy"):
            service.memo("cold", lambda: pytest.fail("Started an unbounded display builder"))
        assert not service.inflight
    finally:
        service.display_slots.release()
        service.display_slots.release()
    assert service.memo("cold", lambda: {"ok": True}) == {"ok": True}


def test_queueing_a_job_keeps_unrelated_views_warm():
    service = AdminService(None)
    service.memo(("record", "b"), lambda: {"v": 1})
    service.memo(("state", "b", 2026, 10), lambda: {"v": 1})
    service.clear(queue_only=True)
    assert service.memo(("record", "b"), lambda: pytest.fail("rebuilt an unrelated view")) == {"v": 1}
    assert service.memo(("state", "b", 2026, 10), lambda: {"v": 2}) == {"v": 2}
