"""Transfer RETRO data via private App Storage, never credentials or official picks."""
from __future__ import annotations

import gzip
import hashlib
import json
from datetime import datetime, timezone

from src import simlab_store as store


def publish_archive(season):
    from replit.object_storage import Client
    rows = [r for r in store.observations(season) if r["tier"] == "Retro"]
    payload = store.safe_json(dict(schema=1, season=int(season), rows=rows, gaps=store.retro_gaps(season)))
    raw = gzip.compress(json.dumps(payload, allow_nan=False).encode())
    digest = hashlib.sha256(raw).hexdigest()
    client = Client()
    key = f"sunday-ledger/retro/{digest}.json.gz"
    client.upload_from_bytes(key, raw)
    manifest = dict(schema=1, season=int(season), object=key, sha256=digest,
        rows=len(rows), bytes=len(raw), published_at=datetime.now(timezone.utc).isoformat())
    client.upload_from_text(f"sunday-ledger/retro/{season}/latest.json", json.dumps(manifest))
    return manifest


def import_archive(season):
    """Explicit authenticated UI action; DML only, idempotent, never touches picks."""
    from replit.object_storage import Client
    from psycopg.types.json import Jsonb
    client = Client()
    manifest = json.loads(client.download_as_text(f"sunday-ledger/retro/{int(season)}/latest.json"))
    raw = client.download_as_bytes(manifest["object"])
    if hashlib.sha256(raw).hexdigest() != manifest["sha256"]:
        raise ValueError("Retro archive checksum mismatch")
    payload = json.loads(gzip.decompress(raw))
    if payload["schema"] != 1 or payload["season"] != int(season):
        raise ValueError("Retro archive season/schema mismatch")
    added = 0
    with store.connect() as conn:
        store.archive_existing_simulations(conn)
        for row in payload["rows"]:
            if row["tier"] != "Retro" or int(row["season"]) != int(season) or not 1 <= int(row["week"]) <= 7:
                raise ValueError("Archive contains a non-retro row")
            added += conn.execute(
                "INSERT INTO ledger_simulation_history "
                "(run_key,game_id,season,week,tier,model_version,bundle_id,saved_at,as_of,inputs,results,market,provenance) "
                "VALUES (%s,%s,%s,%s,'Retro',%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(run_key) DO NOTHING",
                (row["run_key"], row["game_id"], row["season"], row["week"], row["model_version"], row["bundle_id"],
                 row["saved_at"], row["as_of"], Jsonb(row["inputs"]), Jsonb(row["results"]), Jsonb(row["market"]),
                 Jsonb(row["provenance"]))).rowcount
        for gap in payload["gaps"]:
            conn.execute("INSERT INTO ledger_retro_gaps(game_id,season,week,reason) VALUES(%s,%s,%s,%s) "
                         "ON CONFLICT(game_id) DO UPDATE SET reason=EXCLUDED.reason,updated_at=now()",
                         (gap["game_id"], gap["season"], gap["week"], gap["reason"]))
    return dict(archive_rows=len(payload["rows"]), imported=added, already_present=len(payload["rows"])-added)


if __name__ == "__main__":
    from src import config
    print(json.dumps(publish_archive(config.CURRENT_SEASON), indent=2))
