"""Read-only worker evidence and allowlisted resource lanes."""
from src import simlab_store as db
from datetime import datetime, timezone
from psycopg.types.json import Jsonb

# Keep the original lock for inference/refresh. Rendering and lightweight owner
# operations have separate bounded lanes so a long MP4 never holds up scores.
LANES = {"compute": 739412, "media": 739413, "operations": 739414}
OPERATIONS = ("scores", "market", "props", "reload_bundle", "lock", "publish", "publish_all_ready")


def lane_sql(lane):
    light = "(kind='admin' AND payload->>'admin_action' IN (" + ",".join(
        "'" + value + "'" for value in OPERATIONS) + "))"
    return {"media": "kind='kit'", "operations": light,
            "compute": f"(kind<>'kit' AND NOT {light})"}[lane]


def status():
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT id,kind,game_id,status,message,heartbeat_at,"
            "extract(epoch FROM now()-coalesce(heartbeat_at,started_at,planned_at)) AS heartbeat_age_seconds "
            "FROM ledger_workflow_jobs WHERE status IN ('running','queued') ORDER BY id"
        ).fetchall()
    stale = [r["id"] for r in rows if r["status"] == "running" and
             float(r["heartbeat_age_seconds"] or 0) > 300]
    return dict(ok=not stale, stale_job_ids=stale, jobs=rows,
                lanes=list(LANES), heartbeat_timeout_seconds=300,
                detail="Stale workers need recovery" if stale else
                "No stale running jobs; active jobs report a heartbeat every 15 seconds")


def heartbeat():
    with db.connect() as conn:
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES('workflow_heartbeat',%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload",
                     (Jsonb({"at": datetime.now(timezone.utc).isoformat()}),))


def alive():
    with db.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name='workflow_heartbeat'").fetchone()
    stamp = datetime.fromisoformat(row["payload"]["at"]) if row else None
    return bool(stamp and 0 <= (datetime.now(timezone.utc)-stamp).total_seconds() < 60)
