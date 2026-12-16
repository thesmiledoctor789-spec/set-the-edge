"""Child-process entry point. No arbitrary commands are accepted from the UI."""
import sys
from src import workflow_store as queue


BUSY = ("A market update is already running", "within five minutes", "at most once per 5 minutes",
        "A score update is already running")
MAX_BUSY_RETRIES = 10


def wait_for_lines(job, error):
    """Another paid request holds the five-minute cooldown: wait and try again.

    Game-day queues a props pull per game at the same time; only one paid
    request is allowed every five minutes, so the rest used to fail outright.
    """
    if not any(text in error for text in BUSY):
        return False
    tries = int((job.get("payload") or {}).get("busy_retries") or 0)
    if tries >= MAX_BUSY_RETRIES:
        return False
    from psycopg.types.json import Jsonb
    from src import simlab_store as store
    with store.connect() as conn:
        conn.execute("UPDATE ledger_workflow_jobs SET status='queued',progress=0,error=NULL,started_at=NULL,"
                     "planned_at=now()+interval '5 minutes 20 seconds',message=%s,payload=payload||%s WHERE id=%s",
                     ("Lines are busy with another request; trying again in about 5 minutes",
                      Jsonb({"busy_retries": tries+1}), job["id"]))
    print("Lines are busy; this job will run again in about 5 minutes "
          f"(attempt {tries+1} of {MAX_BUSY_RETRIES})", flush=True)
    return True


def own_frames(lines):
    """An error trace without the library frames, so the lines kept are this app's code.

    A trace that ends deep inside a library can be a hundred lines of that library;
    the line of ours that started it is what says where to look.
    """
    kept, skipping, skipped = [], False, 0
    for line in lines:
        if line.startswith('  File "'):
            skipping = "site-packages" in line or "/lib/python" in line or line.startswith('  File "<frozen')
            if skipping:
                skipped += 1
                continue
        elif not line.startswith("  "):
            skipping = False   # the error message, or the start of a chained error
        if skipping:
            continue
        if skipped:
            kept.append(f"  ... {skipped} library step{'s' if skipped != 1 else ''} not shown")
            skipped = 0
        kept.append(line)
    return kept


def main(job_id):
    job = queue.get(job_id)
    if not job or job["status"] != "running":
        raise ValueError("Job is not claimed by the worker")
    try:
        # A fresh deployment has an empty data cache. Restore it before any sim so
        # a re-run right after publishing never fails on missing source files.
        try:
            from src.workflow_assets import ensure_runtime
            ensure_runtime()
        except Exception as exc:
            queue.log(job_id, f"Data cache restore skipped ({type(exc).__name__}); continuing")
        if job["kind"] in ("weekly", "injuries"):
            from src.workflow_weekly import weekly, refresh_injuries
            queue.update(job_id, progress=.05, message="Refreshing source data")
            if job["kind"] == "weekly":
                result = weekly(job["season"], job["week"])
            else:
                bundle = refresh_injuries(job["season"], job["week"])
                result = {k: bundle[k] for k in ("published_at", "bundle_id", "refresh_kind")}
        elif job["kind"] == "admin":
            from src.admin_jobs import execute
            result = execute(job)
        else:
            from src.publish_model import load_model
            if job["kind"] == "final":
                # A Final needs fresh sources, but must not hold an unused old
                # full bundle while refresh_injuries loads/rebuilds its own.
                from src.sim_day import prepare
                bundle = prepare(job["season"], job["week"])
            else:
                bundle = load_model()
            if (bundle["season"], bundle["week"]) != (job["season"], job["week"]):
                raise ValueError("Job period differs from current bundle; refresh the weekly bundle first")
            if job["kind"] == "kit":
                from src.workflow_kit import generate
                result = generate(job, bundle)
            else:
                from src.workflow_actions import run_stage
                result = run_stage(job, bundle, sources_refreshed=job["kind"] == "final")
        current = queue.get(job_id)
        # run_stage commits the immutable simulation and needs-review state itself.
        if current["status"] == "running":
            message = result.get("message", "Completed") if isinstance(result, dict) else "Completed"
            queue.update(job_id, result=result, status="done", progress=1, message=message)
        if job["kind"] == "admin" and isinstance(result, dict) and result.get("publish_games"):
            # Sims queued from the admin publish right away, like scheduled ones.
            from src import admin_jobs
            from src.publication_runtime import publish_now
            outcomes = []
            for gid in result["publish_games"]:
                # Every publication carries player props, admin re-sims included.
                try:
                    from src.simlab import fixture
                    from src.workflow_actions import stage_props
                    stage_props(job, admin_jobs.LAST_BUNDLE, fixture(admin_jobs.LAST_BUNDLE, gid), kind="news")
                except Exception as exc:
                    queue.log(job_id, f"{gid}: player props not pulled ({type(exc).__name__}: {exc})")
                outcome = publish_now(admin_jobs.LAST_BUNDLE, gid)
                queue.log(job_id, f"{gid}: {outcome['message']}")
                outcomes.append(outcome)
            published = sum(1 for o in outcomes if o["published"])
            base = result.get("message") or "Completed"
            note = (outcomes[0]["message"] if len(outcomes) == 1 else
                    f"{base}. Published or updated {published} of {len(outcomes)}.")
            queue.update(job_id, message=note)
        if job["kind"] == "kit":
            from src.workflow_actions import publish_media
            try:
                publish_media(job["game_id"])
            except Exception:
                queue.log(job_id, "Kit saved; public media publication needs retry from Publish.")
    except Exception as exc:
        import traceback
        from src.workflow_worker import redact
        from src.workflow_failure import reason
        error = redact(str(exc)) or type(exc).__name__
        if wait_for_lines(job, error):
            return 0
        print("JOB FAILED:", reason(error), flush=True)
        trace = [redact(part) for line in traceback.format_exception(type(exc), exc, exc.__traceback__)
                 for part in line.splitlines()]
        try:
            queue.save_trace(job_id, own_frames(trace))
        except Exception:
            pass   # the log below still has it
        for part in trace:
            queue.log(job_id, part)
        queue.update(job_id, status="failed", message=reason(error), error=error)
        return 1
    return 0


if __name__ == "__main__":
    # Terminate the complete job process group if its supervisor dies. Otherwise
    # an orphaned fit/render could outlive its advisory lock and overlap a retry.
    import ctypes
    import os
    import signal
    signal.signal(signal.SIGTERM, lambda *_: os.killpg(os.getpgrp(), signal.SIGKILL))
    ctypes.CDLL(None).prctl(1, signal.SIGTERM)
    if os.getppid() == 1:
        raise SystemExit("Supervisor exited")
    raise SystemExit(main(int(sys.argv[1])))
