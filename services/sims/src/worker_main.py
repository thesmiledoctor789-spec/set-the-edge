"""Background worker as its own process: job runner, schedulers and publication upkeep.

Started by src.simlab_server. The website process then only serves pages
and queues jobs, so a busy or stuck worker cannot slow a page. It costs some
extra memory (its own copy of the model data). LEDGER_SINGLE_PROCESS=true
puts the worker back inside the website process.
"""
import logging
import signal
import threading


def main():
    logging.basicConfig(level=logging.INFO)
    # Exit with the website process, never linger as an orphan.
    try:
        import ctypes
        ctypes.CDLL(None).prctl(1, signal.SIGTERM)
    except Exception:
        pass
    from src.simlab_market_schedule import start as start_market
    from src.workflow_worker import start as start_workflow
    start_market()
    start_workflow()
    threading.Event().wait()


if __name__ == "__main__":
    main()
