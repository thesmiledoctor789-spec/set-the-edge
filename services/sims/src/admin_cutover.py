"""Compatibility command: web ownership is permanent; never restore legacy."""
import argparse
from datetime import datetime, timezone
from psycopg.types.json import Jsonb
from src import simlab_store as db


def switch(surface, *, approved=False):
    if surface != "web":
        raise ValueError("Only /admin can write official locks; legacy cannot be re-enabled.")
    if not approved:
        raise ValueError("Explicit approved cutover is required")
    from src.database_security import check
    with db.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        if surface == "web":
            checks = check(conn)
            if not checks or any(str(r.get("Status", r.get("status", ""))).upper() != "PASS" for r in checks):
                raise ValueError("Database safety checks failed; do not cut over")
            definition = conn.execute("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint "
                "WHERE conrelid='ledger_workflow_jobs'::regclass AND conname='ledger_workflow_jobs_kind_check'").fetchone()
            if not definition or "'admin'" not in definition["definition"]:
                raise ValueError("Publish the admin queue schema before cutover")
        now = datetime.now(timezone.utc).isoformat()
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES('admin_lock_owner',%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload",
                     (Jsonb(dict(owner=surface, approved_at=now, permanent=True)),))
    return dict(owner=surface, approved_at=now)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--surface", choices=("web",), required=True)
    parser.add_argument("--approve-cutover", action="store_true")
    args = parser.parse_args()
    print(switch(args.surface, approved=args.approve_cutover))


if __name__ == "__main__":
    main()
