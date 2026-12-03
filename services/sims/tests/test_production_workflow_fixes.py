from contextlib import contextmanager
from datetime import datetime, timezone
from unittest.mock import Mock
import os

import pandas as pd
import pytest

from src import simlab_store as store, simlab_leans as leans, workflow_store as queue
from src import simlab_prop_market as props


def test_latest_sim_survives_bundle_refresh(monkeypatch):
    conn = Mock()
    saved = dict(game_id="g", bundle_id="older", results=dict(simmed_at="2026-11-05"))
    conn.execute.return_value = [saved]
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(store, "connect", connect)
    assert store.simulations("newer") == {"g": saved}
    assert "WHERE bundle_id" not in conn.execute.call_args.args[0]


def test_no_orphan_leans_or_database_reads(monkeypatch):
    monkeypatch.setattr(leans, "prop_quotes", Mock(side_effect=AssertionError("No matching sim")))
    assert leans.current(None, {}) == []


def test_lock_uses_displayed_sim_and_rejects_stale_bundle(monkeypatch):
    from src import simlab as lab, picks
    g = pd.Series(dict(game_id="g", home_team="BAL", away_team="JAX"))
    b = dict(bundle_id="new", season=2026, week=9, holds=[])
    inputs = dict(qbs={"BAL": "Reviewed QB", "JAX": "Other QB"})
    result = dict(projection={}, simmed_at="2026-11-05T08:00:00Z")
    saved = dict(bundle_id="new", inputs=inputs, results=result)
    monkeypatch.setattr(picks, "validate_official_week", lambda *_: None)
    monkeypatch.setattr(picks, "projection_assumptions", lambda *_: pd.DataFrame())
    monkeypatch.setattr(picks, "qb_confirmation_token", lambda *_: "token")
    monkeypatch.setattr(lab, "fixture", lambda *_: g)
    monkeypatch.setattr(lab, "assert_ready", lambda *_: None)
    monkeypatch.setattr(lab, "validate_inputs", lambda *_: None)
    monkeypatch.setattr(store, "picks", lambda: [])
    monkeypatch.setattr(store, "overrides", lambda *_: pd.DataFrame(columns=["team"]))
    monkeypatch.setattr(store, "simulations", lambda *_: {"g": saved})
    monkeypatch.setattr(lab, "simulate", Mock(side_effect=AssertionError("Must use displayed sim")))
    assert lab.lock_review(b, "g", inputs)["result"] is result
    saved["bundle_id"] = "old"
    with pytest.raises(ValueError, match="latest model bundle"):
        lab.lock_review(b, "g", inputs)




def test_manual_paid_pull_requires_confirmation(monkeypatch):
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "true")
    request = Mock()
    monkeypatch.setattr(props.market, "_request", request)
    with pytest.raises(ValueError, match="Confirm"):
        props.refresh(None, [], stage="manual")
    request.assert_not_called()


def test_dismiss_retains_logs_and_uses_payload_only(monkeypatch):
    conn = Mock()
    conn.execute.return_value.fetchone.return_value = {"id": 7}
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(store, "connect", connect)
    assert queue.dismiss(7) == 7
    sql, params = conn.execute.call_args.args
    assert "SET payload=payload ||" in sql and "queued" in sql and "running" in sql
    assert "DELETE" not in sql and "logs=" not in sql and params[0].obj["dismissed"]


def test_failed_kit_is_blocked_until_final(monkeypatch):
    monkeypatch.setattr(queue, "latest_official", lambda *_: None)
    assert queue.blocked(dict(kind="kit", game_id="g", status="failed"))
    assert not queue.blocked(dict(kind="weekly", status="failed"))
    monkeypatch.setattr(queue, "latest_official", lambda *_: dict(id=4))
    assert not queue.blocked(dict(kind="kit", game_id="g", status="failed"))


def test_final_now_retries_failed_stage(monkeypatch):
    monkeypatch.setattr(queue, "enqueue", lambda *_, **kwargs: 7)
    monkeypatch.setattr(queue, "get", lambda *_: {"status": "failed"})
    retry = Mock()
    monkeypatch.setattr(queue, "retry", retry)
    assert queue.request_final(2026, 9, "g") == 7
    retry.assert_called_once_with(7)




def test_job_tree_memory_is_measurable():
    from src.workflow_memory import tree_rss_mib
    assert tree_rss_mib(os.getpid()) > 0
    assert tree_rss_mib(999999999) == 0


def test_memory_includes_subprocess_spawned_by_worker_thread():
    import subprocess
    import sys
    from concurrent.futures import ThreadPoolExecutor
    from src.workflow_memory import tree_rss_mib
    baseline = tree_rss_mib(os.getpid())
    with ThreadPoolExecutor(max_workers=1) as executor:
        child = executor.submit(subprocess.Popen, [sys.executable, "-u", "-c",
            "import time; data=bytearray(48*1024*1024); print('ready',flush=True); time.sleep(60)"],
            stdout=subprocess.PIPE, text=True).result()
        try:
            assert child.stdout.readline().strip() == "ready"
            assert tree_rss_mib(os.getpid()) >= baseline+40
        finally:
            child.terminate()
            child.wait(timeout=5)


def test_weekly_isolates_all_phases(monkeypatch, tmp_path):
    import json
    from src import workflow_weekly as weekly, workflow_assets as assets, workflow_actions as actions
    monkeypatch.setattr(actions, "runtime_status", lambda: dict(memory_limit_mb=8192))
    monkeypatch.setattr(assets, "ensure_runtime", lambda: None)
    from src import workflow_sources
    monkeypatch.setattr(workflow_sources, "restore_uploads", lambda: None)
    monkeypatch.chdir(tmp_path)
    (tmp_path/"generated-artifacts").mkdir()
    (tmp_path/"generated-artifacts/weekly-manifest.json").write_text(json.dumps({"published_at": "test"}))
    calls = []
    monkeypatch.setattr("subprocess.run", lambda args, **_: calls.append(args))
    assert weekly.weekly(2026, 9)["published_at"] == "test"
    assert [args[4] for args in calls] == ["sources", "pipeline", "players", "bundle"]


def test_chunked_draws_keep_order_and_values(tmp_path):
    import pyarrow as pa
    import pyarrow.parquet as pq
    raw = pd.DataFrame(dict(game_id=["b", "b", "a", "a"], home_yards=[1., 2., 3., 4.]))
    path = tmp_path/"raw.parquet"
    raw.to_parquet(path, index=False)
    chunks = []
    for gid in pd.read_parquet(path, columns=["game_id"]).game_id.drop_duplicates():
        frame = pd.read_parquet(path, filters=[("game_id", "=", gid)])
        frame["home_completions"] = frame.home_yards*2
        chunks.append(frame)
    expected = raw.assign(home_completions=raw.home_yards*2)
    out = tmp_path/"combined.parquet"
    with pq.ParquetWriter(out, pa.Table.from_pandas(chunks[0], preserve_index=False).schema) as writer:
        for frame in chunks:
            writer.write_table(pa.Table.from_pandas(frame, preserve_index=False))
    pd.testing.assert_frame_equal(pd.read_parquet(out), expected)
