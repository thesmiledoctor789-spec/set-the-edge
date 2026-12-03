from contextlib import contextmanager
from src import admin_queue_schema as schema


class Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0]


def install(monkeypatch, denied=(), missing=False):
    calls = []

    class Connection:
        def execute(self, statement, params=None):
            calls.append((statement, params))
            if params is None:
                return Result([] if missing else [
                    dict(conname="ledger_workflow_jobs_kind_check", expression="kind IN ('weekly','admin')")])
            return Result([dict(accepted=params[0] not in denied)])

    @contextmanager
    def connect():
        yield Connection()

    monkeypatch.setattr(schema.db, "connect", connect)
    return calls


def test_all_kinds_checked_without_writes(monkeypatch):
    calls = install(monkeypatch)
    assert schema.check()["ok"]
    assert {params[0] for _, params in calls if params} == schema.KINDS
    assert all(str(statement).startswith(("SELECT", "Composed")) for statement, _ in calls)


def test_rejected_kinds_named_in_diagnostics_and_startup(monkeypatch, caplog):
    install(monkeypatch, denied={"admin", "news"})
    assert schema.check()["rejected"] == ["admin", "news"]
    schema.startup_check()
    assert "Database would reject job kinds: admin, news" in caplog.text


def test_missing_constraint_fails(monkeypatch):
    install(monkeypatch, missing=True)
    assert not schema.check()["ok"]


def test_unavailable_check_does_not_prevent_login(monkeypatch, caplog):
    def fail():
        raise RuntimeError("offline")
    monkeypatch.setattr(schema, "check", fail)
    schema.startup_check()
    assert "compatibility is unknown" in caplog.text
