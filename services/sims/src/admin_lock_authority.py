"""React admin is the sole lock writer, independent of obsolete DB settings."""
from src import simlab_store as db


def owner(conn=None):
    return "web"


def require(surface, conn=None):
    if surface != "web":
        raise ValueError("Only /admin can write official locks.")


def require_current_final(bundle, game_id, inputs):
    """Real web locks need their own current completed Final/News, not a rehearsal."""
    from src.workflow_store import latest_official
    official = latest_official(game_id)
    snapshot = (official or {}).get("result") or {}
    saved = db.simulations(bundle["bundle_id"]).get(game_id)
    from src.final_identity import reasons, fingerprint
    mismatches = reasons(bundle["bundle_id"], snapshot, inputs, saved)
    if not saved:
        mismatches.append("No saved simulation exists")
    if mismatches:
        raise ValueError("Run Final before locking. " + "; ".join(mismatches) +
            f". Final bundle={snapshot.get('bundle_id')}; latest bundle={bundle['bundle_id']}; "
            f"Final input fingerprint={fingerprint(snapshot.get('inputs'))}; "
            f"current input fingerprint={fingerprint(inputs)}")
