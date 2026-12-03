"""Private owner-uploaded coverage/DC sources. No public publication or model fit."""
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from replit.object_storage import Client

POINTER = "sunday-ledger/workflow/sources/latest.json"


def save_upload(coverage=None, dc=None):
    from src.engine_coverage_current import validate_coverage, validate_dc
    files = {}
    for name, raw, validator in (("coverage_2026.csv", coverage, validate_coverage),
                                 ("dc_changes_2026.csv", dc, validate_dc)):
        if raw is not None:
            if len(raw) > 2_000_000:
                raise ValueError("Coverage/DC CSV must be smaller than 2 MB")
            validator(raw)
            digest = hashlib.sha256(raw).hexdigest()
            files[name] = dict(object=f"sunday-ledger/workflow/sources/{digest}/{name}",
                               sha256=digest)
    if not files:
        raise ValueError("Choose a coverage or defensive-coordinator CSV")
    client = Client()
    previous = json.loads(client.download_as_text(POINTER)) if client.exists(POINTER) else {"files": {}}
    for name, meta in files.items():
        client.upload_from_bytes(meta["object"], coverage if name.startswith("coverage") else dc)
    meta = dict(uploaded_at=datetime.now(timezone.utc).isoformat(),
                files={**previous["files"], **files})
    client.upload_from_text(POINTER, json.dumps(meta))
    return meta


def restore_uploads():
    client = Client()
    if not client.exists(POINTER):
        return
    meta = json.loads(client.download_as_text(POINTER))
    root = Path("data/external")
    root.mkdir(parents=True, exist_ok=True)
    for name, item in meta["files"].items():
        if name not in ("coverage_2026.csv", "dc_changes_2026.csv"):
            raise ValueError("Unexpected private coverage source")
        raw = client.download_as_bytes(item["object"])
        if hashlib.sha256(raw).hexdigest() != item["sha256"]:
            raise ValueError("Coverage source checksum mismatch")
        path = root/name
        if not path.exists() or path.read_bytes() != raw:
            temp = path.with_suffix(".tmp")
            temp.write_bytes(raw)
            temp.replace(path)
