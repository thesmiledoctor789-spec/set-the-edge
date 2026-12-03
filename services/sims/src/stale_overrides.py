"""Derived stale flags against each immutable bundle; saved rows stay untouched."""
from src.player_usage import name_key


def current_roster(bundle):
    r = bundle["effects"].layer.rosters
    r = r.loc[r.season.eq(bundle["season"]) & r.week.le(bundle["week"])]
    return r.loc[r.week.eq(r.groupby("team").week.transform("max"))]


def describe(bundle, row, *, current=None, identities=None):
    r = current_roster(bundle) if current is None else current
    name = row.get("player_name") or row.get("qb_name") or ""
    key = name_key(name)
    here = r.loc[r.player_name.map(name_key).eq(key)]
    # Historical spelling/suffix changes resolve through stable player identity.
    if identities is None:
        history = bundle["effects"].layer.rosters
        history = history.loc[history.season.le(bundle["season"]) &
                              history.player_name.map(name_key).eq(key)]
        ids = set(history.player_id) | set(here.player_id)
    else:
        ids = identities.get(key, set()) | set(here.player_id)
    matches = r.loc[r.player_id.isin(ids)]
    teams = sorted(set(matches.team))
    new = teams[0] if len(teams) == 1 else None
    valid = row["team"] in teams
    message = (f"Stale override: {name} moved {row['team']} -> {new}" if new and not valid
               else f"Stale override: {name} is no longer on {row['team']}'s published roster")
    return dict(kind=row.get("kind", "player"), team=row["team"], player_name=name,
                new_team=new, stale=not valid, message=message,
                canonical_name=matches.player_name.iloc[0] if len(matches) else name)


def flagged(bundle, *, season=None, week=None):
    from src import simlab_store as db
    current = current_roster(bundle)
    history = bundle["effects"].layer.rosters
    names = history.loc[history.season.le(bundle["season"]), ["player_id", "player_name"]].drop_duplicates()
    identities = {}
    for row in names.itertuples(index=False):
        identities.setdefault(name_key(row.player_name), set()).add(row.player_id)
    flags = []
    for kind in ("player", "qb"):
        for row in db.overrides(kind, season or bundle["season"], week or bundle["week"]).to_dict("records"):
            item = describe(bundle, {**row, "kind": kind}, current=current, identities=identities)
            if item["stale"]:
                flags.append(item)
    return flags


def resolve(bundle, data):
    """Explicit owner action, compare against current bundle and avoid overwrites."""
    from src import simlab_store as db
    kind, team, name = data.get("kind"), data.get("team"), data.get("player_name")
    if kind not in ("player", "qb") or data.get("resolution") not in ("fix", "clear"):
        raise ValueError("Choose fix or clear for a saved player/QB override")
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT payload FROM ledger_overrides WHERE kind=%s AND season=%s AND week=%s "
            "AND team=%s FOR UPDATE",
            (kind, bundle["season"], bundle["week"], team)).fetchall()
        column = "player_name" if kind == "player" else "qb_name"
        matches = [r["payload"] for r in rows if name_key(r["payload"].get(column)) == name_key(name)]
        if len(matches) != 1:
            raise ValueError("Override changed; reload Today before resolving it")
        row = matches[0]
        flag = describe(bundle, {**row, "kind": kind})
        if not flag["stale"]:
            raise ValueError("Override is no longer stale; reload Today")
        if data["resolution"] == "fix":
            if kind == "qb" or not flag["new_team"]:
                raise ValueError("Confirm a starter on the game Inputs page; cannot infer a replacement")
            new = {**row, "team": flag["new_team"], "player_name": flag["canonical_name"]}
            subject = new["player_name"].strip().casefold()
            conflict = conn.execute("SELECT 1 FROM ledger_overrides WHERE kind=%s AND season=%s "
                "AND week=%s AND team=%s AND subject=%s",
                (kind, bundle["season"], bundle["week"], new["team"], subject)).fetchone()
            if conflict:
                raise ValueError("Destination already has an override; review it before clearing the old one")
            db.save_override(kind, new, conn=conn)
        db.save_override(kind, row, delete=True, conn=conn)
        from datetime import datetime, timezone
        from uuid import uuid4
        from psycopg.types.json import Jsonb
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",
            ("admin_audit:"+str(uuid4()), Jsonb(dict(operation="resolve_stale_override",
             at=datetime.now(timezone.utc).isoformat(), details={**flag, "resolution": data["resolution"]}))))
    return dict(resolved=True, message=f"{name}: stale override {data['resolution']} completed")
