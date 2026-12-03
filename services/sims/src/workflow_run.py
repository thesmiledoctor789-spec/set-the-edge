"""Child-process entry point. No arbitrary commands are accepted from the UI."""
import sys
from src import workflow_store as queue


def main(job_id):
    job = queue.get(job_id)
    if not job or job["status"] != "running":
        raise ValueError("Job is not claimed by the worker")
    try:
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
        print("JOB FAILED:", reason(error), flush=True)
        for line in traceback.format_exception(type(exc), exc, exc.__traceback__):
            for part in line.splitlines():
                queue.log(job_id, redact(part))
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
