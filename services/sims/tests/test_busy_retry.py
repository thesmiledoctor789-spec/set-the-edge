"""A job blocked by the paid-request cooldown waits and retries; it does not fail."""
from contextlib import nullcontext
from src import workflow_run


def run(monkeypatch, job, error):
    calls = []
    class Conn:
        def execute(self, sql, params):
            calls.append((sql, params))
    monkeypatch.setattr("src.simlab_store.connect", lambda: nullcontext(Conn()))
    return workflow_run.wait_for_lines(job, error), calls


def test_cooldown_error_requeues_five_minutes_later(monkeypatch):
    waited, calls = run(monkeypatch, dict(id=7, payload={}),
                        "A paid market request was attempted within five minutes. Please wait.")
    assert waited and "status='queued'" in calls[0][0] and "5 minutes" in calls[0][0]
    assert calls[0][1][1].obj == {"busy_retries": 1} and calls[0][1][2] == 7


def test_other_errors_and_exhausted_retries_fail_normally(monkeypatch):
    assert run(monkeypatch, dict(id=7, payload={}), "No columns to parse from file") == (False, [])
    assert run(monkeypatch, dict(id=7, payload={"busy_retries": workflow_run.MAX_BUSY_RETRIES}),
               "A market update is already running.") == (False, [])
