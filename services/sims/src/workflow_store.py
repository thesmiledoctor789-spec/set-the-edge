"""Private, durable workflow queue. No startup DDL, pick writes, or local fallback."""
from datetime import datetime, timezone
from uuid import uuid4

from psycopg.types.json import Jsonb
from src import simlab_store as store

KINDS = {"weekly", "injuries", "initial", "final", "game_day", "news", "kit", "admin"}


def enqueue(kind, season, week, game_id=None, *, payload=None, slot=None, planned_at=None):
    if kind not in KINDS:
        raise ValueError("Unknown workflow action")
    if kind == "kit" and latest_official(game_id) is None:
        raise ValueError("Blocked: run Final first")
    if not 2017 <= int(season) <= 2100 or not 1 <= int(week) <= 22:
        raise ValueError("Invalid season/week")
    if kind not in {"weekly", "injuries", "admin"} and not game_id:
        raise ValueError("Choose a game")
    if kind == "news" and not (payload or {}).get("confirmed"):
        raise ValueError("Confirm News re-sim; existing locks will remain unchanged")
    # A stage is immutable once completed. New news/kit runs have independent keys.
    slot = slot or (f"{game_id}:{kind}" if kind in {"initial", "final", "game_day"}
                    else f"manual:{kind}:{uuid4()}")
    with store.connect() as conn:
        row = conn.execute(
            "INSERT INTO ledger_workflow_jobs(slot,kind,game_id,season,week,payload,planned_at) "
            "VALUES(%s,%s,%s,%s,%s,%s,coalesce(%s,now())) ON CONFLICT(slot) DO UPDATE SET slot=EXCLUDED.slot RETURNING id",
            (slot, kind, game_id, int(season), int(week), Jsonb(store.safe_json(payload or {})), planned_at)).fetchone()
    return row["id"]


def jobs(season=None, week=None):
    with store.connect() as conn:
        return conn.execute(
            "SELECT * FROM ledger_workflow_jobs WHERE (%s::int IS NULL OR season=%s) "
            "AND (%s::int IS NULL OR week=%s) ORDER BY id DESC LIMIT 250",
            (season, season, week, week)).fetchall()


def dismiss(job_id):
    """Hide only inactive failed/obsolete jobs; retain their result and logs."""
    with store.connect() as conn:
        row = conn.execute(
            "UPDATE ledger_workflow_jobs SET payload=payload || %s "
            "WHERE id=%s AND status NOT IN ('queued','running') AND (status='failed' OR EXISTS("
            "SELECT 1 FROM ledger_workflow_jobs newer WHERE newer.id>ledger_workflow_jobs.id "
            "AND newer.kind=ledger_workflow_jobs.kind "
            "AND newer.game_id IS NOT DISTINCT FROM ledger_workflow_jobs.game_id "
            "AND newer.season=ledger_workflow_jobs.season AND newer.week=ledger_workflow_jobs.week "
            "AND newer.status IN ('done','needs_review'))) RETURNING id",
            (Jsonb({"dismissed": True, "dismissed_at": datetime.now(timezone.utc).isoformat()}), int(job_id))).fetchone()
    if not row:
        raise ValueError("Only failed or superseded inactive jobs can be dismissed")
    return row["id"]


def blocked(job):
    if job.get("kind") != "kit":
        return False
    return latest_official(job["game_id"]) is None


def get(job_id):
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_workflow_jobs WHERE id=%s", (job_id,)).fetchone()


def retry(job_id):
    with store.connect() as conn:
        row = conn.execute(
            "UPDATE ledger_workflow_jobs SET status='queued',error=NULL,progress=0,finished_at=NULL,"
            "message='Retry requested',payload=payload-'dismissed'-'dismissed_at' "
            "WHERE id=%s AND status='failed' RETURNING id", (job_id,)).fetchone()
    if not row:
        raise ValueError("Only failed jobs can be retried")
    return row["id"]


def request_final(season, week, game_id, *, bundle_id=None, inputs=None):
    # A completed stage is immutable. A newer bundle gets a new, deduplicated
    # Final rather than returning the old completed job or changing its result.
    previous = latest_official(game_id) if bundle_id else None
    snapshot = (previous or {}).get("result") or {}
    saved = store.simulations(bundle_id).get(game_id) if previous and inputs is not None else None
    from src.final_identity import fingerprint
    changed = inputs is not None and previous and (
        fingerprint(snapshot.get("inputs")) != fingerprint(inputs) or not saved or
        snapshot.get("simmed_at") != saved["results"].get("simmed_at"))
    stale = previous and (snapshot.get("bundle_id") != bundle_id or changed)
    if previous and not stale:
        return previous["id"]
    slot = f"{game_id}:final:bundle:{bundle_id}" if stale else None
    if stale and inputs is not None:
        import hashlib
        import json
        identity = dict(inputs=fingerprint(inputs), simmed_at=(saved or {}).get("results", {}).get("simmed_at"))
        digest = hashlib.sha256(json.dumps(store.safe_json(identity),sort_keys=True).encode()).hexdigest()[:24]
        slot += ":inputs:" + digest
    job_id = enqueue("final", season, week, game_id, slot=slot)
    if get(job_id)["status"] == "failed":
        retry(job_id)
    return job_id


def update(job_id, *, progress=None, message=None, status=None, error=None, result=None):
    with store.connect() as conn:
        conn.execute(
            "UPDATE ledger_workflow_jobs SET progress=coalesce(%s,progress),message=coalesce(%s,message),"
            "status=coalesce(%s,status),error=coalesce(%s,error),result=coalesce(%s,result),heartbeat_at=now(),"
            "finished_at=CASE WHEN %s IN ('done','needs_review','failed') THEN now() ELSE finished_at END "
            "WHERE id=%s",
            (progress, message, status, error, Jsonb(store.safe_json(result)) if result is not None else None,
             status, job_id))


def log(job_id, line):
    # Caller supplies only redacted, bounded text. Keep last 300 lines per job.
    with store.connect() as conn:
        conn.execute("UPDATE ledger_workflow_jobs SET logs=(SELECT coalesce(jsonb_agg(v ORDER BY n),'[]') "
                     "FROM (SELECT value v,n FROM jsonb_array_elements(logs || %s::jsonb) "
                     "WITH ORDINALITY x(value,n) ORDER BY n DESC LIMIT 300) tail),heartbeat_at=now() WHERE id=%s",
                     (Jsonb([str(line)[:2000]]), job_id))


def latest_stage(game_id, kind):
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_workflow_jobs WHERE game_id=%s AND kind=%s "
                            "AND status IN ('done','needs_review') ORDER BY id DESC LIMIT 1",
                            (game_id, kind)).fetchone()


def latest_official(game_id):
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_workflow_jobs WHERE game_id=%s "
                            "AND kind IN ('final','news') AND status IN ('done','needs_review') "
                            "ORDER BY finished_at DESC,id DESC LIMIT 1", (game_id,)).fetchone()


def latest_kit(game_id):
    return latest_stage(game_id, "kit")


def mark_posted(game_id, kit_id):
    job = get(kit_id)
    current = latest_official(game_id)
    if not job or job["kind"] != "kit" or job["game_id"] != game_id or job["status"] != "done":
        raise ValueError("Only a completed kit can be marked posted")
    if not current or job["result"].get("official_job_id") != current["id"]:
        raise ValueError("Kit is stale; generate a new kit from the latest Final or News re-sim")
    with store.connect() as conn:
        conn.execute("INSERT INTO ledger_workflow_posted(game_id,kit_id) VALUES(%s,%s) "
                     "ON CONFLICT(game_id) DO UPDATE SET kit_id=EXCLUDED.kit_id,posted_at=now()", (game_id, kit_id))


def posted(game_id):
    with store.connect() as conn:
        row = conn.execute("SELECT posted_at FROM ledger_workflow_posted WHERE game_id=%s", (game_id,)).fetchone()
    return row["posted_at"] if row else None
