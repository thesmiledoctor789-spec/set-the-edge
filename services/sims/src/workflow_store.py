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
        raise ValueError("Click Re-run now for this game first; a kit is built from that sim.")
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


BRIEF = (
    "id,slot,kind,game_id,season,week,status,progress,message,error,planned_at,started_at,finished_at,heartbeat_at,"
    # Queue rows hold whole simulations (hundreds of KB each). Lists and polls
    # read only these small fields; the database never ships the big JSON.
    "(payload - 'inputs'::text - 'review'::text - 'maintenance'::text) AS payload,"
    "jsonb_strip_nulls(jsonb_build_object('simmed_at',result->'simmed_at','bundle_id',result->'bundle_id',"
    "'message',result->'message','kit_status',result->'kit_status','player_props',result->'player_props',"
    "'version',result->'version','completed',result->'completed','failed',result->'failed',"
    "'publication',(result->'publication') - 'picks'::text)) AS result,"
    "CASE WHEN status='failed' THEN (SELECT coalesce(jsonb_agg(v ORDER BY n),'[]'::jsonb) FROM "
    "(SELECT value v,n FROM jsonb_array_elements(logs) WITH ORDINALITY x(value,n) ORDER BY n DESC LIMIT 12) tail) "
    "ELSE '[]'::jsonb END AS logs")


def jobs_brief(season=None, week=None, game_id=None, limit=250):
    """Newest jobs without their simulation payloads, for lists, boards and polls."""
    with store.connect() as conn:
        return conn.execute(
            "SELECT " + BRIEF + " FROM ledger_workflow_jobs WHERE (%s::int IS NULL OR season=%s) "
            "AND (%s::int IS NULL OR week=%s) AND (%s::text IS NULL OR game_id=%s "
            "OR (kind='admin' AND result->'completed' ? %s)) ORDER BY id DESC LIMIT %s",
            (season, season, week, week, game_id, game_id, game_id or "", int(limit))).fetchall()


def slot_rows(prefix):
    """Every job whose slot starts with this prefix, however old; small fields only."""
    with store.connect() as conn:
        return conn.execute(
            "SELECT id,slot,status,payload,finished_at FROM ledger_workflow_jobs "
            "WHERE left(slot,%s)=%s ORDER BY id", (len(prefix), prefix)).fetchall()


def weekly_latest(season, week):
    """Newest weekly rebuild for a week, looked up directly.

    The admin week list holds one week's 250 newest jobs, so it never showed the
    next week's rebuild and lost this week's own on a busy week.
    """
    with store.connect() as conn:
        return conn.execute(
            "SELECT " + BRIEF + " FROM ledger_workflow_jobs WHERE kind='weekly' AND season=%s AND week=%s "
            "ORDER BY id DESC LIMIT 1", (int(season), int(week))).fetchone()


def slots(season, week):
    """All slot keys already queued for a week. Never truncated to recent jobs."""
    with store.connect() as conn:
        return {r["slot"] for r in conn.execute(
            "SELECT slot FROM ledger_workflow_jobs WHERE season=%s AND week=%s", (season, week))}


def dismiss(job_id):
    """Hide a finished job from the lists; its result and logs are kept.

    Anything that is not queued or running can be dismissed, except a completed
    job that is still the newest good result for its game (dismissing that one
    would hide the run the site is showing).
    """
    with store.connect() as conn:
        row = conn.execute(
            "UPDATE ledger_workflow_jobs SET payload=payload || %s "
            "WHERE id=%s AND status NOT IN ('queued','running') AND (status NOT IN ('done','needs_review') OR EXISTS("
            "SELECT 1 FROM ledger_workflow_jobs newer WHERE newer.id>ledger_workflow_jobs.id "
            "AND newer.kind=ledger_workflow_jobs.kind "
            "AND newer.game_id IS NOT DISTINCT FROM ledger_workflow_jobs.game_id "
            "AND newer.season=ledger_workflow_jobs.season AND newer.week=ledger_workflow_jobs.week "
            "AND newer.status IN ('done','needs_review'))) RETURNING id",
            (Jsonb({"dismissed": True, "dismissed_at": datetime.now(timezone.utc).isoformat()}), int(job_id))).fetchone()
    if not row:
        raise ValueError("This job is still queued or running, or it is the current result for its game, "
                         "so it stays in the list. Failed, skipped and replaced runs can be dismissed.")
    return row["id"]


def dismiss_failed(season, week):
    """Hide every failed run of a week in one step. Results and logs are kept."""
    with store.connect() as conn:
        rows = conn.execute(
            "UPDATE ledger_workflow_jobs SET payload=payload || %s WHERE status='failed' AND season=%s AND week=%s "
            "AND coalesce(payload->>'dismissed','false')<>'true' RETURNING id",
            (Jsonb({"dismissed": True, "dismissed_at": datetime.now(timezone.utc).isoformat()}),
             int(season), int(week))).fetchall()
    return [r["id"] for r in rows]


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
            "message='Retry requested',payload=payload-'dismissed'-'dismissed_at'-'error_trace' "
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


def save_trace(job_id, lines, keep=40):
    """The failed job's error trace, kept on the job where the admin always loads it.

    The trace also goes to the log, but the admin list loads only a job's last 12 log
    lines, and output the job printed just before failing is written after the trace.
    A long printed table therefore pushed the trace out of sight (kit #5876, Dec 10 2026).
    """
    with store.connect() as conn:
        conn.execute("UPDATE ledger_workflow_jobs SET payload=payload || %s WHERE id=%s",
                     (Jsonb({"error_trace": [str(line)[:2000] for line in lines][-keep:]}), job_id))


def latest_stage(game_id, kind):
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_workflow_jobs WHERE game_id=%s AND kind=%s "
                            "AND status IN ('done','needs_review') ORDER BY id DESC LIMIT 1",
                            (game_id, kind)).fetchone()


def latest_official(game_id):
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_workflow_jobs WHERE game_id=%s "
                            "AND kind IN ('initial','final','news') AND status IN ('done','needs_review') "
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
