"""Lists and polls never load whole simulations out of the job queue."""
from contextlib import contextmanager
import json
import os
import psycopg
import pytest
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from src import workflow_store as queue


@pytest.fixture
def db(monkeypatch):
    if not os.getenv("DATABASE_URL") or os.getenv("REPLIT_DEPLOYMENT") == "1":
        pytest.skip("Development-only session-local database test")
    conn = psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
    try:
        conn.execute("CREATE TEMP TABLE ledger_workflow_jobs(id bigserial PRIMARY KEY,slot text UNIQUE,kind text,"
                     "game_id text,season int,week int,status text,progress real,message text,error text,"
                     "planned_at timestamptz,started_at timestamptz,finished_at timestamptz,heartbeat_at timestamptz,"
                     "payload jsonb DEFAULT '{}',result jsonb,logs jsonb DEFAULT '[]')")
        @contextmanager
        def connect():
            with conn.transaction():
                yield conn
        monkeypatch.setattr(queue.store, "connect", connect)
        yield conn
    finally:
        conn.rollback()
        conn.close()


BIG = {"official": {"draws": list(range(50_000))}, "simmed_at": "t", "bundle_id": "b", "message": "Published: A +3"}


def add(conn, slot, kind, gid=None, status="done", result=None, payload=None, logs=None, week=10):
    conn.execute("INSERT INTO ledger_workflow_jobs(slot,kind,game_id,season,week,status,result,payload,logs) "
                 "VALUES(%s,%s,%s,2026,%s,%s,%s,%s,%s)",
                 (slot, kind, gid, week, status, Jsonb(result or {}), Jsonb(payload or {}), Jsonb(logs or [])))


def test_brief_rows_are_small_and_keep_what_the_pages_show(db):
    add(db, "a", "news", "g", result=BIG, payload={"confirmed": True, "inputs": {"players": list(range(5000))}})
    add(db, "b", "admin", None, result={"official_by_game": {"g": BIG}, "completed": ["g"], "message": "Simmed 1"},
        payload={"admin_action": "simulate_week"})
    add(db, "c", "news", "other", status="failed", logs=[f"line {i}" for i in range(40)])
    rows = queue.jobs_brief(2026, 10)
    assert [r["slot"] for r in rows] == ["c", "b", "a"]
    assert len(json.dumps(rows, default=str)) < 4000
    news = rows[2]
    assert news["result"] == {"simmed_at": "t", "bundle_id": "b", "message": "Published: A +3"}
    assert news["payload"] == {"confirmed": True}
    assert rows[1]["result"]["completed"] == ["g"] and "official_by_game" not in rows[1]["result"]
    # Only a failed job carries a log tail, and only its last lines.
    assert rows[0]["logs"] == [f"line {i}" for i in range(28, 40)] and news["logs"] == []
    # One game's history includes the week sims that covered it.
    assert [r["slot"] for r in queue.jobs_brief(2026, 10, game_id="g")] == ["b", "a"]


def test_slot_lookups_are_not_limited_to_recent_jobs(db):
    add(db, "weekly-first:2026:10:tue", "weekly")
    for i in range(300):
        add(db, f"manual:{i}", "news", "g")
    assert len(queue.jobs_brief(2026, 10)) == 250
    assert [r["slot"] for r in queue.slot_rows("weekly-first:2026:10")] == ["weekly-first:2026:10:tue"]
    assert "weekly-first:2026:10:tue" in queue.slots(2026, 10) and len(queue.slots(2026, 10)) == 301


def test_dismiss_failed_hides_every_failed_run_of_the_week_and_nothing_else():
    import os, pytest, psycopg
    if not os.getenv("DATABASE_URL"):
        pytest.skip("needs a database")
    from psycopg.types.json import Jsonb
    from src import workflow_store as queue
    season, week = 2031, 7
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        conn.execute("DELETE FROM ledger_workflow_jobs WHERE season=%s", (season,))
        ids = {}
        for name, status, wk in (("f1", "failed", week), ("f2", "failed", week), ("ok", "done", week),
                                 ("run", "running", week), ("other", "failed", week+1)):
            ids[name] = conn.execute(
                "INSERT INTO ledger_workflow_jobs(slot,kind,season,week,game_id,status,payload) "
                "VALUES(%s,'admin',%s,%s,NULL,%s,%s) RETURNING id",
                (f"test-dismiss:{name}", season, wk, status, Jsonb({}))).fetchone()[0]
    try:
        assert sorted(queue.dismiss_failed(season, week)) == sorted([ids["f1"], ids["f2"]])
        assert queue.dismiss_failed(season, week) == []
        rows = {j["id"]: j for j in queue.jobs_brief(season, week)}
        assert rows[ids["f1"]]["payload"]["dismissed"] is True and rows[ids["f2"]]["payload"]["dismissed"] is True
        assert "dismissed" not in rows[ids["ok"]]["payload"] and "dismissed" not in rows[ids["run"]]["payload"]
        assert "dismissed" not in queue.get(ids["other"])["payload"]
    finally:
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
            conn.execute("DELETE FROM ledger_workflow_jobs WHERE season=%s", (season,))
