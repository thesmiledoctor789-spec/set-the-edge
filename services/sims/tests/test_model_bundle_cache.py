"""Isolated bundle-cache, loader and background cadence regression tests."""
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
import pickle
import threading
from unittest.mock import Mock

import pandas as pd
import pytest

from src import publish_model as models
from src.model_bundle_cache import ModelBundleCache


@pytest.fixture
def bucket(monkeypatch):
    from src.model_version import model_version
    import replit.object_storage
    state = {}
    client = Mock()

    def publish(label):
        b = dict(schema=models.BUNDLE_SCHEMA, sklearn=models.sklearn.__version__,
                 model_version=model_version(), season=2026, week=10,
                 fixtures=pd.DataFrame([dict(game_id="g", away_team="A", home_team="B")]),
                 coefficients=[1., 2.], label=label)
        raw = gzip.compress(pickle.dumps(b))
        digest = hashlib.sha256(raw).hexdigest()
        pointer = dict(schema=b["schema"], sklearn=b["sklearn"],
                       model_version=b["model_version"], sha256=digest, object=digest)
        state.update(pointer=pointer, raw=raw)
        return digest

    client.download_as_text.side_effect = lambda _: json.dumps(state["pointer"])
    client.download_as_bytes.side_effect = lambda _: state["raw"]
    monkeypatch.setattr(replit.object_storage, "Client", lambda: client)
    publish("first")
    return state, client, publish


def test_concurrent_readers_deserialize_once_and_recheck_pointer(bucket, monkeypatch):
    state, client, _ = bucket
    cache = ModelBundleCache()
    decode = Mock(wraps=models._decode_bundle)
    monkeypatch.setattr(models, "_decode_bundle", decode)
    barrier = threading.Barrier(8)

    def read(_):
        barrier.wait(timeout=5)
        return cache.get()

    with ThreadPoolExecutor(max_workers=8) as pool:
        bundles = list(pool.map(read, range(8)))
    assert all(b is bundles[0] for b in bundles)
    assert bundles[0]["bundle_id"] == state["pointer"]["sha256"]
    assert bundles[0]["coefficients"] == [1., 2.]
    assert client.download_as_text.call_count == 8
    client.download_as_bytes.assert_called_once_with(state["pointer"]["object"])
    decode.assert_called_once()


def test_changed_pointer_swaps_once_and_replay_stays_isolated(bucket):
    state, client, publish = bucket
    cache = ModelBundleCache()
    old = cache.get()
    digest = publish("second")
    with ThreadPoolExecutor(max_workers=6) as pool:
        bundles = list(pool.map(lambda _: cache.get(), range(6)))
    assert all(b is bundles[0] for b in bundles)
    assert bundles[0] is not old
    assert old["label"] == "first"
    assert bundles[0]["bundle_id"] == digest
    assert client.download_as_bytes.call_count == 2
    fresh = models.load_model()
    retained = models.load_model_version(digest)
    assert fresh is not bundles[0] and retained is not bundles[0]
    assert fresh["bundle_id"] == retained["bundle_id"] == digest
    assert fresh["coefficients"] == retained["coefficients"] == old["coefficients"]


def test_cache_keeps_only_latest_generation(bucket):
    import weakref
    state, client, publish = bucket
    cache = ModelBundleCache()
    old = cache.get()
    # The fixture's DataFrame supports weak refs; cache must not retain its model.
    ref = weakref.ref(old["fixtures"])
    del old
    publish("second")
    cache.get()
    import gc
    gc.collect()
    assert ref() is None


def test_failed_reload_keeps_good_generation_but_raises_and_retries(bucket):
    state, client, publish = bucket
    cache = ModelBundleCache()
    old = cache.get()
    publish("second")
    good_raw = state["raw"]
    state["raw"] = b"invalid"
    with pytest.raises(ValueError, match="checksum"):
        cache.get()
    assert cache._bundle is old
    state["raw"] = good_raw
    assert cache.get()["label"] == "second"


@pytest.mark.parametrize("field,value", [("schema", -1), ("sklearn", "wrong"), ("model_version", "wrong")])
def test_unchanged_pointer_still_checks_runtime_compatibility(bucket, field, value):
    state, client, _ = bucket
    cache = ModelBundleCache()
    cache.get()
    state["pointer"][field] = value
    with pytest.raises(ValueError, match="republish"):
        cache.get()
    assert client.download_as_bytes.call_count == 1


def test_pointer_read_and_download_use_same_snapshot(bucket):
    state, client, publish = bucket
    original_pointer, original_raw = dict(state["pointer"]), state["raw"]

    def download(key):
        assert key == original_pointer["object"]
        publish("new-during-download")
        return original_raw

    client.download_as_bytes.side_effect = download
    b = ModelBundleCache().get()
    assert b["bundle_id"] == original_pointer["sha256"]
    assert b["label"] == "first"
    client.download_as_text.assert_called_once_with(models.MANIFEST)


def test_streaming_decode_validates_gzip_trailer():
    raw = gzip.compress(pickle.dumps({"unchanged": [1, 2, 3]}))
    assert models._decode_bundle(raw) == pickle.loads(gzip.decompress(raw))
    broken = bytearray(raw)
    broken[-8] ^= 1
    with pytest.raises((gzip.BadGzipFile, EOFError)):
        models._decode_bundle(bytes(broken))
    with pytest.raises((gzip.BadGzipFile, EOFError)):
        models._decode_bundle(raw[:-4])


def test_admin_builds_matching_views_once_and_retries_failed_view(bucket, monkeypatch):
    from src.admin_models import ModelCache
    from src import simlab
    shared = ModelBundleCache()
    monkeypatch.setattr(models, "load_cached_model", shared.get)
    roster = Mock(side_effect=lambda b, team: (b["bundle_id"], team))
    inputs = Mock(side_effect=lambda b, gid: (b["bundle_id"], gid))
    monkeypatch.setattr(simlab, "roster", roster)
    monkeypatch.setattr(simlab, "default_inputs", inputs)
    admin = ModelCache()
    assert admin.reload()
    old = admin.get()                      # live at once after a restart; views fill in behind it
    admin.warm_thread.join(5)
    assert not admin.reload()
    assert roster.call_count == 2 and inputs.call_count == 1
    bucket[2]("second")
    inputs.side_effect = ValueError("weather unavailable")
    with pytest.raises(ValueError, match="weather"):
        admin.reload()
    assert admin.get() is old
    assert admin.inputs(old, "g") == (old["bundle_id"], "g")
    inputs.side_effect = lambda b, gid: (b["bundle_id"], gid)
    assert admin.reload()
    b = admin.get()
    assert b is shared.get() and b is not old
    assert admin.inputs(b, "g") == (b["bundle_id"], "g")
    assert admin.roster(b, "A") == (b["bundle_id"], "A")


class StopLoop(BaseException):
    pass


def capture_threads(monkeypatch, module, waits):
    targets = {}

    class Thread:
        def __init__(self, target, name=None, **_):
            targets[name] = target

        def start(self):
            pass

        def is_alive(self):
            return False

    class Event:
        def wait(self, seconds):
            waits.append(seconds)
            if len(waits) >= 2:
                raise StopLoop()

    monkeypatch.setattr(module.threading, "Thread", Thread)
    monkeypatch.setattr(module.threading, "Event", Event)
    return targets


def test_publication_and_workflow_keep_cadence_on_unchanged_bundle(monkeypatch):
    from src import workflow_worker as worker, official_props, official_public
    from src import publication_runtime, publication_schedule, workflow_settings, live_scores
    bundle = {"bundle_id": "unchanged"}
    get = Mock(return_value=bundle)
    monkeypatch.setattr(models, "load_cached_model", get)
    monkeypatch.setattr(models, "load_model", Mock(side_effect=AssertionError("fresh load")))
    monkeypatch.setenv("WORKFLOW_ENABLED", "true")
    calls = []
    for module, name in ((official_props, "due"), (official_public, "refresh"),
                         (publication_runtime, "due"), (publication_schedule, "quote_updates"),
                         (live_scores, "poll"), (live_scores, "confirm")):
        monkeypatch.setattr(module, name, lambda *_, label=name: calls.append(label))
    monkeypatch.setattr(workflow_settings, "load", lambda: {})
    schedule = Mock()
    monkeypatch.setattr(worker, "schedule", schedule)
    monkeypatch.setattr(worker, "tick", lambda *_: None)
    monkeypatch.setattr(worker, "_thread", None)
    waits = []
    targets = capture_threads(monkeypatch, worker, waits)
    worker.start()
    with pytest.raises(StopLoop):
        targets["ledger-workflow"]()
    assert waits == [worker.POLL_SECONDS] * 2
    schedule.assert_called_once_with(bundle)
    waits.clear()
    with pytest.raises(StopLoop):
        targets["ledger-publication"]()
    assert waits == [30, 30]
    assert calls == ["due", "quote_updates", "due", "refresh", "poll", "confirm"] * 2
    assert get.call_count == 3  # one schedule and two maintenance ticks


def test_market_unchanged_hour_reuses_bundle_and_keeps_due_checks(monkeypatch):
    from src import simlab_market_schedule as market
    from datetime import datetime, timezone
    class Clock:
        @staticmethod
        def now(_):
            return datetime(2026, 11, 11, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(market, "datetime", Clock)
    monkeypatch.setenv("MARKET_SCHEDULER_ENABLED", "true")
    bundle = {"bundle_id": "unchanged"}
    get = Mock(return_value=bundle)
    monkeypatch.setattr(models, "load_cached_model", get)
    monkeypatch.setattr(models, "load_model", Mock(side_effect=AssertionError("fresh load")))
    monkeypatch.setattr(market, "info", lambda _: {"month": "November", "monthly_calls": 1, "monthly_credits": 3})
    due = Mock()
    monkeypatch.setattr(market, "run_due", due)
    waits = []
    targets = capture_threads(monkeypatch, market, waits)
    market.start()
    with pytest.raises(StopLoop):
        targets["ledger-market-scheduler"]()
    get.assert_called_once_with()
    assert due.call_count == 2
    assert waits == [30, 30]


def test_job_telemetry_keeps_job_and_service_peaks_separate(monkeypatch):
    from contextlib import contextmanager
    from types import SimpleNamespace
    from src import workflow_worker as worker, workflow_memory
    sampled = threading.Event()

    def sample(_):
        sampled.set()
        return [120., 550.]

    def output():
        assert sampled.wait(5)
        yield "job complete\n"

    proc = SimpleNamespace(pid=999999999, stdout=output(), wait=lambda: 0)
    monkeypatch.setattr(worker.subprocess, "Popen", lambda *_, **__: proc)
    monkeypatch.setattr(workflow_memory, "tree_rss_mib_many", sample)
    monkeypatch.setattr(worker.queue, "update", Mock())
    monkeypatch.setattr(worker.queue, "get", lambda _: {"status": "done"})
    log = Mock()
    monkeypatch.setattr(worker.queue, "log", log)
    conn = Mock()
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(worker.db, "connect", connect)
    worker.execute({"id": 7})
    sql, params = conn.execute.call_args.args
    assert "payload=payload ||" in sql
    assert params[0].obj["peak_memory_mib"] == 120.
    assert params[0].obj["peak_service_memory_mib"] == 550.
    assert "concurrent lanes" in params[0].obj["service_memory_measurement"]
    assert "550.0 MiB" in log.call_args.args[1]


def test_multi_root_memory_uses_same_snapshot():
    import os
    from src.workflow_memory import tree_rss_mib_many
    actual, same, missing = tree_rss_mib_many([os.getpid(), os.getpid(), 999999999])
    assert actual == same and actual > 0 and missing == 0
