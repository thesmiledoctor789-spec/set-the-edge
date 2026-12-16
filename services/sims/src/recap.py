"""Versioned portrait recaps from current public grading; never private forecasts."""
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4
import base64
import hashlib
import json
import subprocess
import sys
import tempfile
import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab_store as store, official_record
from src.props_report import segments, summarize

ROOT = Path(__file__).resolve().parents[1]
SCOPES = {"thursday": 3, "sunday": 6, "monday": 0, "week": None}


def in_scope(kickoff, scope):
    if scope == "week":
        return True
    return bool(kickoff) and pd.Timestamp(kickoff).tz_convert("America/Chicago").weekday() == SCOPES[scope]


def data(bundle, season, week, scope, *, conn=None, publications=None):
    if scope not in SCOPES or not 1 <= week <= 22:
        raise ValueError("Choose Thursday, Sunday, Monday or full week and a valid week")
    publications = official_record.published(conn) if publications is None else publications
    season_games = [g for g in publications if int(g["season"]) == season and int(g["week"]) <= week]
    selected = [g for g in season_games if int(g["week"]) == week and in_scope(g.get("kickoff"), scope)]
    def props(games):
        return [p for g in games for p in g.get("official_prop_record", [])
                if not (season == 2026 and int(g["week"]) == 8)]
    scoped_props = props(selected)
    season_props = props(season_games)
    lotto = ("first_td", "anytime_td", "last_td", "two_plus_td")
    # The week's official props, in kickoff order, for the two prop cards.
    prop_rows = sorted(({k: p.get(k) for k in ("player_name", "team", "opponent", "stat", "side", "line",
                                                 "price", "role", "result", "units", "kickoff")}
                        for p in scoped_props if p.get("stat") not in lotto and not p.get("category")),
                       key=lambda p: (str(p.get("kickoff")), str(p.get("player_name"))))
    # The week's top 10 TD plays (a separate list from the props since Nov 28 2026), for their own card.
    td_rows = sorted(({k: p.get(k) for k in ("player_name", "team", "opponent", "stat", "price", "book",
                                               "probability", "result", "units", "kickoff")}
                      for g in selected for p in g.get("official_td_record", [])),
                     key=lambda p: (str(p.get("kickoff")), str(p.get("player_name"))))
    rows = official_record.rows(selected)
    logos = {f.stem: "data:image/png;base64,"+base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT/"assets/logos").glob("*.png")}
    marks = list((ROOT/"artifacts/sunday-ledger-public/public").glob("set-the-edge-icon.svg"))
    return store.safe_json(dict(season=season, week=week, scope=scope,
        as_of=datetime.now(timezone.utc).isoformat(), games=rows,
        pending=sum(r["winner_result"] not in ("W", "L", "P") for r in rows),
        totals=official_record.totals(selected, scoped_props), segments=segments(scoped_props),
        prop_rows=prop_rows,
        season_totals=official_record.totals(season_games, season_props),
        season_segments=segments(season_props), td_rows=td_rows,
        ledger=ledger(selected, scoped_props), season_ledger=ledger(season_games, season_props), logos=logos,
        fonts={f.stem: "data:font/woff2;base64,"+base64.b64encode(f.read_bytes()).decode()
               for f in (ROOT/"assets/fonts").glob("*.woff2")},
        mark="data:image/svg+xml;base64,"+base64.b64encode(marks[0].read_bytes()).decode() if marks else None))


LOTTO = ("first_td", "anytime_td", "last_td", "two_plus_td")


def ledger(games, props):
    """The report-card rows (Dec 4 2026): player props first, then the top 10 TDs, then the game picks,
    and a total line over all of them (record, units, ROI on units risked).

    Player props are the official starter props. Backup props (picked through 2026 Week 12) are not
    graded here at all. Top 10 TDs come from each game's official_td_record.
    """
    from src.official_record import accounting, eligible
    picks = [r for r in props if r.get("role") == "Starter" and r.get("stat") not in LOTTO and not r.get("category")]
    tds = [r for g in games for r in g.get("official_td_record", [])]
    markets = [("props", "Player props", "flat 1u", picks), ("tds", "Top 10 TDs", "flat 1u", tds)]
    for key, label, sub, market in (("ats", "Spread", "flat 1u", "spread"),
                                    ("winners", "Winner", "2u / 1u / 0.5u by tag", "winner"),
                                    ("ou", "Over/Under", "flat 1u", "total")):
        markets.append((key, label, sub, [accounting(g["official"]["picks"][market], market)
                                          for g in games if eligible(g) and market in g["official"]["picks"]]))
    rows = [dict(key=key, label=label, sub=sub, **summarize(entries)) for key, label, sub, entries in markets]
    return dict(rows=rows, total=summarize([e for *_, entries in markets for e in entries]))


def cards(payload):
    """How many cards a week's set has; mirrors recapKinds in the template.

    Game picks, player props, week, season; plus the top 10 TDs when the week has any, plus backup
    props for a week that had them (none after 2026 Week 12).
    """
    return (4 + bool(payload.get("td_rows"))
            + any(p.get("role") == "Backup" for p in payload.get("prop_rows") or []))


def build_id():
    paths = ["src/recap.py", "src/official_record.py", "src/official_public.py",
             "src/props_report.py", "scripts/render-recaps.mjs",
             "artifacts/sunday-ledger-public/scripts/recap-template.mjs"]
    return hashlib.sha256(b"".join((ROOT/p).read_bytes() for p in paths)).hexdigest()


def digest(payload):
    return hashlib.sha256(json.dumps({k:v for k,v in payload.items()
        if k not in ("as_of", "logos", "mark", "fonts")}, sort_keys=True).encode()).hexdigest()


def validate_public_record(payload, current):
    for field in ("totals", "season_totals"):
        if payload[field] != current[field]:
            raise ValueError(f"Recap {field} do not match the current public Record")
    if digest(current) != digest(payload):
        raise ValueError("Public Record changed during rendering; regenerate")


def revisions():
    with store.connect() as conn:
        rows = conn.execute("SELECT payload FROM ledger_settings WHERE name LIKE 'recap:%%'").fetchall()
    return sorted([r["payload"] for r in rows], key=lambda r:r["generated_at"], reverse=True)


def latest_sets(items):
    latest = {}
    for item in sorted(items, key=lambda r:r["generated_at"], reverse=True):
        key = (item["season"], item["week"], item["scope"])
        if key not in latest:
            latest[key] = dict(item, history=[])
        else:
            latest[key]["history"].append(item)
    return list(latest.values())


def listed():
    current_build = build_id()
    return [dict(r, ready=bool(r.get("ready") and r.get("build") == current_build))
            for r in latest_sets(revisions())]


def get(identifier):
    if not identifier.isalnum() or len(identifier) > 64:
        raise ValueError("Invalid recap")
    with store.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", ("recap:"+identifier,)).fetchone()
    if not row:
        raise ValueError("Recap not found")
    return row["payload"]


def mark_posted(identifier):
    payload = get(identifier)
    if not payload.get("ready") or payload.get("build") != build_id():
        raise ValueError("Regenerate this recap with the current build before marking posted")
    if not any(r["id"] == identifier for r in listed()):
        raise ValueError("This recap was replaced by a newer revision")
    if digest(data(None, payload["season"], payload["week"], payload["scope"])) != payload["data_digest"]:
        raise ValueError("Public Record changed; regenerate the recap before marking posted")
    with store.connect() as conn:
        payload["posted_at"] = payload.get("posted_at") or datetime.now(timezone.utc).isoformat()
        conn.execute("UPDATE ledger_settings SET payload=%s WHERE name=%s", (Jsonb(payload),"recap:"+identifier))
    return payload


def render(payload, destination):
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    source = destination/"data.json"
    source.write_text(json.dumps(payload))
    from src.render_process import run
    run(["node", str(ROOT/"scripts/render-recaps.mjs"), str(source), str(destination)],
        cwd=ROOT, timeout=180)
    return sorted(destination.glob("*.png"))


def generate(bundle, season, week, scope):
    # A new Python AND Node process for each run: no retained imports, template,
    # model snapshot or render-worker cache survives a publish.
    result = subprocess.run([sys.executable, "-m", "src.recap_worker", str(season), str(week), scope],
                            cwd=ROOT, capture_output=True, text=True, timeout=240)
    if result.returncode:
        raise ValueError(result.stderr.strip().splitlines()[-1] if result.stderr.strip() else "Recap generation failed")
    return json.loads(result.stdout)


def generate_current(season, week, scope):
    from src.workflow_assets import put_file
    from PIL import Image
    # Serialize the whole same-scope operation, including identical concurrent requests.
    lock = f"recap:{season}:{week}:{scope}"
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (lock,))
        payload = data(None, season, week, scope, conn=conn)
        build = build_id()
        fingerprint = hashlib.sha256((build+digest(payload)).encode()).hexdigest()
        old = next((r for r in listed() if (r["season"],r["week"],r["scope"]) == (season,week,scope)), None)
        if old and old.get("fingerprint") == fingerprint and old.get("ready"):
            return old
        identifier = uuid4().hex
        with tempfile.TemporaryDirectory(prefix="ledger-recap-") as temporary:
            files = render(payload, temporary)
            expected = cards(payload)
            if len(files) != expected:
                raise ValueError(f"Recap renderer produced {len(files)} graphics; {expected} are expected")
            for f in files:
                with Image.open(f) as image:
                    if image.size != (1080, 1350):
                        raise ValueError("Recaps must be 1080x1350 portrait")
            assets = [put_file(f, category="recaps") for f in files]
        # Do not certify a set whose public totals or rows changed during rendering.
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        current = data(None, season, week, scope, conn=conn)
        validate_public_record(payload, current)
        if build_id() != build:
            raise ValueError("Build changed during rendering; regenerate")
        for i, asset in enumerate(assets):
            asset.update(width=1080, height=1350, url=f"/api/admin/recaps/{identifier}/assets/{i}")
        meta = dict(id=identifier, season=season, week=week, scope=scope,
            generated_at=datetime.now(timezone.utc).isoformat(), posted_at=None, assets=assets,
            fingerprint=fingerprint, build=build, data_digest=digest(payload), ready=True,
            validation=dict(source="Public Record", totals=payload["totals"],
                            season_totals=payload["season_totals"]), replaces=old["id"] if old else None)
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)", ("recap:"+identifier,Jsonb(meta)))
        return meta


def after_grading(bundle):
    import logging
    from src.props_records import refresh_public_records
    from src.official_public import refresh
    try:
        from src.simlab_leans import refresh_finals
        refresh_finals(bundle["season"])
        refresh_public_records()
        refresh()
        # One set per week (see cards()). Day-by-day sets were duplicates.
        generate(bundle, bundle["season"], bundle["week"], "week")
    except Exception as exc:
        logging.getLogger(__name__).exception("Recap generation failed")
        return str(exc)
    return None
