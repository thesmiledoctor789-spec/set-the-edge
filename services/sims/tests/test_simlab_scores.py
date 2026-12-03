"""Score refresh is isolated, transactional and never modifies official picks."""
import copy
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from psycopg.types.json import Jsonb

from src import simlab_scores as scores, simlab_store as store


@pytest.fixture
def score_db(monkeypatch):
    conn = store.connect()
    # Session-local tables shadow public tables. No test final/pick can escape.
    ddl = Path("migrations/003_score_refresh.sql").read_text().replace(
        "CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE")
    conn.execute(ddl)
    conn.execute("CREATE TEMP TABLE ledger_picks(game_id text,payload jsonb)")
    conn.execute("""CREATE TEMP TABLE ledger_simulation_history(
        id serial,game_id text,season int,week int,tier text,model_version text,
        saved_at timestamptz,as_of timestamptz,results jsonb,market jsonb)""")
    conn.commit()

    @contextmanager
    def connection():
        try:
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise

    monkeypatch.setattr(store, "connect", connection)
    yield conn
    conn.close()


@pytest.fixture
def bundle(score_db):
    games = pd.DataFrame([
        dict(game_id="2026_08_CAR_GB", season=2026, week=8, home_team="GB", away_team="CAR",
             gameday="2026-10-29", gametime="20:15", home_score=float("nan"), away_score=float("nan")),
        dict(game_id="2026_08_BAL_BUF", season=2026, week=8, home_team="BUF", away_team="BAL",
             gameday="2026-10-29", gametime="20:15", home_score=float("nan"), away_score=float("nan")),
        dict(game_id="2026_01_ARI_DAL", season=2026, week=1, home_team="DAL", away_team="ARI",
             gameday="2026-09-06", gametime="13:00", home_score=float("nan"), away_score=float("nan")),
    ])
    pick = dict(game_id=games.iloc[0].game_id, season=2026, week=8, home_team="GB", away_team="CAR",
        locked_at="2026-10-28T12:00:00Z", consensus_spread=3.5, consensus_total=44.5,
        ats_pick_team="GB", ou_direction="Under", ats_edge=2.5, ou_edge=-1., model_version="frozen")
    score_db.execute("INSERT INTO ledger_picks VALUES(%s,%s)", (pick["game_id"], Jsonb(pick)))
    for i, game in enumerate(games.itertuples(index=False)):
        tier = "Retro" if game.week == 1 else "Unlocked"
        as_of = "2026-09-01T12:00:00Z" if tier == "Retro" else "2026-10-28T12:00:00Z"
        score_db.execute(
            "INSERT INTO ledger_simulation_history(game_id,season,week,tier,model_version,saved_at,as_of,results,market) "
            "VALUES(%s,2026,%s,%s,'frozen',%s,%s,%s,%s)", (game.game_id,game.week,tier,as_of,as_of,
            Jsonb({"summary": {"projected_margin": 6., "projected_total": 50.}}),
            Jsonb({"spread": 3.5, "total": 44.5})))
    score_db.commit()
    return dict(season=2026,schedules=games,odds=pd.DataFrame())


def finals(bundle, home=27, away=19):
    return [dict(game_id=g.game_id,season=2026,home_score=home,away_score=away,source="nflverse")
            for g in bundle["schedules"].itertuples(index=False)]


def expire(conn):
    conn.execute("UPDATE ledger_score_refresh SET last_attempt_at=now()-interval '2 minutes'")
    conn.commit()


def test_source_only_both_scores_are_final_and_zero_is_valid():
    csv = b"game_id,season,home_score,away_score\n2026_08_CAR_GB,2026,27,19\n2026_08_BAL_BUF,2026,0,0\n2026_08_ARI_DAL,2026,20,\n2025_08_CAR_GB,2025,40,10\n"
    result = scores.parse_schedule(csv, 2026)
    assert [r["game_id"] for r in result] == ["2026_08_CAR_GB", "2026_08_BAL_BUF"]
    assert all(r["result_status"] == "final" for r in result)
    assert result[1]["home_score"] == 0


@pytest.mark.parametrize("score", ["-1", "NaN", "inf", "20.5", "201"])
def test_invalid_scores_rejected(score):
    with pytest.raises(ValueError):
        scores._score(score)


@pytest.mark.parametrize("content", [
    b"game_id,season,home_score\nx,2026,20\n",
    b"game_id,season,home_score,away_score\n2025_x,2026,20,10\n",
    b"game_id,season,home_score,away_score\n2026_x,2026,20,10\n2026_x,2026,20,10\n",
    b"game_id,season,home_score,away_score\n2025_x,2025,20,10\n",
])
def test_invalid_release_rejected(content):
    with pytest.raises(ValueError):
        scores.parse_schedule(content, 2026)


def test_refresh_grades_all_tiers_original_lines_and_preserves_picks(bundle, score_db, monkeypatch):
    original = copy.deepcopy(bundle)
    picks = score_db.execute("SELECT * FROM ledger_picks").fetchall()
    monkeypatch.setattr(scores, "fetch_finals", lambda season: finals(bundle))
    summary = scores.refresh(bundle)
    assert len(summary["newly_graded"]) == 3
    assert {r["tier"] for r in summary["newly_graded"]} == {"Locked", "Unlocked", "Retro"}
    locked = next(r for r in summary["newly_graded"] if r["tier"] == "Locked")
    assert locked["ats_pick"] == "GB -3.5"
    assert locked["ats_result"] == "W" and locked["ou_result"] == "L"
    assert [r["Record"] for r in summary["season_record"]] == ["3-0-0", "2-1-0"]
    assert score_db.execute("SELECT * FROM ledger_picks").fetchall() == picks
    pd.testing.assert_frame_equal(bundle["schedules"], original["schedules"])
    displayed = scores.display_schedule(bundle)
    assert displayed.home_score.eq(27).all() and displayed.score_status.all()
    assert len(scores.score_rows(2026)) == 3


def test_rate_limit_shared_and_failed_network_does_not_write_finals(bundle, score_db, monkeypatch):
    fetch = Mock(side_effect=TimeoutError())
    monkeypatch.setattr(scores, "fetch_finals", fetch)
    with pytest.raises(RuntimeError, match="No final scores or grades were changed"):
        scores.refresh(bundle)
    assert scores.score_rows(2026) == []
    assert scores.state(2026)["last_refreshed_at"] is None
    assert scores.state(2026)["last_error"]
    with pytest.raises(RuntimeError, match="once per minute"):
        scores.refresh(bundle)
    assert fetch.call_count == 1


def test_failure_mid_ingestion_rolls_back_entire_final_batch(bundle, score_db, monkeypatch):
    monkeypatch.setattr(scores, "fetch_finals", lambda season: finals(bundle))
    original = scores._ingest
    calls = []
    def fail_second(conn, row):
        calls.append(row)
        if len(calls) == 2:
            raise RuntimeError("Simulated transaction failure")
        original(conn, row)
    monkeypatch.setattr(scores, "_ingest", fail_second)
    with pytest.raises(RuntimeError, match="No final scores or grades were changed"):
        scores.refresh(bundle)
    assert scores.score_rows() == []
    assert score_db.execute("SELECT count(*) AS n FROM ledger_score_finals").fetchone()["n"] == 0


def test_six_hour_automatic_refresh_is_same_pipeline(bundle, score_db, monkeypatch):
    fetch = Mock(return_value=finals(bundle))
    monkeypatch.setattr(scores, "fetch_finals", fetch)
    scores.refresh(bundle, automatic=True)
    assert scores.refresh(bundle, automatic=True) == {"skipped": True}
    score_db.execute("UPDATE ledger_score_refresh SET last_refreshed_at=now()-interval '7 hours',last_attempt_at=now()-interval '7 hours'")
    score_db.commit()
    scores.refresh(bundle, automatic=True)
    assert fetch.call_count == 2
    assert score_db.execute("SELECT count(*) AS n FROM ledger_score_finals").fetchone()["n"] == 3


def test_conflict_keeps_old_score_and_requires_exact_candidate_confirmation(bundle, score_db, monkeypatch):
    monkeypatch.setattr(scores, "fetch_finals", lambda season: finals(bundle))
    scores.refresh(bundle)
    expire(score_db)
    monkeypatch.setattr(scores, "fetch_finals", lambda season: finals(bundle, 10, 30))
    summary = scores.refresh(bundle)
    assert summary["conflicts"] == 3
    row = scores.score_rows()[0]
    assert row["home_score"] == 27 and row["pending_home_score"] == 10
    with pytest.raises(ValueError, match="conflict changed"):
        scores.confirm_final(bundle, row["game_id"], row["pending_id"]+100000)
    scores.confirm_final(bundle, row["game_id"], row["pending_id"])
    selected = next(r for r in scores.score_rows() if r["game_id"] == row["game_id"])
    assert selected["home_score"] == 10 and selected["pending_id"] is None
    assert score_db.execute("SELECT count(*) AS n FROM ledger_score_finals WHERE game_id=%s",
                            (row["game_id"],)).fetchone()["n"] == 2


def test_manual_source_matching_nflverse_auto_promotes_and_different_score_flags(bundle, score_db, monkeypatch):
    gid = bundle["schedules"].iloc[0].game_id
    scores.manual_final(bundle, gid, 27, 19)
    assert scores.score_rows()[0]["source"] == "manual"
    monkeypatch.setattr(scores, "fetch_finals", lambda season: finals(bundle))
    scores.refresh(bundle)
    selected = next(r for r in scores.score_rows() if r["game_id"] == gid)
    assert selected["source"] == "nflverse" and selected["pending_id"] is None
    with pytest.raises(ValueError, match="already has a final"):
        scores.manual_final(bundle, gid, 20, 10)


def test_manual_mismatch_stays_manual_until_confirmation(bundle, monkeypatch):
    gid = bundle["schedules"].iloc[0].game_id
    scores.manual_final(bundle, gid, 20, 10)
    monkeypatch.setattr(scores, "fetch_finals", lambda season: finals(bundle))
    scores.refresh(bundle)
    selected = next(r for r in scores.score_rows() if r["game_id"] == gid)
    assert selected["source"] == "manual" and selected["home_score"] == 20
    assert selected["pending_source"] == "nflverse" and selected["pending_home_score"] == 27


def test_manual_future_game_and_fractional_score_rejected(bundle):
    gid = bundle["schedules"].iloc[0].game_id
    future = copy.deepcopy(bundle)
    future["schedules"].loc[0,"gameday"] = "2099-01-01"
    with pytest.raises(ValueError, match="kicked off"):
        scores.manual_final(future, gid, 10, 20)
    with pytest.raises(ValueError, match="whole numbers"):
        scores.manual_final(bundle, gid, 10.5, 20)
    assert scores.score_rows() == []


def test_first_refresh_preserves_conflicting_frozen_final(bundle, monkeypatch):
    bundle["schedules"].loc[0, ["home_score", "away_score"]] = [20., 10.]
    monkeypatch.setattr(scores, "fetch_finals", lambda season: finals(bundle))
    scores.refresh(bundle)
    selected = next(r for r in scores.score_rows() if r["game_id"] == "2026_08_CAR_GB")
    assert selected["home_score"] == 20 and selected["pending_home_score"] == 27
    with pytest.raises(ValueError, match="published nflverse schedule already"):
        scores.manual_final(bundle, selected["game_id"], 25, 10)
