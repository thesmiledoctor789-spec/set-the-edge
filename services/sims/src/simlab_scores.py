"""Independent final-score ledger and derived grades; never writes picks or models."""
from __future__ import annotations

import io
import math
from datetime import datetime, timedelta, timezone

import pandas as pd
import requests
from psycopg.types.json import Jsonb

from src import simlab_store as store
from src.prediction_log import kickoff_time
from src.simlab_record import grade_record, number, record_summary

SCHEDULE_URL = "https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv"


def _score(value):
    try:
        score = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("Final scores must be whole numbers between 0 and 200.") from exc
    if not math.isfinite(score) or not score.is_integer() or not 0 <= score <= 200:
        raise ValueError("Final scores must be whole numbers between 0 and 200.")
    return int(score)


def parse_schedule(content, season):
    """Only paired scores establish a final; one missing score is not a final."""
    frame = pd.read_csv(io.BytesIO(content), dtype={"game_id": str})
    required = {"game_id", "season", "home_score", "away_score"}
    if not required.issubset(frame):
        raise ValueError("The nflverse schedule is missing required score columns.")
    frame = frame.loc[pd.to_numeric(frame.season, errors="raise").eq(int(season))].copy()
    if frame.empty:
        raise ValueError(f"nflverse has no schedule for {season}; previous finals were preserved.")
    if frame.game_id.isna().any() or frame.game_id.duplicated().any():
        raise ValueError("The nflverse schedule contains missing or duplicate game IDs.")
    rows = []
    for row in frame.itertuples(index=False):
        if not str(row.game_id).startswith(f"{int(season)}_"):
            raise ValueError("The nflverse schedule contains an inconsistent season/game ID.")
        if pd.isna(row.home_score) or pd.isna(row.away_score):
            continue
        rows.append(dict(game_id=row.game_id, season=int(season), home_score=_score(row.home_score),
                         away_score=_score(row.away_score), source="nflverse", result_status="final"))
    return rows


def fetch_finals(season):
    # Bypass nflreadpy's workspace/disk cache; fetch only its public schedule release.
    with requests.get(SCHEDULE_URL, timeout=(5, 20), stream=True,
                      headers={"Cache-Control": "no-cache"}) as response:
        response.raise_for_status()
        chunks, size = [], 0
        for chunk in response.iter_content(65536):
            size += len(chunk)
            if size > 12_000_000:
                raise ValueError("The nflverse schedule exceeded the safe download size.")
            chunks.append(chunk)
    return parse_schedule(b"".join(chunks), season)


def state(season):
    with store.connect() as conn:
        return conn.execute("SELECT * FROM ledger_score_refresh WHERE season=%s", (int(season),)).fetchone() or {}


def score_rows(season=None, conn=None):
    if conn is None:
        with store.connect() as connection:
            return score_rows(season, connection)
    return conn.execute(
        "SELECT f.*, c.pending_id, p.home_score AS pending_home_score, "
        "p.away_score AS pending_away_score, p.source AS pending_source "
        "FROM ledger_score_current c JOIN ledger_score_finals f ON f.id=c.final_id "
        "LEFT JOIN ledger_score_finals p ON p.id=c.pending_id "
        "WHERE (%s::int IS NULL OR f.season=%s) ORDER BY f.game_id", (season, season)).fetchall()


def overlay(schedule, rows):
    """Display/grading copy only. Frozen model inputs and cached bundle stay intact."""
    result = schedule.copy(deep=True)
    result["score_source"] = "Frozen schedule"
    result["score_fetched_at"] = None
    for row in rows:
        mask = result.game_id.eq(row["game_id"])
        result.loc[mask, ["home_score", "away_score"]] = [row["home_score"], row["away_score"]]
        result.loc[mask, "score_source"] = row["source"]
        result.loc[mask, "score_fetched_at"] = row["fetched_at"]
        if "result" in result:
            result.loc[mask, "result"] = row["home_score"]-row["away_score"]
        if "total" in result:
            result.loc[mask, "total"] = row["home_score"]+row["away_score"]
    result["score_status"] = result.home_score.notna() & result.away_score.notna()
    return result


def display_schedule(bundle):
    return overlay(bundle["schedules"], score_rows())


def _record(bundle, conn):
    season = int(bundle["season"])
    schedules = bundle["schedules"].loc[bundle["schedules"].season.eq(season)]
    schedules = overlay(schedules, score_rows(season, conn))
    picks = [r["payload"] for r in conn.execute("SELECT payload FROM ledger_picks ORDER BY game_id")
             if int(r["payload"]["season"]) == season]
    observations = conn.execute(
        "SELECT * FROM ledger_simulation_history WHERE season=%s ORDER BY saved_at,id", (season,)).fetchall()
    from src.simlab_market import quote_rows
    from src.simlab_market_data import history
    from src.simlab_record import save_derived
    result = grade_record(schedules, picks, observations, history(bundle, quote_rows(list(schedules.game_id))))
    save_derived(result)
    return result


def _pick_text(row):
    edge, line = number(row.get("ats_edge")), number(row.get("line_spread"))
    if row.get("ats_pick_team"):
        team = row["ats_pick_team"]
        handicap = number(row.get("ats_handicap"))
        if handicap is None and line is not None:
            handicap = -line if team == row["home_team"] else line
    elif edge is None or line is None or edge == 0:
        team, handicap = None, None
    else:
        home = edge > 0
        team = row["home_team"] if home else row["away_team"]
        handicap = -line if home else line
    ats = "No ATS Pick" if team is None or handicap is None else (
        f"{team} PK" if handicap == 0 else f"{team} {handicap:+.1f}")
    edge, line = number(row.get("ou_edge")), number(row.get("line_total"))
    ou = "No Total Pick" if edge is None or line is None or edge == 0 else (
        f"{'Over' if edge > 0 else 'Under'} {line:.1f}")
    return ats, ou


def _summary(bundle, before, after, conn, received=0):
    old = {} if before.empty else before.set_index("game_id").to_dict("index")
    new, changed = [], []
    for row in after.to_dict("records"):
        if row.get("ats_result") not in ("W", "L", "P", "N") and row.get("ou_result") not in ("W", "L", "P", "N"):
            continue
        prior = old.get(row["game_id"], {})
        if (row.get("ats_result"), row.get("ou_result")) == (prior.get("ats_result"), prior.get("ou_result")):
            continue
        ats, ou = _pick_text(row)
        item = dict(game_id=row["game_id"], tier=row["tier"], ats_pick=ats, ats_result=row["ats_result"],
                    ou_pick=ou, ou_result=row["ou_result"])
        (changed if prior.get("ats_result") or prior.get("ou_result") else new).append(item)
    conflicts = sum(r["pending_id"] is not None for r in score_rows(bundle["season"], conn))
    return store.safe_json(dict(newly_graded=new, regraded=changed, finals_received=received,
        conflicts=conflicts, refreshed_at=datetime.now(timezone.utc).isoformat(),
        season_record=record_summary(after).to_dict("records")))


def _ingest(conn, row):
    """Append competing source values; only explicit confirmation can select a mismatch."""
    current = conn.execute(
        "SELECT c.*,f.home_score,f.away_score,f.source FROM ledger_score_current c "
        "JOIN ledger_score_finals f ON f.id=c.final_id WHERE c.game_id=%s FOR UPDATE OF c",
        (row["game_id"],)).fetchone()
    same = current and (current["home_score"], current["away_score"]) == (row["home_score"], row["away_score"])
    if same and current["source"] == row["source"]:
        conn.execute("UPDATE ledger_score_current SET pending_id=NULL WHERE game_id=%s", (row["game_id"],))
        return
    if current and current["pending_id"]:
        pending = conn.execute("SELECT * FROM ledger_score_finals WHERE id=%s", (current["pending_id"],)).fetchone()
        if (pending["home_score"], pending["away_score"], pending["source"]) == (
                row["home_score"], row["away_score"], row["source"]):
            return
    version = conn.execute(
        "INSERT INTO ledger_score_finals(game_id,season,home_score,away_score,source,fetched_at) VALUES(%s,%s,%s,%s,%s,%s) RETURNING id",
        (*tuple(row[k] for k in ("game_id", "season", "home_score", "away_score", "source")),
         row.get("fetched_at") or datetime.now(timezone.utc))).fetchone()["id"]
    if current is None:
        conn.execute("INSERT INTO ledger_score_current(game_id,final_id) VALUES(%s,%s)", (row["game_id"], version))
    elif same:
        # Matching nflverse final replaces the manual label automatically.
        conn.execute("UPDATE ledger_score_current SET final_id=%s,pending_id=NULL WHERE game_id=%s",
                     (version, row["game_id"]))
    else:
        conn.execute("UPDATE ledger_score_current SET pending_id=%s WHERE game_id=%s", (version, row["game_id"]))


def _claim(season, automatic):
    """Persist the rate-limit attempt separately; a failed fetch commits zero finals."""
    with store.connect() as conn:
        if not conn.execute("SELECT pg_try_advisory_xact_lock(739305,%s) AS acquired", (season,)).fetchone()["acquired"]:
            raise RuntimeError("A score update is already running. Please try again shortly.")
        now = conn.execute("SELECT now() AS time").fetchone()["time"]
        prior = conn.execute("SELECT * FROM ledger_score_refresh WHERE season=%s FOR UPDATE", (season,)).fetchone() or {}
        if automatic and prior.get("last_refreshed_at") and now-prior["last_refreshed_at"] < timedelta(hours=6):
            return None
        if prior.get("last_attempt_at") and now-prior["last_attempt_at"] < timedelta(minutes=1):
            if automatic:
                return None
            wait = max(1, 60-int((now-prior["last_attempt_at"]).total_seconds()))
            raise RuntimeError(f"Scores can be refreshed once per minute. Try again in {wait} seconds.")
        conn.execute(
            "INSERT INTO ledger_score_refresh(season,last_attempt_at,last_error) VALUES(%s,%s,NULL) "
            "ON CONFLICT(season) DO UPDATE SET last_attempt_at=EXCLUDED.last_attempt_at,last_error=NULL",
            (season, now))
        return now


def refresh(bundle, automatic=False):
    season = int(bundle["season"])
    claimed = _claim(season, automatic)
    if claimed is None:
        return {"skipped": True}
    try:
        finals = fetch_finals(season)
        with store.connect() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(739305,%s)", (season,))
            before = _record(bundle, conn)
            # Preserve already-published finals on the first import too. A fresh
            # correction must not silently overwrite a final in the frozen schedule.
            known = {r["game_id"] for r in score_rows(season, conn)}
            cached = bundle["schedules"].loc[bundle["schedules"].season.eq(season)]
            for game in cached.dropna(subset=["home_score", "away_score"]).itertuples(index=False):
                if game.game_id not in known:
                    _ingest(conn, dict(game_id=game.game_id, season=season,
                        home_score=_score(game.home_score), away_score=_score(game.away_score),
                        source="nflverse", fetched_at=bundle.get("published_at")))
            for row in finals:
                _ingest(conn, row)
            after = _record(bundle, conn)
            summary = _summary(bundle, before, after, conn, len(finals))
            conn.execute(
                "UPDATE ledger_score_refresh SET last_refreshed_at=now(),last_error=NULL,summary=%s "
                "WHERE season=%s", (Jsonb(summary), season))
        # Separate private grading input. Failure cannot roll back official
        # scores or silently turn an unavailable player stat into zero.
        try:
            from src.shadow_store import refresh_actuals
            summary["shadow_player_rows"] = refresh_actuals(bundle)
        except Exception:
            summary["shadow_warning"] = "Shadow player stats unavailable; affected props remain pending."
        from src.recap import after_grading
        warning=after_grading(bundle)
        if warning:
            summary["recap_warning"]="Scores graded, but recap images could not be generated. Retry from Recaps."
        return summary
    except Exception as exc:
        message = "Could not refresh nflverse scores. No final scores or grades were changed. Please try again in a minute."
        if isinstance(exc, ValueError):
            message += " " + str(exc)
        with store.connect() as conn:
            conn.execute("UPDATE ledger_score_refresh SET last_error=%s WHERE season=%s AND last_attempt_at=%s",
                         (message, season, claimed))
        raise RuntimeError(message) from exc


def _game(bundle, game_id):
    games = bundle["schedules"].loc[bundle["schedules"].game_id.eq(game_id)]
    if len(games) != 1 or int(games.iloc[0].season) != int(bundle["season"]):
        raise ValueError("Choose a game from this season.")
    return games.iloc[0]


def manual_final(bundle, game_id, home_score, away_score):
    game = _game(bundle, game_id)
    kickoff = kickoff_time(game)
    if kickoff is None or kickoff > datetime.now(timezone.utc):
        raise ValueError("A manual final is allowed only after the game has kicked off.")
    if pd.notna(game.home_score) and pd.notna(game.away_score):
        raise ValueError("The published nflverse schedule already has a final. Refresh scores and review any conflict instead.")
    row = dict(game_id=game_id, season=int(game.season), home_score=_score(home_score),
               away_score=_score(away_score), source="manual")
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739305,%s)", (int(game.season),))
        current = next((r for r in score_rows(int(game.season), conn) if r["game_id"] == game_id), None)
        if current and (current["source"] == "nflverse" or current["pending_source"] == "nflverse"):
            raise ValueError("nflverse already has a final for this game. Review any conflict instead of entering a manual fallback.")
        before = _record(bundle, conn)
        _ingest(conn, row)
        result=_summary(bundle, before, _record(bundle, conn), conn)
    from src.recap import after_grading
    if after_grading(bundle):
        result["recap_warning"]="Final saved; retry graphics from Recaps."
    return result


def confirm_final(bundle, game_id, pending_id):
    game = _game(bundle, game_id)
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739305,%s)", (int(game.season),))
        before = _record(bundle, conn)
        current = conn.execute(
            "SELECT c.pending_id,p.game_id FROM ledger_score_current c "
            "JOIN ledger_score_finals p ON p.id=c.pending_id WHERE c.game_id=%s FOR UPDATE OF c",
            (game_id,)).fetchone()
        if not current or current["pending_id"] != int(pending_id) or current["game_id"] != game_id:
            raise ValueError("This score conflict changed. Reload and confirm the latest candidate.")
        conn.execute("UPDATE ledger_score_current SET final_id=pending_id,pending_id=NULL,confirmed_at=now() WHERE game_id=%s",
                     (game_id,))
        result=_summary(bundle, before, _record(bundle, conn), conn)
    from src.recap import after_grading
    if after_grading(bundle):
        result["recap_warning"]="Correction saved; retry graphics from Recaps."
    return result
