"""Single durable deployment worker and DST-aware scheduler, independent of visitors."""
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone, timedelta

from src import simlab_store as db, workflow_store as queue
from src.workflow_plan import game_stages, injury_slot

LOCK = 739412
LOG = logging.getLogger(__name__)
_thread = None


def schedule(bundle, now=None):
    now = now or datetime.now(timezone.utc)
    from src.prediction_log import kickoff_time
    from src.data_loader import load_dataset
    from src.official_public import status_for
    schedules = load_dataset("schedules", bundle["season"], refresh_current=True).to_pandas()
    from src.kickoff_corrections import apply_frame, load as kickoff_moves
    apply_frame(schedules, kickoff_moves(bundle["season"]))
    future = schedules.apply(lambda row: (ko := kickoff_time(row)) is not None and ko > now, axis=1)
    remaining = schedules.loc[schedules.game_type.eq("REG") & future]
    if remaining.empty:
        return
    week, season = int(remaining.week.min()), bundle["season"]
    # Do not advance during Sunday/Monday or while a postponed game is live.
    prior = schedules.loc[schedules.game_type.eq("REG") & schedules.week.eq(week-1)]
    with db.connect() as conn:
        ready = week == 1 or (not prior.empty and all(
            status_for(dict(game_id=g.game_id,grade=g.to_dict()),conn)["state"] == "Final"
            for _,g in prior.iterrows()))
    if not ready:
        return
    base = f"weekly-first:{season}:{week}"
    # Look the weekly job up directly. Scanning only recent jobs lost it on busy
    # weeks and started a second full rebuild in the middle of game day.
    existing = queue.slot_rows(base)
    if not any(j["status"] == "done" for j in existing):
        last = max(existing, key=lambda j:j["id"]) if existing else None
        # A rebuild started by hand shares this slot prefix, so a failed one is
        # retried here too and a finished one is not rebuilt a second time.
        if not last or (last["status"]=="failed" and
                        now-last["finished_at"] >= timedelta(hours=1)):
            queue.enqueue("weekly",season,week,payload={"scheduled":True},
                          slot=base+":"+now.strftime("%Y-%m-%dT%H"))
        return  # Wait for the fresh nflverse-verified bundle, even in the same week.
    if bundle["week"] != week:
        return  # No stages against last week's bundle while refresh is pending.
    inj = injury_slot(now)
    if inj:
        queue.enqueue("injuries", season, week, slot="injuries:"+inj.isoformat())
    from src.workflow_settings import load as schedule_settings
    config = schedule_settings()
    slots = queue.slots(season, week)
    for game in bundle["fixtures"].itertuples():
        ko = kickoff_time(game)
        if ko is None or now >= ko:
            continue
        stages = game_stages(game, config)
        for kind in ("initial", "final", "game_day"):
            key = f"{game.game_id}:{kind}"
            if (kind != "initial" and now < stages[kind]) or key in slots:
                continue
            # Capture the actual first available simulation; never backdate its
            # quote or queue it after the public freeze deadline.
            if kind == "initial" and now >= ko-timedelta(hours=config["freeze_hours"]):
                continue
            queue.enqueue(kind, season, week, game.game_id, payload={"scheduled": True}, slot=key)

    from src.publication_schedule import schedule_news
    schedule_news(bundle,now,config)

def redact(line):
    # Never persist raw URLs/query strings, credentials, connection strings.
    line = re.sub(r"https?://\S+|postgres(?:ql)?://\S+", "[URL omitted]", line)
    return re.sub(r"(?i)(password|api[_-]?key|token|secret)\s*[=:]\s*\S+", r"\1=[redacted]", line)[:2000]


def execute(job):
    """Work is a child process: fits/renders never block the API event loop."""
    queue.update(job["id"], status="running", progress=.01, message="Starting background job")
    command = [sys.executable, "-u", "-m", "src.workflow_run", str(job["id"])]
    proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, bufsize=1, start_new_session=True)
    stop = threading.Event()
    interrupted = threading.Event()
    def pulse():
        last_ok = time.monotonic()
        while not stop.wait(15):
            try:
                queue.update(job["id"])
                last_ok = time.monotonic()
            except Exception:
                LOG.warning("Workflow heartbeat unavailable")
                if time.monotonic()-last_ok >= 300:
                    # Fence the child before allowing any retry. A lost DB
                    # connection must never leave an old writer running.
                    import signal
                    interrupted.set()
                    os.killpg(proc.pid, signal.SIGKILL)
                    return
    heartbeat = threading.Thread(target=pulse, daemon=True)
    heartbeat.start()
    from src.workflow_memory import tree_rss_mib_many
    peak = [0., 0.]
    render_descendants = {}
    def measure():
        while not stop.is_set():
            # Service-family RSS also includes parent bundle reloads and other
            # active lanes. Keep it separate from this job's own measurement.
            for index, rss in enumerate(tree_rss_mib_many([proc.pid, os.getpid()])):
                peak[index] = max(peak[index], rss)
            # Keep birth-time identities while the job owns them. A killed
            # renderer can leave a detached Chromium process behind.
            from src.process_monitor import processes
            rows = processes()
            family = {proc.pid}
            for _ in range(len(rows)):
                more = {r["pid"] for r in rows if r["parent_pid"] in family}
                if more <= family:
                    break
                family |= more
            render_descendants.update({r["pid"]:r["start_ticks"] for r in rows
                if r["pid"] in family and (r["chromium"] or r["role"] == "Render worker")})
            stop.wait(.2)
    sampler = threading.Thread(target=measure, daemon=True)
    sampler.start()
    try:
        for line in proc.stdout:
            queue.log(job["id"], redact(line.rstrip()))
        code = proc.wait()
        current = queue.get(job["id"])
        if current["status"] == "running":
            queue.update(job["id"], status="failed",
                         error=("Worker heartbeat lost for five minutes; child stopped before retry."
                                if interrupted.is_set() else current.get("error") or
                                f"Job stopped with exit code {code}; see retained logs."),
                         message="Interrupted" if interrupted.is_set() else "Retry available")
    finally:
        stop.set()
        sampler.join(timeout=2)
        from src.render_process import cleanup
        cleanup(render_descendants)
        from psycopg.types.json import Jsonb
        try:
            with db.connect() as conn:
                conn.execute("UPDATE ledger_workflow_jobs SET payload=payload || %s WHERE id=%s",
                             (Jsonb({"peak_memory_mib": round(peak[0], 1),
                                     "memory_measurement": "Sampled job process-tree RSS; 0.2-second interval",
                                     "peak_service_memory_mib": round(peak[1], 1),
                                     "service_memory_measurement": "Sampled worker service process-tree RSS, including concurrent lanes and bundle reloads; 0.2-second interval"}), job["id"]))
            queue.log(job["id"], f"Peak job process-tree RSS (sampled): {peak[0]:.1f} MiB")
            queue.log(job["id"], f"Peak worker service process-tree RSS during job (sampled): {peak[1]:.1f} MiB")
        except Exception:
            LOG.warning("Job finished; memory telemetry could not be retained")


# How long a queued job can sit before the worker looks again. It was 5 seconds,
# which is most of the gap between clicking and seeing the job start.
POLL_SECONDS = 1


def tick(lane="compute"):
    # Session advisory lock remains held for the entire child process. Multiple
    # web processes/VM restarts cannot concurrently fit or render.
    with db.worker_lock_connection() as conn:
        from src.workflow_health import LANES, lane_sql
        lock = LANES[lane]
        predicate = lane_sql(lane)
        acquired = conn.execute("SELECT pg_try_advisory_lock(%s) AS ok", (lock,)).fetchone()["ok"]
        conn.commit()
        if not acquired:
            return
        try:
            # Serialize only claims/recovery, never the actual job. This closes
            # cross-lane races for the same game and exclusive bundle refreshes.
            conn.execute("SELECT pg_advisory_xact_lock(739415)")
            # No lock holder means an old running job lost its process. Don't
            # automatically reissue paid actions; require a visible retry.
            conn.execute("UPDATE ledger_workflow_jobs SET status='failed',finished_at=now(),"
                         "error='Worker heartbeat lost for five minutes; review logs and retry',message='Interrupted' "
                         "WHERE status='running' AND coalesce(heartbeat_at,started_at,planned_at)"
                         "<now()-interval '5 minutes' AND " + predicate)
            conn.commit()
            conn.execute("SELECT pg_advisory_xact_lock(739415)")
            row = conn.execute("SELECT * FROM ledger_workflow_jobs WHERE status='queued' "
                               "AND planned_at<=now() AND " + predicate +
                               " AND NOT EXISTS (SELECT 1 FROM ledger_workflow_jobs active "
                               "WHERE active.status='running' AND (active.game_id=ledger_workflow_jobs.game_id "
                               "OR active.kind IN ('weekly','injuries') "
                               "OR ledger_workflow_jobs.kind IN ('weekly','injuries'))) "
                               "ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1").fetchone()
            if row:
                conn.execute("UPDATE ledger_workflow_jobs SET status='running',started_at=now(),"
                             "heartbeat_at=now() WHERE id=%s", (row["id"],))
            conn.commit()
            if row:
                execute(row)
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", (lock,))
            conn.commit()


def start(*, schedule_enabled=True):
    global _thread
    if _thread and _thread.is_alive():
        return _thread
    def loop():
        def health_loop():
            from src.workflow_health import heartbeat
            while True:
                try:
                    heartbeat()
                except Exception:
                    LOG.warning("Worker liveness heartbeat unavailable")
                threading.Event().wait(15)
        threading.Thread(target=health_loop, daemon=True, name="ledger-heartbeat").start()
        def publication_loop():
            # Separate from compute: a long Final/render must not miss a slate deadline.
            while True:
                if schedule_enabled and os.getenv("WORKFLOW_ENABLED","false").lower()=="true":
                    try:
                        from src.publish_model import load_cached_model
                        from src.official_props import due
                        from src.official_tds import due as td_due
                        from src.official_public import refresh
                        from src.publication_runtime import due as publish_picks
                        from src.publication_schedule import quote_updates
                        from src.workflow_settings import load as publication_settings
                        from src.live_scores import poll, confirm
                        from src.prop_grading import auto as grade_props
                        from src.prop_clv import run as prop_closing
                        from src.prop_topup import run as prop_topup
                        from src.news_watch import run as news_watch
                        bundle=load_cached_model()
                        # First: a player ruled out or cleared queues his game's re-sim before anything else runs.
                        for label,step in (("News watch",lambda:news_watch(bundle)),
                                           ("Pick publication",lambda:publish_picks(bundle)),
                                           ("Market display",lambda:quote_updates(bundle,datetime.now(timezone.utc),publication_settings())),
                                           ("Player line top-up",lambda:prop_topup(bundle)),
                                           ("Slate publication",lambda:due(bundle)),
                                           ("TD slate publication",lambda:td_due(bundle)),
                                           ("Prop closing prices",lambda:prop_closing(bundle)),
                                           ("Public records",refresh),
                                           ("Live scores",lambda:poll(bundle)),
                                           ("Score confirmation",lambda:confirm(bundle)),
                                           ("Prop grading",lambda:grade_props(bundle))):
                            try:
                                step()
                            except Exception:
                                LOG.exception("%s paused; other maintenance continues",label)
                    except Exception:
                        LOG.exception("Publication maintenance unavailable")
                threading.Event().wait(30)
        threading.Thread(target=publication_loop,daemon=True,name="ledger-publication").start()
        def lane_loop(lane):
            while True:
                try:
                    tick(lane)
                except Exception:
                    LOG.warning("%s worker unavailable; check Diagnostics.", lane)
                threading.Event().wait(POLL_SECONDS)
        for lane in ("media", "operations"):
            threading.Thread(target=lane_loop, args=(lane,), daemon=True,
                             name="ledger-"+lane).start()
        # None, not 0: the monotonic clock starts near zero on a fresh machine, and "0" made the
        # worker skip its first schedule check for five minutes after a restart there.
        last_schedule = None
        while True:
            try:
                if (schedule_enabled and os.getenv("WORKFLOW_ENABLED", "false").lower() == "true"
                        and (last_schedule is None or time.monotonic()-last_schedule > 300)):
                    last_schedule = time.monotonic()
                    from src.publish_model import load_cached_model
                    schedule(load_cached_model())
                tick()
            except Exception as exc:
                LOG.warning("Workflow scheduling unavailable: %s",redact(str(exc)))
            threading.Event().wait(POLL_SECONDS)
    _thread = threading.Thread(target=loop, name="ledger-workflow", daemon=True)
    _thread.start()
    return _thread
