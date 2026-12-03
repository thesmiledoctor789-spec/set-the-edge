"""One fresh renderer per job; reap only descendants belonging to that renderer."""
import os
import signal
import subprocess
import time
from src.process_monitor import processes


def cleanup(owned):
    """Never signal a PID unless its recorded birth time still matches."""
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for row in processes():
            if owned.get(row["pid"]) == row["start_ticks"]:
                try:
                    os.kill(row["pid"], sig)
                except ProcessLookupError:
                    pass
        if sig == signal.SIGTERM:
            time.sleep(.1)


def run(command, *, timeout, cwd=None):
    threshold = float(os.getenv("RENDER_MAX_RSS_MIB", "2048"))
    proc = subprocess.Popen(command, cwd=cwd, start_new_session=True)
    owned = {}
    deadline = time.monotonic()+timeout
    try:
        while True:
            rows = processes()
            ids = {proc.pid}
            for _ in range(len(rows)):
                more = {r["pid"] for r in rows if r["parent_pid"] in ids}
                if more <= ids:
                    break
                ids |= more
            family = [r for r in rows if r["pid"] in ids]
            owned.update({r["pid"]:r["start_ticks"] for r in family})
            if sum(r["rss_mib"] for r in family) > threshold:
                raise RuntimeError(f"Render exceeded {threshold:g} MiB; stopped and recycled safely")
            code = proc.poll()
            if code is not None:
                if code:
                    raise subprocess.CalledProcessError(code, command)
                return
            if time.monotonic() >= deadline:
                raise subprocess.TimeoutExpired(command, timeout)
            time.sleep(.25)
    finally:
        # Include survivors recorded while the parent was alive, even if Chromium
        # detached into a separate process group. PID birth time prevents reuse.
        cleanup(owned)
        if proc.poll() is None:
            proc.kill()
        proc.wait(timeout=5)
