"""Fail-closed owner cutover rehearsal; approval never writes an official pick."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
from uuid import uuid4
import subprocess
import sys
from psycopg.types.json import Jsonb
from src import simlab, simlab_store as db, workflow_store as queue

GAME = "2026_09_BUF_MIN"


def assets_ready():
    root = Path("artifacts/sunday-ledger-public/dist/public")
    index = root / "index.html"
    if not index.is_file():
        return False
    refs = re.findall(r'(?:src|href)="([^"]+\.(?:js|css))"', index.read_text())
    return bool(any(r.endswith(".css") for r in refs) and any(r.endswith(".js") for r in refs)
                and all((root / r.lstrip("/")).is_file() for r in refs if r.startswith("/")))


def fingerprint(b, inputs, review):
    return hashlib.sha256(json.dumps(db.safe_json(dict(
        bundle=b["bundle_id"],inputs=inputs,identity=review["identity"],token=review["token"]
    )),sort_keys=True).encode()).hexdigest()


def machine_fingerprint(b):
    from src.admin_lock_authority import owner
    return hashlib.sha256(json.dumps(dict(bundle=b["bundle_id"], owner=owner()),
                                     sort_keys=True).encode()).hexdigest()


def game_readiness(service, b):
    """Informational only: a game cannot prevent transfer of writer authority."""
    warnings = []
    official = queue.latest_official(GAME)
    saved = service.saved([GAME]).get(GAME)
    if not (official and saved and
            (official.get("result") or {}).get("bundle_id") == b["bundle_id"] and
            (official.get("result") or {}).get("simmed_at") == saved["results"]["simmed_at"]):
        warnings.append("BUF @ MIN: run Final on the latest bundle before its real lock.")
    from src.simlab_leans import prop_quotes
    if not prop_quotes(GAME):
        warnings.append("BUF @ MIN: player props have not been pulled.")
    return warnings


def rehearsal(service, b):
    """Prefer a current, unlocked Final; otherwise use the isolated child fixture."""
    from src.admin_lock_authority import owner
    for gid, saved in service.saved(list(b["fixtures"].game_id)).items():
        official = queue.latest_official(gid)
        if not (official and (official.get("result") or {}).get("bundle_id") == b["bundle_id"]
                and saved["bundle_id"] == b["bundle_id"]
                and (official.get("result") or {}).get("simmed_at") == saved["results"]["simmed_at"]):
            continue
        inputs = service.defaults(b, gid)
        try:
            review = simlab.lock_review(b, gid, inputs)
        except (ValueError, RuntimeError):
            continue
        count = simlab.execute_lock(b, gid, inputs, review, surface=owner(), dry_run=True)
        with db.connect() as conn:
            left = conn.execute("SELECT count(*) n FROM ledger_picks WHERE game_id=%s", (gid,)).fetchone()["n"]
            outbox = conn.execute("SELECT count(*) n FROM ledger_public_lock_outbox WHERE game_id=%s",
                                  (gid,)).fetchone()["n"]
        if count != 1 or left or outbox:
            raise ValueError("Rehearsal rollback verification failed")
        return f"Current Final {gid}: real guards and insert passed; no pick or outbox row remains."
    descriptor = {k:b[k] for k in ("bundle_id", "season", "week", "model_version")}
    child = subprocess.run([sys.executable, "-m", "src.admin_lock_rehearsal"],
                           input=json.dumps(descriptor), text=True, capture_output=True, timeout=60)
    if child.returncode:
        raise ValueError("Rehearsal fixture failed: " + child.stderr[-2000:])
    result = json.loads(child.stdout)
    if result.get("rolled_back") is not True:
        raise ValueError("Fixture did not prove rollback")
    return ("Rehearsal-only fixture (no eligible current Final): unchanged lock guards and real "
            "official insert passed and rolled back. Synthetic QBs/quotes, no paid pull. "
            "Negative guard checks passed: " + ", ".join(result["negative_guards"]) + ".")


def prerequisites(service, data):
    from src.database_security import report
    from src.admin_queue_schema import check
    from src.workflow_health import alive, status
    try:
        checks = [{"name": r["Category"]+": "+r["Requirement"], "pass":r["Status"]=="PASS",
                   "detail":r["Details"]} for r in report()]
    except Exception:
        checks = [{"name":"Database safety","pass":False,"detail":"Unable to verify database objects; cutover is blocked"}]
    try:
        q = check()
    except Exception:
        q = dict(ok=False,details="Unable to inspect queue kinds")
    try:
        healthy = alive() and status()["ok"]
    except Exception:
        healthy = False
    checks.extend([
        dict(name="Job queue",pass_=q["ok"],detail=q["details"]),
        dict(name="Worker heartbeat",pass_=healthy,
             detail="Worker must report within 60 seconds, with no stale running jobs"),
        dict(name="Styles and scripts",pass_=assets_ready() and data.get("assets_ok") is True,
             detail="Built assets must exist and this browser must confirm they loaded"),
    ])
    for item in checks:
        if "pass_" in item:
            item["pass"] = item.pop("pass_")
    return checks


def execute(service, command):
    from src.admin_lock_authority import owner
    data = command.get("maintenance") or {}
    if command.get("confirmed") is not True:
        raise ValueError("Explicit confirmation is required")
    service.models.reload()
    b = service.models.get()
    checks = prerequisites(service,data)
    if command["action"] == "cutover_check":
        def add(name, passed, detail):
            checks.append(dict(name=name, **{"pass":bool(passed)},detail=detail))
        try:
            warnings = game_readiness(service, b)
        except Exception:
            warnings = ["BUF @ MIN readiness could not be read. Review the game separately before locking."]
        if all(c["pass"] for c in checks):
            try:
                from src.simlab_market import _request, _integer, min_credits
                _, headers, error = _request("sports/", {})
                remaining = _integer(headers, "x-requests-remaining")
                if error or remaining is None or remaining < min_credits():
                    raise ValueError("Odds quota check failed or remaining credits are below the reserve")
                add("Odds quota",True,f"{remaining} credits available; reserve preserved")
                add("Rolled-back lock", True, rehearsal(service, b))
            except Exception as exc:
                from src.workflow_worker import redact
                add("Rolled-back lock",False,redact(str(exc)))
        else:
            add("Rolled-back lock",False,"Not attempted: resolve the failed prerequisites first")
        ok = all(c["pass"] for c in checks)
        result = dict(ok=ok,checks=checks,warnings=warnings)
        if ok:
            key = str(uuid4())
            expires = datetime.now(timezone.utc)+timedelta(minutes=5)
            with db.connect() as conn:
                conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",
                    ("cutover_check:"+key,Jsonb(dict(fingerprint=machine_fingerprint(b),
                                                  expires_at=expires.isoformat(),used=False))))
            result.update(check_id=key,expires_at=expires.isoformat())
        return dict(check=result)
    if data.get("confirmation") != "CUTOVER":
        raise ValueError("Type CUTOVER exactly")
    if not all(c["pass"] for c in checks):
        raise ValueError("Safety, worker, or asset checks changed. Run Cutover check again")
    with db.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s FOR UPDATE",
                           ("cutover_check:"+str(data.get("check_id")),)).fetchone()
        if (not row or row["payload"].get("used") or
            datetime.fromisoformat(row["payload"]["expires_at"]) <= datetime.now(timezone.utc) or
            row["payload"]["fingerprint"] != machine_fingerprint(b)):
            raise ValueError("Check expired or bundle/writer changed. Run Cutover check again")
        from src.database_security import check as security
        if any(r["Status"] != "PASS" for r in security(conn)):
            raise ValueError("Database safety changed; cutover refused")
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES('admin_lock_owner',%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload",
                     (Jsonb(dict(owner="web",permanent=True,approved_at=datetime.now(timezone.utc).isoformat())),))
        conn.execute("UPDATE ledger_settings SET payload=payload || '{\"used\":true}'::jsonb WHERE name=%s",
                     ("cutover_check:"+str(data.get("check_id")),))
    return dict(owner="web")
