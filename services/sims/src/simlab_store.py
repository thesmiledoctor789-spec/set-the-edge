"""Durable simlab state. No DDL at startup and no production-local fallback."""
from __future__ import annotations

import csv
import json
import math
import os
from pathlib import Path
from uuid import uuid4

import pandas as pd
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from src import config

OVERRIDE_COLUMNS = {
    "qb": ["season", "week", "team", "qb_name"],
    "player": ["season", "week", "team", "player_name", "status", "tier", "share_multiplier"],
}
_api_pool = None


def start_api_pool():
    """Private API process only; workers/CLI/legacy retain their existing connections."""
    global _api_pool
    if _api_pool is None:
        from psycopg_pool import ConnectionPool
        _api_pool = ConnectionPool(os.environ["DATABASE_URL"], min_size=1, max_size=4,
                                   timeout=5,
                                   check=ConnectionPool.check_connection,
                                   kwargs={"row_factory": dict_row, "connect_timeout": 5,
                                           "options": "-c statement_timeout=30000 -c lock_timeout=5000",
                                           "keepalives": 1, "keepalives_idle": 30,
                                           "keepalives_interval": 10, "keepalives_count": 3,
                                           "tcp_user_timeout": 15000},
                                   name="private-admin")


def close_api_pool():
    global _api_pool
    if _api_pool is not None:
        _api_pool.close()
        _api_pool = None


def enabled():
    return os.getenv("SIMLAB_DATABASE", "false").lower() == "true"


def connect():
    if _api_pool is not None:
        return _api_pool.connection()
    return psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, connect_timeout=5)


def worker_lock_connection():
    """A lane's long-lived advisory lock must never lease an HTTP pool slot.

    Keep this session until the child exits: releasing the advisory lock early
    would allow a second process to execute the same lane concurrently.
    """
    return psycopg.connect(
        os.environ["DATABASE_URL"], row_factory=dict_row, connect_timeout=5,
        options="-c statement_timeout=30000 -c lock_timeout=5000",
        keepalives=1, keepalives_idle=30, keepalives_interval=10, keepalives_count=3,
        tcp_user_timeout=15000, application_name="ledger-worker-lane",
    )


def safe_json(value):
    from src.publish import _json_value
    return _json_value(value)


def picks():
    with connect() as conn:
        return [r["payload"] for r in conn.execute(
            "SELECT payload FROM ledger_picks ORDER BY created_at, game_id")]


def append_picks(rows, inputs=None, conn=None):
    """One transaction, strict uniqueness. A race cannot overwrite any game."""
    if conn is None:
        with connect() as connection:
            return append_picks(rows, inputs, connection)
    for row in rows:
        conn.execute("INSERT INTO ledger_picks (game_id,payload,inputs) VALUES (%s,%s,%s)",
                     (row["game_id"], Jsonb(safe_json(row)), Jsonb(safe_json(inputs or {}))))
        try:
            from src.public_publish import publish_pick_only
            publish_pick_only(row, conn)
        except Exception:
            # A missing publication migration cannot turn a valid official lock
            # into a failed/overwritten pick. UI surfaces retained retry evidence.
            import logging
            logging.exception("Official pick unchanged; automatic public display copy could not be written")
    return len(rows)


def overrides(kind, season=None, week=None):
    if kind not in OVERRIDE_COLUMNS:
        raise ValueError("Unknown override kind")
    with connect() as conn:
        rows = conn.execute(
            "SELECT payload FROM ledger_overrides WHERE kind=%s "
            "AND (%s::int IS NULL OR season=%s) AND (%s::int IS NULL OR week=%s) "
            "ORDER BY season,week,team,subject", (kind, season, season, week, week)).fetchall()
    frame = pd.DataFrame([r["payload"] for r in rows], columns=OVERRIDE_COLUMNS[kind])
    if kind == "player" and any(r["payload"].get("situational_shares") for r in rows):
        frame["situational_shares"] = [r["payload"].get("situational_shares",{}) for r in rows]
    for col in ("season", "week"):
        frame[col] = pd.to_numeric(frame[col]).astype(int)
    return frame


def save_override(kind, row, delete=False, conn=None):
    if kind not in (*OVERRIDE_COLUMNS, "weather"):
        raise ValueError("Unknown override kind")
    season, week = int(row["season"]), int(row["week"])
    if not 2017 <= season <= config.CURRENT_SEASON or not 1 <= week <= 22:
        raise ValueError("Invalid override season/week")
    team = str(row.get("team", ""))
    if team not in config.TEAMS:
        raise ValueError("Unknown team")
    subject = str(row.get("game_id", "")) if kind == "weather" else (
        str(row.get("player_name", "")).strip().casefold() if kind == "player" else "")
    if kind == "player":
        if row["status"] not in ("in", "out") or row.get("tier", "") not in ("", "elite", "starter", "backup"):
            raise ValueError("Invalid player override")
        multiplier = float(row.get("share_multiplier", 1))
        if not math.isfinite(multiplier) or multiplier < 0:
            raise ValueError("Share multiplier must be finite and nonnegative")
    if kind == "qb" and not str(row.get("qb_name", "")).strip():
        raise ValueError("QB name is required")
    if conn is None:
        with connect() as connection:
            return save_override(kind, row, delete, connection)
    if delete:
        conn.execute("DELETE FROM ledger_overrides WHERE kind=%s AND season=%s AND week=%s AND team=%s AND subject=%s",
                     (kind, season, week, team, subject))
    else:
        conn.execute(
            "INSERT INTO ledger_overrides (kind,season,week,team,subject,payload) VALUES (%s,%s,%s,%s,%s,%s) "
            "ON CONFLICT (kind,season,week,team,subject) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now()",
            (kind, season, week, team, subject, Jsonb(safe_json(row))))


def weather(game_id):
    with connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_overrides WHERE kind='weather' AND subject=%s",
                           (game_id,)).fetchone()
    return row["payload"] if row else None


def save_simulation(game_id, bundle_id, inputs, results, baseline):
    with connect() as conn:
        conn.execute(
            "INSERT INTO ledger_simulations (game_id,bundle_id,inputs,baseline,results) VALUES (%s,%s,%s,%s,%s) "
            "ON CONFLICT (game_id) DO UPDATE SET bundle_id=EXCLUDED.bundle_id,inputs=EXCLUDED.inputs,"
            "baseline=EXCLUDED.baseline,results=EXCLUDED.results,simmed_at=now()",
            (game_id, bundle_id, Jsonb(safe_json(inputs)), Jsonb(safe_json(baseline)), Jsonb(safe_json(results))))
        append_simulation(game_id, bundle_id, inputs, results, conn=conn)


def append_simulation(game_id, bundle_id, inputs, results, *, tier="Unlocked",
                      as_of=None, provenance=None, run_key=None, conn=None):
    if conn is None:
        with connect() as connection:
            return append_simulation(game_id, bundle_id, inputs, results, tier=tier,
                                     as_of=as_of, provenance=provenance, run_key=run_key, conn=connection)
    s = results["summary"]
    conn.execute(
        "INSERT INTO ledger_simulation_history "
        "(run_key,game_id,season,week,tier,model_version,bundle_id,as_of,inputs,results,market,provenance) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,coalesce(%s::timestamptz,now()),%s,%s,%s,%s) "
        "ON CONFLICT (run_key) DO NOTHING",
        (run_key or str(uuid4()), game_id, int(s["season"]), int(s["week"]), tier,
         results["model_version"], bundle_id, as_of, Jsonb(safe_json(inputs)),
         Jsonb(safe_json(results)), Jsonb(safe_json(results.get("market", {}))), Jsonb(safe_json(provenance or {}))))


def observations(season, week=None):
    with connect() as conn:
        return conn.execute(
            "SELECT * FROM ledger_simulation_history WHERE season=%s AND (%s::int IS NULL OR week=%s) "
            "ORDER BY saved_at,id", (int(season), week, week)).fetchall()


def retro_gap(game, reason):
    with connect() as conn:
        if reason is None:
            conn.execute("DELETE FROM ledger_retro_gaps WHERE game_id=%s", (game.game_id,))
        else:
            conn.execute("INSERT INTO ledger_retro_gaps (game_id,season,week,reason) VALUES (%s,%s,%s,%s) "
                         "ON CONFLICT(game_id) DO UPDATE SET reason=EXCLUDED.reason,updated_at=now()",
                         (game.game_id, int(game.season), int(game.week), reason))


def retro_gaps(season):
    with connect() as conn:
        return conn.execute("SELECT * FROM ledger_retro_gaps WHERE season=%s ORDER BY week,game_id", (int(season),)).fetchall()


def archive_existing_simulations(conn):
    """Explicit record import, preserving original database save time.

    Older results stored the line used in summary. It is consensus only when
    that market's manual comparison was blank. Never relabel a manual line.
    """
    return conn.execute("""
        INSERT INTO ledger_simulation_history
          (run_key,game_id,season,week,tier,model_version,bundle_id,saved_at,as_of,inputs,results,market,provenance)
        SELECT 'legacy:'||game_id||':'||simmed_at::text,game_id,
          (results->'summary'->>'season')::integer,(results->'summary'->>'week')::integer,
          'Unlocked',results->>'model_version',bundle_id,simmed_at,simmed_at,inputs,results,
          coalesce(results->'market',jsonb_build_object(
            'spread',CASE WHEN inputs->>'manual_spread' IS NULL THEN results->'summary'->'consensus_spread' ELSE NULL END,
            'total',CASE WHEN inputs->>'manual_total' IS NULL THEN results->'summary'->'consensus_total' ELSE NULL END,
            'spread_source',CASE WHEN inputs->>'manual_spread' IS NULL THEN 'Original sim consensus' ELSE 'Missing original consensus (manual comparison used)' END,
            'total_source',CASE WHEN inputs->>'manual_total' IS NULL THEN 'Original sim consensus' ELSE 'Missing original consensus (manual comparison used)' END)),
          '{"source":"existing saved simulation; original server time"}'::jsonb
        FROM ledger_simulations ON CONFLICT(run_key) DO NOTHING
    """).rowcount


def simulation(game_id):
    """Fetch one game's mutable draft, never all league-wide distributions."""
    with connect() as conn:
        return conn.execute("SELECT * FROM ledger_simulations WHERE game_id=%s",
                            (game_id,)).fetchone()


def simulations(bundle_id):
    # A source-only bundle refresh must not hide the latest saved official sim.
    # ledger_simulations is one row per game; preserve its original bundle/input
    # provenance and require a fresh matching sim before locking a new bundle.
    with connect() as conn:
        return {r["game_id"]: r for r in conn.execute(
            "SELECT * FROM ledger_simulations ORDER BY game_id")}


def save_scenario(name, game_id, bundle_id, inputs, results):
    name = name.strip()
    if not 1 <= len(name) <= 120:
        raise ValueError("Scenario name must be 1–120 characters")
    scenario_id = str(uuid4())
    with connect() as conn:
        conn.execute("INSERT INTO ledger_scenarios (id,name,game_id,bundle_id,inputs,results) VALUES (%s,%s,%s,%s,%s,%s)",
                     (scenario_id, name, game_id, bundle_id, Jsonb(safe_json(inputs)), Jsonb(safe_json(results))))
    return scenario_id


def scenarios(game_id):
    with connect() as conn:
        return conn.execute("SELECT * FROM ledger_scenarios WHERE game_id=%s ORDER BY created_at DESC",
                            (game_id,)).fetchall()


def migrate_csvs():
    """Workspace-only, idempotent DATA import. Schema is applied separately in dev."""
    # This is an explicit workspace command, never called by app startup/build.
    sources = [("picks", config.OFFICIAL_PICKS_PATH),
               ("qb", config.QB_OVERRIDES_PATH), ("player", config.PLAYER_OVERRIDES_PATH),
               ("weather", config.PROJECT_ROOT / "data/overrides/weather_overrides.csv")]
    report = {}
    with connect() as conn:
        for kind, path in sources:
            rows = list(csv.DictReader(path.open())) if path.exists() else []
            matched = 0
            for row in rows:
                if kind == "picks":
                    old = conn.execute("SELECT payload FROM ledger_picks WHERE game_id=%s",
                                       (row["game_id"],)).fetchone()
                    if old and old["payload"] != row:
                        raise ValueError(f"Existing pick conflicts with CSV: {row['game_id']}")
                    if not old:
                        append_picks([row], {"source": "workspace_csv_import"}, conn)
                    saved = conn.execute("SELECT payload FROM ledger_picks WHERE game_id=%s",
                                         (row["game_id"],)).fetchone()["payload"]
                else:
                    subject = row.get("game_id", "") if kind == "weather" else (
                        row.get("player_name", "").strip().casefold() if kind == "player" else "")
                    existing = conn.execute(
                        "SELECT payload FROM ledger_overrides WHERE kind=%s AND season=%s AND week=%s AND team=%s AND subject=%s",
                        (kind, int(row["season"]), int(row["week"]), row["team"], subject)).fetchone()
                    if existing and existing["payload"] != row:
                        raise ValueError(f"Existing {kind} override conflicts with CSV; refusing to overwrite newer state")
                    if not existing:
                        save_override(kind, row, conn=conn)
                    saved = row if not existing else existing["payload"]
                if saved != row:
                    raise AssertionError("CSV import changed values")
                matched += 1
            if kind == "picks":
                total = conn.execute("SELECT count(*) AS n FROM ledger_picks").fetchone()["n"]
            else:
                total = conn.execute("SELECT count(*) AS n FROM ledger_overrides WHERE kind=%s", (kind,)).fetchone()["n"]
            report[kind] = {"csv_rows": len(rows), "matched_exactly": matched, "database_rows": total}
    return report


if __name__ == "__main__":
    print(json.dumps(migrate_csvs(), indent=2))
