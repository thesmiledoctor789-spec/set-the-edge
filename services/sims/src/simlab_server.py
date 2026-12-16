"""Serve the React admin API and run the durable worker, with or without visitors.

The worker (job runner, schedulers, publication upkeep) runs as its own process
so a busy worker cannot slow a page. If that process cannot stay up, the server
falls back to running the worker inside the website process, as it used to.
Set LEDGER_SINGLE_PROCESS=true to force the old single-process layout.
"""
import logging
import os
import subprocess
import sys
import threading
import time

LOG = logging.getLogger(__name__)
FAST_EXIT_SECONDS = 60
MAX_FAST_EXITS = 3


def single_process():
    return os.getenv("LEDGER_SINGLE_PROCESS", "false").lower() == "true"


def start_in_process():
    from src.simlab_market_schedule import start
    start()
    from src.workflow_worker import start as start_workflow
    start_workflow()


def supervise_worker(command=None, *, sleep=time.sleep, fallback=start_in_process):
    """Keep one worker process alive. After repeated immediate exits, run it in-process."""
    command = command or [sys.executable, "-u", "-m", "src.worker_main"]

    def loop():
        fast = 0
        while True:
            started = time.monotonic()
            proc = subprocess.Popen(command)
            LOG.info("Worker process started (pid %s)", proc.pid)
            code = proc.wait()
            if time.monotonic() - started < FAST_EXIT_SECONDS:
                fast += 1
            else:
                fast = 0
            if fast >= MAX_FAST_EXITS:
                LOG.error("Worker process exited %s times in a row (last code %s); "
                          "running the worker inside the website process instead", fast, code)
                fallback()
                return
            delay = 5 * (fast + 1)
            LOG.warning("Worker process exited (%s); restarting in %ss", code, delay)
            sleep(delay)
    thread = threading.Thread(target=loop, name="ledger-worker-supervisor", daemon=True)
    thread.start()
    return thread


def main():
    logging.basicConfig(level=logging.INFO)
    if single_process():
        start_in_process()
    else:
        # Website only in this process; the worker gets its own.
        os.environ["LEDGER_WORKER_EXTERNAL"] = "1"
        supervise_worker()
    from src.admin_server import main as serve_admin
    serve_admin()


if __name__ == "__main__":
    main()
