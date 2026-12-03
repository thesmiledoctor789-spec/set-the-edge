import os
import signal
import subprocess
import sys
import time
import pytest
from src.bounded_cache import DisplayCache
from src import process_monitor as monitor
from src import render_process


def test_cache_has_size_ttl_and_byte_limits(monkeypatch):
    clock = [0.]
    monkeypatch.setattr("src.bounded_cache.time.monotonic",lambda:clock[0])
    cache = DisplayCache(max_entries=2,max_age=10,max_bytes=100)
    cache["a"] = (0,{"v":"a"})
    cache["b"] = (0,{"v":"b"})
    cache["c"] = (0,{"v":"c"})
    assert list(cache) == ["b","c"]
    clock[0] = 11
    assert cache.get("b") is None and not cache
    cache["huge"] = (11,{"draws":"x"*101})
    assert not cache
    cache["x"] = (11,{"v":1})
    cache.clear()
    assert not cache.sizes


def test_monitor_is_bounded_and_reports_memory_pid_uptime(monkeypatch):
    row = dict(pid=10,parent_pid=1,rss_mib=100,uptime_seconds=60,role="Render worker",
               chromium=True,state="S",start_ticks="1")
    monkeypatch.setattr(monitor,"processes",lambda:[row])
    monkeypatch.setenv("DIAGNOSTICS_MEMORY_WARNING_MIB","50")
    data = monitor.snapshot()
    assert data["warning"] and data["current"]["chromium_count"] == 1
    assert data["processes"][0]["uptime_seconds"] == 60
    assert data["current"]["rss_by_pid"] == {"10":100}
    assert monitor._history.maxlen == 2880


def test_render_recycles_after_every_success_and_failure(tmp_path):
    render_process.run([sys.executable,"-c","pass"],timeout=5)
    with pytest.raises(subprocess.CalledProcessError):
        render_process.run([sys.executable,"-c","raise SystemExit(3)"],timeout=5)


def test_dead_chromium_is_separate_from_active_browser_warning(monkeypatch):
    row = dict(pid=10, parent_pid=1, rss_mib=0, uptime_seconds=60, role="Chromium",
               chromium=True, state="Z", start_ticks="1")
    monkeypatch.setattr(monitor, "processes", lambda: [row])
    monkeypatch.setenv("DIAGNOSTICS_CHROMIUM_WARNING_COUNT", "1")
    data = monitor.snapshot()
    assert data["current"]["chromium_count"] == 0
    assert data["current"]["chromium_zombie_count"] == 1
    assert not data["warning"]


def test_unused_heap_release_preserves_live_arrays():
    from src.memory_housekeeping import release_unused
    import numpy as np
    live = np.arange(1000)
    result = release_unused()
    assert (live == np.arange(1000)).all()
    assert result["before_mib"] > 0 and result["after_mib"] > 0


def test_render_timeout_reaps_only_owned_detached_child(tmp_path):
    pid_file = tmp_path/"child"
    unrelated = subprocess.Popen([sys.executable,"-c","import time;time.sleep(30)"])
    script = ("import subprocess,sys,time,pathlib;"
              "p=subprocess.Popen([sys.executable,'-c','import time;time.sleep(30)'],start_new_session=True);"
              f"pathlib.Path({str(pid_file)!r}).write_text(str(p.pid));time.sleep(30)")
    try:
        with pytest.raises(subprocess.TimeoutExpired):
            render_process.run([sys.executable,"-c",script],timeout=1)
        pid = int(pid_file.read_text())
        survivors = [r for r in monitor.processes() if r["pid"] == pid and r["state"] != "Z"]
        assert not survivors
        assert unrelated.poll() is None
    finally:
        unrelated.terminate()
        unrelated.wait(timeout=5)


def test_render_memory_limit_fails_and_recycles(monkeypatch):
    monkeypatch.setenv("RENDER_MAX_RSS_MIB","1")
    with pytest.raises(RuntimeError,match="exceeded"):
        render_process.run([sys.executable,"-c","import time;time.sleep(30)"],timeout=5)


def test_cleanup_never_kills_reused_pid(monkeypatch):
    monkeypatch.setattr(render_process,"processes",lambda:[dict(pid=123,start_ticks="new")])
    monkeypatch.setattr(render_process.os,"kill",lambda *_:pytest.fail("PID reuse must not be killed"))
    render_process.cleanup({123:"old"})
