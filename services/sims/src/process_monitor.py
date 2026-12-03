"""Bounded process-level telemetry. No command lines or environment secrets leave here."""
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
import os
import threading
import time

_history = deque(maxlen=2880)  # 24h at 30-second sampling; numeric aggregates only.
_lock = threading.Lock()
_started = False


def processes():
    now = float(Path("/proc/uptime").read_text().split()[0])
    ticks = os.sysconf("SC_CLK_TCK")
    rows = []
    for path in Path("/proc").iterdir():
        if not path.name.isdigit():
            continue
        try:
            if path.stat().st_uid != os.getuid():
                continue
            fields = (path/"stat").read_text().rsplit(")", 1)[1].split()
            status = dict(line.split(":", 1) for line in (path/"status").read_text().splitlines() if ":" in line)
            command = (path/"cmdline").read_bytes().replace(b"\0", b" ").decode(errors="replace")
            name = status["Name"].strip()
            chromium = name.lower().startswith(("chrome", "chromium")) or "chrome_crashpad" in name
            role = ("Chromium" if chromium else "Render worker" if "render-recaps.mjs" in command or
                    "render_broadcast.mjs" in command or "src.recap_worker" in command else
                    "Job worker" if "src.workflow_run" in command else
                    "Admin API / scheduler" if "src.simlab_server" in command or "src.admin_server" in command else
                    "Public API" if "public-preview-dev" in command or "public_site_server" in command or
                    "api-server/dist" in command or "public-entry.mjs" in command else name)
            rows.append(dict(pid=int(path.name), parent_pid=int(fields[1]), role=role,
                rss_mib=round(int(status.get("VmRSS", "0 kB").split()[0])/1024, 1),
                uptime_seconds=round(now-int(fields[19])/ticks, 1), state=fields[0],
                start_ticks=fields[19], chromium=chromium))
        except (OSError, ValueError, KeyError, IndexError):
            continue
    return rows


def sample():
    rows = processes()
    total = round(sum(r["rss_mib"] for r in rows), 1)
    by_role = {}
    for row in rows:
        by_role[row["role"]] = round(by_role.get(row["role"], 0)+row["rss_mib"], 1)
    point = dict(at=datetime.now(timezone.utc).isoformat(), rss_mib=total,
                 chromium_count=sum(r["chromium"] and r["state"] != "Z" for r in rows),
                 chromium_zombie_count=sum(r["chromium"] and r["state"] == "Z" for r in rows), by_role=by_role,
                 rss_by_pid={str(r["pid"]):r["rss_mib"] for r in
                    sorted(rows, key=lambda r:r["rss_mib"], reverse=True)[:64]})
    with _lock:
        if not _history or (datetime.now(timezone.utc)-datetime.fromisoformat(_history[-1]["at"])).total_seconds() >= 29:
            _history.append(point)
    return rows, point


def snapshot():
    rows, point = sample()
    with _lock:
        history = list(_history)
    limit = float(os.getenv("DIAGNOSTICS_MEMORY_WARNING_MIB", "6144"))
    chrome_limit = int(os.getenv("DIAGNOSTICS_CHROMIUM_WARNING_COUNT", "20"))
    warnings = []
    if point["rss_mib"] >= limit:
        warnings.append(f"Process RSS exceeds {limit:g} MiB")
    if point["chromium_count"] >= chrome_limit:
        warnings.append(f"Chromium count reached {chrome_limit}")
    return dict(current=point, processes=rows, history=history,
        warning=bool(warnings), warnings=warnings, warning_mib=limit,
        chromium_warning_count=chrome_limit, sample_interval_seconds=30,
        note="RSS may double-count shared pages; current process namespace only. History resets on restart.")


def start():
    global _started
    with _lock:
        if _started:
            return
        _started = True
    def loop():
        last_trim = 0.
        while True:
            try:
                sample()
                if time.monotonic()-last_trim >= 300:
                    from src.memory_housekeeping import release_unused
                    release_unused()
                    last_trim = time.monotonic()
            except OSError:
                pass
            time.sleep(30)
    threading.Thread(target=loop, name="process-monitor", daemon=True).start()
