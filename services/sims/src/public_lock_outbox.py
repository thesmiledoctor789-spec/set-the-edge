"""Retryable display publication; existing immutable official pick is never edited."""
import logging
from psycopg.types.json import Jsonb
from src import simlab_store as store


def retain(conn, bundle, game_id, inputs, result, pick):
    payload = store.safe_json(dict(inputs=inputs, result=result, pick=pick, bundle_id=bundle["bundle_id"]))
    # Savepoint ensures a publication/storage failure never discards a valid lock.
    try:
        with conn.transaction():
            conn.execute("INSERT INTO ledger_public_lock_outbox(game_id,payload) VALUES(%s,%s) "
                         "ON CONFLICT(game_id) DO NOTHING", (game_id, Jsonb(payload)))
    except Exception:
        logging.exception("Official lock succeeded; exact public snapshot recovery could not be retained")


def retry(bundle, game_id=None):
    from src.public_publish import publish_lock
    with store.connect() as conn:
        rows = conn.execute("SELECT game_id,payload FROM ledger_public_lock_outbox "
                            "WHERE published_at IS NULL AND (%s::text IS NULL OR game_id=%s)",
                            (game_id, game_id)).fetchall()
    count = 0
    for row in rows:
        value = row["payload"]
        if value["bundle_id"] != bundle["bundle_id"]:
            # Never combine a retained lock with a different model's roster/schedule.
            continue
        try:
            published = publish_lock(bundle, row["game_id"], value["inputs"], value["result"], value["pick"])
            if published is False:
                with store.connect() as conn:
                    exists = conn.execute("SELECT 1 FROM ledger_public_versions WHERE game_id=%s LIMIT 1",(row["game_id"],)).fetchone()
                if not exists:
                    raise ValueError("Public picks are frozen and no pre-freeze publication exists. The internal lock remains unchanged.")
            with store.connect() as conn:
                conn.execute("UPDATE ledger_public_lock_outbox SET published_at=now(),error=NULL WHERE game_id=%s",
                             (row["game_id"],))
            count += 1
        except Exception as exc:
            logging.exception("Official lock unchanged; public publication needs retry for %s", row["game_id"])
            with store.connect() as conn:
                conn.execute("UPDATE ledger_public_lock_outbox SET error=%s WHERE game_id=%s",
                             (str(exc) if isinstance(exc,ValueError) else "Publication failed; retry from Publish To Public", row["game_id"]))
    return count
