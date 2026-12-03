"""Development-only password provisioning. Never log or export credential values.

Run explicitly after PUBLIC_READER_PASSWORD is set in Secrets. No production
target exists; use the production DB console for its independent role setup.
"""
import os
import sys
from pathlib import Path
import psycopg
from psycopg import sql
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from src import simlab_store as store

if os.getenv("REPLIT_DEPLOYMENT") == "1":
    raise SystemExit("This utility is development-only.")
password = os.environ.get("PUBLIC_READER_PASSWORD")
if not password or len(password) < 24:
    raise SystemExit("Set PUBLIC_READER_PASSWORD in Secrets to a new random password of at least 24 characters.")
with store.connect() as conn:
    conn.execute(sql.SQL("ALTER ROLE ledger_public_reader PASSWORD {}").format(sql.Literal(password)))
    target = dict(host=conn.info.host, port=conn.info.port, dbname=conn.info.dbname,
                  user="ledger_public_reader", password=password)
with psycopg.connect(**target) as conn:
    assert conn.execute("SELECT current_user").fetchone()[0] == "ledger_public_reader"
    print("Separate public-reader login verified. No credentials displayed.")
