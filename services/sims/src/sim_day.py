"""One source preparation per published generation/day, shared by game Finals."""
from datetime import datetime
from zoneinfo import ZoneInfo
from psycopg.types.json import Jsonb
from src import simlab_store as db


def prepare(season, week):
    from src.publish_model import load_model
    from src.workflow_weekly import refresh_injuries
    bundle = load_model()
    if (bundle["season"], bundle["week"]) != (season, week):
        raise ValueError("Weekly refresh must publish the selected period before Sim day")
    day = datetime.now(ZoneInfo("America/Chicago")).date().isoformat()
    name = f"sim_day_ready:{season}:{week}:{day}"
    with db.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (name,)).fetchone()
    if row and row["payload"].get("bundle_id") == bundle["bundle_id"]:
        print(f"Sim day reuses prepared bundle {bundle['bundle_id']}", flush=True)
        return bundle
    # Compute lane serializes Finals and refreshes across processes. Publish
    # finishes before this marker and before any Final starts inference.
    bundle = refresh_injuries(season, week, publish=True, bundle=bundle)
    with db.connect() as conn:
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload",
                     (name, Jsonb(dict(bundle_id=bundle["bundle_id"]))))
    print(f"Sim day preparation complete; Final uses bundle {bundle['bundle_id']}", flush=True)
    return bundle
