"""One semantic identity for Final, review and locking; never modifies inputs."""
import hashlib
import json
from src import simlab_store as db


def canonical(inputs):
    value = db.safe_json(inputs or {})
    value = json.loads(json.dumps(value))
    weather = value.get("weather")
    if weather is not None:
        # Only these weather fields enter inference. Forecast labels, capture
        # times and stadium/source bookkeeping are retained, but not math inputs.
        value["weather"] = {k: weather.get(k) for k in
                            ("temperature", "wind", "precipitation", "roof")}
    if "players" in value:
        value["players"] = sorted(
            [{k: v for k, v in row.items() if k not in ("season", "week")}
             for row in value["players"]],
            key=lambda r: (r.get("team", ""), r.get("player_name", "")))
    def numbers(v):
        if isinstance(v, dict):
            return {k: numbers(x) for k, x in v.items()}
        if isinstance(v, list):
            return [numbers(x) for x in v]
        if isinstance(v, float) and v.is_integer():
            return int(v)
        return v
    return numbers(value)


def fingerprint(inputs):
    return hashlib.sha256(json.dumps(canonical(inputs), sort_keys=True,
        separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def differences(before, after, path=""):
    if isinstance(before, dict) and isinstance(after, dict):
        result = []
        for key in sorted(before.keys() | after.keys()):
            field = f"{path}.{key}" if path else key
            if key not in before or key not in after:
                result.append(f"{field}: {before.get(key)!r} -> {after.get(key)!r}")
            else:
                result.extend(differences(before[key], after[key], field))
        return result
    if before != after:
        if isinstance(before, list) and isinstance(after, list):
            # Player identities, rather than unstable grid row numbers.
            if path == "players":
                key = lambda rows: {f"{r.get('team')}/{r.get('player_name')}": r for r in rows}
                return differences(key(before), key(after), path)
        return [f"{path}: {before!r} -> {after!r}"]
    return []


def changes(before, after):
    return differences(canonical(before), canonical(after))


def reasons(bundle_id, snapshot, inputs, saved=None):
    result = []
    if not snapshot:
        return ["No completed Final/News exists"]
    if snapshot.get("bundle_id") != bundle_id:
        result.append(f"Bundle changed: Final={snapshot.get('bundle_id')}; latest={bundle_id}")
    result.extend("Input changed: "+s for s in changes(snapshot.get("inputs"), inputs))
    if saved is not None and (saved.get("bundle_id") != snapshot.get("bundle_id") or
            saved.get("results", {}).get("simmed_at") != snapshot.get("simmed_at")):
        result.append("Latest saved simulation is not this completed Final/News")
    return result
