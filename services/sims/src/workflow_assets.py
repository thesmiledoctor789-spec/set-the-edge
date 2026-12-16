"""Content-addressed private workflow files, separate from reviewed public metadata."""
import hashlib
from pathlib import Path
import json
import tarfile
import tempfile

from replit.object_storage import Client

PREFIX = "sunday-ledger/workflow/"
SEED = PREFIX + "runtime/latest.json"
STATE = PREFIX + "state/latest.json"


def put_file(file, category="kits"):
    file = Path(file)
    with file.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
    key = f"{PREFIX}{category}/{digest}/{file.name}"
    Client().upload_from_filename(key, str(file))
    mime = {".mp4": "video/mp4", ".png": "image/png", ".json": "application/json",
            ".txt": "text/plain", ".gz": "application/gzip"}.get(file.suffix, "application/octet-stream")
    return dict(name=file.name, object=key, sha256=digest, bytes=file.stat().st_size, mime=mime)


def asset_bytes(asset):
    key = asset["object"]
    if not key.startswith(PREFIX) or ".." in key.split("/"):
        raise ValueError("Invalid private asset")
    raw = Client().download_as_bytes(key)
    if hashlib.sha256(raw).hexdigest() != asset["sha256"]:
        raise ValueError("Asset checksum mismatch")
    return raw


def restore(pointer):
    """Trusted project-owned archives only, no symlinks or path traversal."""
    client = Client()
    meta = json.loads(client.download_as_text(pointer))
    with tempfile.TemporaryDirectory(prefix="ledger-restore-") as temp:
        dest = Path(temp)/"state.tar.gz"
        client.download_to_filename(meta["object"], str(dest))
        with dest.open("rb") as handle:
            digest = hashlib.file_digest(handle, "sha256").hexdigest()
        if digest != meta["sha256"]:
            raise ValueError("Runtime source checksum mismatch")
        with tarfile.open(dest) as archive:
            for member in archive.getmembers():
                path = Path(member.name)
                if path.is_absolute() or ".." in path.parts or not (member.isfile() or member.isdir()):
                    raise ValueError("Unsafe runtime archive entry")
                if path.parts[0] not in {"data", "generated-artifacts"}:
                    raise ValueError("Runtime archive escaped its data directories")
            archive.extractall(Path.cwd(), filter="data")
    return meta


def checkpoint(pointer=STATE):
    """Caches are disposable; persist an archive so redeploys need no workspace."""
    from src.pbp_sim.phase11b import FROZEN
    with tempfile.TemporaryDirectory(prefix="ledger-checkpoint-") as temp:
        dest = Path(temp)/"runtime.tar.gz"
        with tarfile.open(dest, "w:gz", compresslevel=1) as archive:
            for root in (Path("data/raw"), Path("data/processed"), Path("data/external"),
                         FROZEN, Path("generated-artifacts/workflow-resources")):
                if root.exists():
                    for file in root.rglob("*"):
                        if file.is_file() and not file.name.endswith(".tmp"):
                            archive.add(file, arcname=str(file.resolve().relative_to(Path.cwd())), recursive=False)
        meta = put_file(dest, "runtime")
        from datetime import datetime, timezone
        meta["published_at"] = datetime.now(timezone.utc).isoformat()
        # Immutable content before mutable pointer. No picks/grades/override CSVs.
        Client().upload_from_text(pointer, json.dumps(meta))
    return meta


CALIBRATION = Path("data/processed/residual_calibration.csv")


def deployed_calibration():
    """The calibration file that shipped with this code, read before the restore."""
    return CALIBRATION.read_bytes() if CALIBRATION.exists() else None


def keep_deployed_calibration(deployed):
    """The saved data archive must not replace the calibration the code needs.

    The calibration file is tied to the code: a model change refits it and the new
    file is committed. The archive is written after a weekly rebuild, so after a
    model change it still held the file from before the change. Restoring it over
    the deployed one made the next weekly rebuild stop with "No leakage-safe
    calibration" (Week 13, Dec 1 2026). The archived file is kept only when it fits
    the running code and the deployed one does not.
    """
    if deployed is None:
        return
    import io
    import pandas as pd
    from src.calibration import calibration_signature
    def fits(raw):
        try:
            return bool(pd.read_csv(io.BytesIO(raw))["calibration_signature"].eq(calibration_signature()).any())
        except Exception:
            return False
    restored = CALIBRATION.read_bytes() if CALIBRATION.exists() else None
    if restored == deployed or (restored is not None and fits(restored) and not fits(deployed)):
        return
    CALIBRATION.parent.mkdir(parents=True, exist_ok=True)
    CALIBRATION.write_bytes(deployed)
    print("Calibration: kept the file deployed with this code over the archived one", flush=True)


def ensure_runtime():
    """Restore once per ephemeral container, then use its replaceable cache."""
    marker = Path("generated-artifacts/workflow-resources/.restored")
    if marker.exists():
        return
    client = Client()
    # Exists is a metadata operation, not a stale-data fallback on download errors.
    pointer = STATE if client.exists(STATE) else SEED
    deployed = deployed_calibration()
    restore(pointer)
    keep_deployed_calibration(deployed)
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.touch()
