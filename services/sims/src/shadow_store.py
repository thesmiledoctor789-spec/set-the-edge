"""Admin-only append-only shadow evidence. Never imported by public/kit code."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab_store as db
from src.prediction_log import kickoff_time
from src.shadow_picks import STAT_LABELS, market_snapshot, prop_forecast, number, implied


def eligible(job):
    if job["kind"] not in ("final", "news"):
        return False
    if not job.get("started_at"):
        return False
    with db.connect() as conn:
        # Publish transfers schema, not seed rows. Initialize with DML only
        # when handling the next Final; never replay legacy completed jobs.
        if job["kind"] == "final":
            conn.execute("INSERT INTO ledger_shadow_control(singleton,enabled_at) VALUES(true,%s) "
                         "ON CONFLICT(singleton) DO NOTHING", (job["started_at"],))
        row = conn.execute("SELECT enabled_at FROM ledger_shadow_control WHERE singleton=true").fetchone()
        if job["kind"] == "news" and not conn.execute(
            "SELECT 1 FROM ledger_shadow_runs WHERE game_id=%s AND kind='final' LIMIT 1",
            (job["game_id"],)).fetchone():
            return False
    return bool(row and job.get("started_at") and
                pd.Timestamp(job["started_at"]) >= pd.Timestamp(row["enabled_at"]))


def prepare(job, bundle, game, official, consensus):
    """Called only during a new Final/News; never enumerate past observations."""
    if not eligible(job):
        return None
    ko = kickoff_time(game)
    if ko is None or ko <= datetime.now(timezone.utc):
        raise ValueError("Shadow run must finish and be recorded before kickoff")
    from src.simlab_market import quote_rows
    from src.shadow_runtime import run
    quotes = list(bundle.get("market_quotes", [])) + quote_rows([job["game_id"]])
    quotes = [r for r in quotes if r["game_id"] == job["game_id"]]
    market = market_snapshot(quotes, consensus, official["simmed_at"])
    from src import workflow_store
    workflow_store.update(job["id"], progress=.65, message="Recording private raw shadow: 10,000 simulations")
    payload = run(bundle, job["game_id"], official, market)
    # Validate against actual game rosters at entry time, not a text name match.
    from src import simlab
    payload["roster"] = []
    for team in (game.home_team, game.away_team):
        people = simlab.roster(bundle, team)
        payload["roster"].extend(people[["player_id", "player_name", "position"]].assign(team=team).to_dict("records"))
    return dict(job=job, kickoff_at=ko, payload=payload)


def append(prepared, conn):
    if prepared is None:
        return
    job = prepared["job"]
    conn.execute(
        "INSERT INTO ledger_shadow_runs(workflow_job_id,game_id,season,week,kind,kickoff_at,payload) "
        "VALUES(%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(workflow_job_id) DO NOTHING",
        (job["id"], job["game_id"], job["season"], job["week"], job["kind"],
         prepared["kickoff_at"], Jsonb(db.safe_json(prepared["payload"]))))


def runs(season):
    with db.connect() as conn:
        return conn.execute("SELECT * FROM ledger_shadow_runs WHERE season=%s ORDER BY recorded_at,id",
                            (int(season),)).fetchall()


def save_prop(run_id, payload, entry_key=None):
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM ledger_shadow_runs WHERE id=%s", (int(run_id),)).fetchone()
        if not row:
            raise ValueError("Choose an existing Final/News shadow run")
        if row["kickoff_at"] <= datetime.now(timezone.utc):
            raise ValueError("Prop entry freezes at kickoff")
        clean = validate_prop(row, payload)
        return conn.execute(
            "INSERT INTO ledger_shadow_props(run_id,game_id,kickoff_at,entry_key,payload) VALUES(%s,%s,%s,%s,%s) "
            "ON CONFLICT(entry_key) DO NOTHING RETURNING id",
            (row["id"], row["game_id"], row["kickoff_at"], entry_key or str(uuid.uuid4()),
             Jsonb(db.safe_json(clean)))).fetchone()


def validate_prop(run, payload):
    data = run["payload"]
    matches = [p for p in data["roster"] if str(p["player_id"]) == str(payload.get("player_id"))]
    if len(matches) != 1:
        raise ValueError("Select a unique rostered player from this game")
    line = number(payload.get("line"))
    stat = payload.get("stat")
    if stat not in STAT_LABELS or line is None or line < 0:
        raise ValueError("Select a supported stat and a finite nonnegative line")
    if stat == "anytime_td" and line != .5:
        raise ValueError("Anytime TD uses line 0.5 (at least one rushing or receiving TD)")
    over, under = number(payload.get("over_price")), number(payload.get("under_price"))
    implied(over)
    one_sided = stat == "anytime_td" and under is None and payload.get("source") == "API"
    if not one_sided:
        implied(under)
    book = str(payload.get("book", "")).strip()
    if not book or len(book) > 100:
        raise ValueError("Enter a sportsbook name, up to 100 characters")
    pid = str(matches[0]["player_id"])
    forecasts = {track: prop_forecast(data[key].get(pid, {}).get(stat), line, over, under)
                 for track, key in (("Shadow PBP", "players"), ("Player Layer", "official_players"))}
    return dict(player_id=pid, player_name=matches[0]["player_name"], team=matches[0]["team"],
                stat=stat, line=line, over_price=over, under_price=under, book=book,
                forecasts=forecasts, model_version=data["engine_version"],
                source=payload.get("source", "Manual"),
                official_version=data["official_version"], bundle_id=data["bundle_id"],
                probability_basis=("Retained Final/News simulation; Yes-only break-even price, not de-vigged"
                                   if one_sided else
                                   "Retained Final/News simulation; conditional non-push edge vs paired de-vig prices"))


def props(season):
    from src.shadow_api_props import effective
    with db.connect() as conn:
        return effective(conn.execute("SELECT p.*,r.season,r.week FROM ledger_shadow_props p JOIN ledger_shadow_runs r "
                            "ON r.id=p.run_id WHERE r.season=%s ORDER BY p.entered_at,p.id", (int(season),)).fetchall())


def actuals(season):
    with db.connect() as conn:
        return {(r["week"], r["player_id"]): r["payload"] for r in conn.execute(
            "SELECT * FROM ledger_shadow_actuals WHERE season=%s", (int(season),))}


def refresh_actuals(bundle):
    """Only captured shadow props; absent rows stay unknown, not zero."""
    import io
    import requests
    from src.simlab_scores import score_rows
    season = int(bundle["season"])
    selected = props(season)
    finals = {r["game_id"] for r in score_rows(season)}
    wanted = {(r["week"], r["payload"]["player_id"]) for r in selected if r["game_id"] in finals}
    if not wanted:
        return 0
    url = f"https://github.com/nflverse/nflverse-data/releases/download/player_stats/player_stats_{season}.csv"
    response = requests.get(url, timeout=(5, 30))
    response.raise_for_status()
    if len(response.content) > 25_000_000:
        raise ValueError("nflverse player stats download exceeded the safe size")
    frame = pd.read_csv(io.BytesIO(response.content), dtype={"player_id": str})
    if not {"player_id", "week", "season_type"} <= set(frame):
        raise ValueError("nflverse player stat identity columns missing")
    count = 0
    with db.connect() as conn:
        for row in frame.loc[frame.season_type.eq("REG")].to_dict("records"):
            key = (int(row["week"]), str(row["player_id"]))
            if key not in wanted:
                continue
            values = {s: number(row.get(s)) for s in STAT_LABELS if s != "anytime_td"}
            rush, rec = values.get("rushing_tds"), values.get("receiving_tds")
            values["anytime_td"] = None if rush is None or rec is None else rush+rec
            conn.execute("INSERT INTO ledger_shadow_actuals(season,week,player_id,payload) VALUES(%s,%s,%s,%s) "
                         "ON CONFLICT(season,week,player_id) DO UPDATE SET payload=EXCLUDED.payload,refreshed_at=now()",
                         (season, key[0], key[1], Jsonb(values)))
            count += 1
    return count
