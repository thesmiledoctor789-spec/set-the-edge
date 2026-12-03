"""No paid calls; grading and source-cutoff rules are isolated from fitted math."""
import copy

import pandas as pd
import pytest

from src.simlab_record import grade_record, record_summary
from src.weather import stadium_profile


def game(gid="2026_09_A_B", week=9):
    return dict(game_id=gid, season=2026, week=week, home_team="B", away_team="A",
                gameday="2026-11-08", gametime="13:00", home_score=24., away_score=20.,
                spread_line=3., total_line=45.)


def observation(gid="2026_09_A_B", tier="Unlocked", saved_at="2026-11-07T18:00:00Z",
                spread=3., total=45., margin=5.):
    return dict(game_id=gid, tier=tier, saved_at=saved_at, as_of="2026-11-03T17:00:00Z",
                model_version="frozen", market=dict(spread=spread, total=total, spread_source="Tuesday",
                    total_source="Tuesday"), results=dict(summary=dict(projected_margin=margin, projected_total=47.)))


def test_last_database_save_before_kickoff_not_hindsight_or_first_save():
    old = observation()
    latest = observation(saved_at="2026-11-08T17:59:00Z", spread=6., total=43.)
    future = observation(saved_at="2026-11-08T18:01:00Z", spread=100.)
    future["results"]["simmed_at"] = "2026-11-01T00:00:00Z"
    frame = grade_record(pd.DataFrame([game()]), [], [old, latest, future], pd.DataFrame())
    assert len(frame) == 1
    assert frame.iloc[0].line_spread == 6
    assert frame.iloc[0].ats_result == frame.iloc[0].ou_result == "W"


def test_no_retro_live_saves_before_week8_and_no_cutoff_after_game():
    games = pd.DataFrame([game(week=7)])
    assert grade_record(games, [], [observation()], pd.DataFrame()).empty
    retro = observation(tier="Retro")
    result = grade_record(games, [], [retro], pd.DataFrame())
    assert result.iloc[0].tier == "Retro"
    retro["as_of"] = "2026-11-09T18:00:00Z"
    assert grade_record(games, [], [retro], pd.DataFrame()).empty


def test_locked_precedence_and_pushes_do_not_mutate_official_payload():
    g = game()
    pick = dict(game_id=g["game_id"], season=2026, week=9, home_team="B", away_team="A",
        locked_at="2026-11-07T12:00:00Z", consensus_spread=4., consensus_total=44.,
        ats_pick_team="B", ou_direction="Under", ats_edge=1., ou_edge=-2., model_version="old")
    original = copy.deepcopy(pick)
    frame = grade_record(pd.DataFrame([g]), [pick], [observation()], pd.DataFrame())
    assert len(frame) == 1 and frame.iloc[0].tier == "Locked"
    assert frame.iloc[0].ats_result == frame.iloc[0].ou_result == "P"
    assert pick == original
    assert record_summary(frame).Record.tolist() == ["0-0-1", "0-0-1"]


def test_missing_last_saved_consensus_does_not_borrow_earlier_or_manual_line():
    old = observation()
    missing = observation(saved_at="2026-11-08T17:59:00Z", spread=None)
    missing["results"]["summary"]["consensus_spread"] = -10.  # Manual comparison is NOT the consensus.
    frame = grade_record(pd.DataFrame([game()]), [], [old, missing], pd.DataFrame())
    assert frame.iloc[0].ats_result == ""
    assert frame.iloc[0].status == "missing_line"
    assert record_summary(frame).iloc[0]["Missing Line"] == 1


def test_empty_tier_shows_zero_record_and_precision_not_changed():
    assert record_summary(pd.DataFrame()).Record.tolist() == ["0-0-0", "0-0-0"]
    obs = observation(spread=4.00001, margin=4.00002)
    frame = grade_record(pd.DataFrame([game()]), [], [obs], pd.DataFrame())
    assert frame.iloc[0].ats_edge == pytest.approx(.00001)


def test_dallas_future_roof_from_nflverse_stadium_history_not_missing_schedule():
    g = dict(home_team="DAL", stadium="AT&T Stadium", roof=None)
    history = pd.DataFrame([dict(stadium="AT&T Stadium", roof="closed"),
                            dict(stadium="AT&T Stadium", roof="open")])
    profile = stadium_profile(g, history)
    assert profile["roof_type"] == "retractable" and profile["roof"] == "closed"


def test_retro_adapter_drops_target_reports_snaps_and_starters(monkeypatch):
    from types import SimpleNamespace
    from src.simlab_backfill import retro_bundle
    g = {**game(week=2), "game_type": "REG", "home_qb_name": "HINDSIGHT"}
    rosters = pd.DataFrame([
        dict(week=1, player_id="x", status="IR"),
        dict(week=2, player_id="x", status="ACT"),
        dict(week=2, player_id="new", status="IR")])
    layer = SimpleNamespace(cache={"target": 1}, _groups={"target_snap": 1},
        injuries=pd.DataFrame(dict(season=[2026, 2026], week=[1, 2])),
        _rosters={(2026, "B"): rosters})
    source = dict(season=2026, schedules=pd.DataFrame([g]), ratings="frozen", qbs="frozen",
                  effects=SimpleNamespace(layer=layer))
    def features(fixtures, *args, **kwargs):
        assert kwargs["qb_mode"] == "pre_week" and kwargs["overrides"].empty
        return pd.DataFrame([dict(game_id=g["game_id"], home_starter_qb_name="LAST GAME",
                                  away_starter_qb_name="LAST GAME")])
    monkeypatch.setattr("src.simlab_backfill.build_features", features)
    b = retro_bundle(source, 2026, 2, {})
    assert not b["effects"].layer._groups
    assert b["effects"].layer.injuries.week.max() == 1
    current = b["effects"].layer._rosters[(2026, "B")].query("week==2").set_index("player_id")
    assert current.loc["x", "status"] == "IR" and current.loc["new", "status"] == ""
    assert source["effects"].layer._groups == {"target_snap": 1}
    assert rosters.loc[2, "status"] == "IR"


@pytest.mark.parametrize("manual,expected", [(None, 3.5), (-20., None)])
def test_legacy_import_preserves_server_time_but_never_calls_manual_line_consensus(manual, expected):
    import psycopg
    from psycopg.types.json import Jsonb
    from src import simlab_store as store
    try:
        conn = store.connect()
    except (KeyError, psycopg.Error):
        pytest.skip("Development database unavailable")
    with conn:
        conn.execute("SAVEPOINT history_import_test")
        gid = "__LEGACY_HISTORY_ROLLBACK__"
        result = {"model_version": "test", "summary": {"season": 2026, "week": 9,
                  "consensus_spread": 3.5, "consensus_total": 45.}}
        conn.execute("INSERT INTO ledger_simulations(game_id,bundle_id,inputs,baseline,results,simmed_at) "
            "VALUES (%s,'test',%s,%s,%s,'2026-11-07T00:00:00Z')",
            (gid, Jsonb({"manual_spread": manual, "manual_total": None}), Jsonb(result), Jsonb(result)))
        store.archive_existing_simulations(conn)
        row = conn.execute("SELECT * FROM ledger_simulation_history WHERE game_id=%s", (gid,)).fetchone()
        assert row["market"]["spread"] == expected and row["market"]["total"] == 45.
        assert pd.Timestamp(row["saved_at"]) == pd.Timestamp("2026-11-07T00:00:00Z")
        conn.execute("ROLLBACK TO SAVEPOINT history_import_test")
