"""Owner-only adapters; durable PostgreSQL records and App Storage source bytes."""
from datetime import datetime, timezone
import copy
from uuid import uuid4
from psycopg.types.json import Jsonb
from src import simlab, simlab_store as db


def audit(operation, game_id, details):
    with db.connect() as conn:
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",
                     ("admin_audit:"+str(uuid4()), Jsonb(db.safe_json(dict(
                         operation=operation, game_id=game_id, at=datetime.now(timezone.utc),
                         details=details)))))


def execute(service, command):
    data = command.get("maintenance") or {}
    op, gid = data.get("operation"), command.get("game_id")
    b = service.models.get()
    if op == "workload_preview":
        # Read-only: the draft's carry/target split, straight from the sim's own preparation.
        from src.workload_preview import preview
        if not isinstance(data.get("inputs"), dict):
            raise ValueError("Inputs are required")
        return preview(b, gid, data["inputs"], lambda team: service.models.roster(b, team))
    if op not in {"scenarios", "source_audit", "score_conflicts"} and command.get("confirmed") is not True:
        raise ValueError("Confirm this action before continuing")
    if op == "resolve_stale_override":
        from src.stale_overrides import resolve
        result = resolve(b, data)
        return result
    if op == "source_audit":
        from src.workflow_sources import POINTER
        from replit.object_storage import Client
        import json
        client = Client()
        result = json.loads(client.download_as_text(POINTER)) if client.exists(POINTER) else {"files": {}}
        import csv, hashlib, io
        for item in result["files"].values():
            raw = client.download_as_bytes(item["object"])
            if hashlib.sha256(raw).hexdigest() != item["sha256"]:
                raise ValueError("Source audit checksum failed")
            item["rows"] = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
        return dict(audit=result)
    if op == "upload_sources":
        from src.workflow_sources import save_upload
        files = {}
        for key in ("coverage", "dc"):
            raw = data.get(key+"_csv")
            if raw is not None:
                if not isinstance(raw, str):
                    raise ValueError("Upload CSV text")
                files[key] = raw.encode("utf-8")
        result = save_upload(**files)
        audit(op, None, result)
        return dict(audit=result)
    if op == "retry_publications":
        from src.public_lock_outbox import retry
        from src.publish_model import load_model_version
        with db.connect() as conn:
            pending = conn.execute("SELECT DISTINCT payload->>'bundle_id' AS bundle_id "
                                   "FROM ledger_public_lock_outbox WHERE published_at IS NULL").fetchall()
        count = 0
        for row in pending:
            retained = b if row["bundle_id"] == b["bundle_id"] else load_model_version(row["bundle_id"])
            count += retry(retained)
        audit(op, None, {"published": count})
        with db.connect() as conn:
            remaining = conn.execute("SELECT count(*) n FROM ledger_public_lock_outbox WHERE published_at IS NULL").fetchone()["n"]
        if remaining:
            raise ValueError(f"Published {count} retained snapshots; {remaining} still need retry. Inspect retained publication errors.")
        return dict(published=count)
    if op == "score_conflicts":
        from src.simlab_scores import score_rows
        return dict(conflicts=[r for r in score_rows(b["season"]) if r.get("pending_id")])
    if op in {"manual_score", "confirm_score"}:
        from src.simlab_scores import manual_final, confirm_final
        reason = str(data.get("reason") or "").strip()
        if len(reason) < 5:
            raise ValueError("Give a reason for this score correction (at least five characters)")
        audit(op+"_requested", gid, data)
        result = (manual_final(b, gid, data.get("home_score"), data.get("away_score"))
                  if op == "manual_score" else confirm_final(b, gid, int(data["pending_id"])))
        audit(op+"_completed", gid, {"reason": reason, "result": result})
        return dict(result=result)
    simlab.fixture(b, gid)
    if op == "scenarios":
        return dict(scenarios=[{k:r[k] for k in ("id","name","bundle_id","created_at","inputs")}
                               for r in db.scenarios(gid)])
    if op == "save_scenario":
        saved = service.saved([gid]).get(gid)
        if not saved or saved["bundle_id"] != b["bundle_id"] or saved["inputs"] != db.safe_json(service.defaults(b,gid)):
            raise ValueError("Run a simulation with the current saved inputs before saving a scenario")
        return dict(scenario_id=db.save_scenario(str(data.get("name") or ""),gid,b["bundle_id"],
                                                 saved["inputs"],saved["results"]))
    if op == "load_scenario":
        row = next((r for r in db.scenarios(gid) if str(r["id"]) == str(data.get("scenario_id"))),None)
        if not row:
            raise ValueError("Scenario not found for this game")
        if row["bundle_id"] != b["bundle_id"]:
            raise ValueError("Scenario uses an older bundle; review its inputs manually on the current roster")
        inputs = row["inputs"]
    elif op == "reset_inputs":
        inputs = copy.deepcopy(service.models.inputs(b,gid))
        game = simlab.fixture(b,gid)
        qb = b["qb_defaults"].loc[gid]
        from src.weather import kickoff_weather
        inputs["qbs"] = {game.home_team:qb.home_starter_qb_name,
                         game.away_team:qb.away_starter_qb_name}
        inputs["weather"] = kickoff_weather(game,b["schedules"])
        inputs["players"] = []
        inputs["manual_spread"] = inputs["manual_total"] = None
    else:
        raise ValueError("Unknown maintenance action")
    simlab.save_inputs(b,gid,inputs)
    service.save_comparison(gid,inputs)
    audit(op,gid,{"bundle_id":b["bundle_id"]})
    return dict(saved=True,inputs=service.defaults(b,gid))
