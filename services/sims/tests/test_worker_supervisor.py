"""The worker runs as its own process, restarts, and falls back in-process on a crash loop."""
import sys
import threading
from src import simlab_server


def test_crash_looping_worker_falls_back_in_process(monkeypatch):
    fell_back, delays = threading.Event(), []
    thread = simlab_server.supervise_worker([sys.executable, "-c", "raise SystemExit(3)"],
                                            sleep=delays.append, fallback=fell_back.set)
    thread.join(20)
    assert fell_back.is_set() and not thread.is_alive()
    # Two restarts with growing delays, then the fallback instead of a third.
    assert delays == [10, 15]


def test_single_process_switch(monkeypatch):
    monkeypatch.delenv("LEDGER_SINGLE_PROCESS", raising=False)
    assert simlab_server.single_process() is False
    monkeypatch.setenv("LEDGER_SINGLE_PROCESS", "true")
    assert simlab_server.single_process() is True
