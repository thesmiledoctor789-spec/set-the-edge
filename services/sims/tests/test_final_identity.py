"""Final -> review contract. All inference, source and market I/O is isolated."""
import copy
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import MagicMock
import pandas as pd
import pytest
from src import final_identity as identity, admin_lock_authority as authority
from src import simlab, simlab_store as db, workflow_store as queue


def inputs():
    return dict(qbs={"DET": "Jared Goff", "NE": "Drake Maye"},
                players=[dict(team="NE", player_name="Rhamondre Stevenson",
                              status="out", tier="", share_multiplier=1)],
                weather=dict(temperature=70, wind=0, precipitation=0, roof="dome",
                             source="Forecast", forecast_hour="2026-11-15T14:00"),
                manual_spread=2.5, manual_total=49.5)


def test_final_then_immediate_review_succeeds(monkeypatch):
    """Exercise the actual Final writer and both review guards together."""
    from src import workflow_actions as stage
    from src import shadow_store
    gid = "2026_10_NE_DET"
    game = pd.Series(dict(game_id=gid, home_team="DET", away_team="NE"))
    b = dict(bundle_id="published-before-final", season=2026, week=10,
             fixtures=pd.DataFrame([game]), holds=[])
    draft = inputs()
    state = {}
    conn = MagicMock()
    def execute(sql, params=None):
        cursor = MagicMock()
        cursor.fetchone.return_value = None
        if sql.startswith("INSERT INTO ledger_simulations"):
            state["saved"] = dict(bundle_id=params[1], inputs=params[2].obj, results=params[4].obj)
        elif sql.startswith("UPDATE ledger_workflow_jobs SET result"):
            state["final"] = dict(result=params[0].obj)
        return cursor
    conn.execute.side_effect = execute
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(db, "connect", connect)
    monkeypatch.setattr(stage, "market", lambda *a: None)
    monkeypatch.setattr(stage, "stage_props", lambda *a: None)
    monkeypatch.setattr(queue, "update", lambda *a, **kw: None)
    monkeypatch.setattr(queue, "log", lambda *a: None)
    monkeypatch.setattr(simlab, "assert_ready", lambda *a: None)
    monkeypatch.setattr(simlab, "validate_inputs", lambda *a, **kw: None)
    monkeypatch.setattr("src.trade_adjustments.require_qb_check", lambda *a: None)
    monkeypatch.setattr("src.simlab_market.quotes", lambda *a: pd.DataFrame([
        dict(consensus_spread=2.5, consensus_total=49.5, odds_pull_timestamp=pd.Timestamp.now(tz="UTC"))]))
    monkeypatch.setattr(simlab, "default_inputs", lambda *a: copy.deepcopy(draft))
    monkeypatch.setattr(simlab, "simulate", lambda *a: dict(inputs=a[2], simmed_at="final-time",
                                                         summary={}, market={}))
    monkeypatch.setattr("src.simlab_leans.current", lambda *a: [])
    monkeypatch.setattr("src.simlab_availability.parsed_overrides", lambda *a: {})
    b["effects"] = SimpleNamespace(layer=SimpleNamespace(snapshot=lambda *a, **kw:
        pd.DataFrame(columns=["player_id", "player_name", "team", "unit", "is_out", "injury_status"])))
    monkeypatch.setattr(shadow_store, "prepare", lambda *a: None)
    monkeypatch.setattr(shadow_store, "append", lambda *a: None)
    monkeypatch.setattr(db, "append_simulation", lambda *a, **kw: None)
    monkeypatch.setattr("src.simlab_market_clv.sync", lambda *a: None)
    snapshot = stage.run_stage(dict(id=999, game_id=gid, kind="final", payload={}), b,
                               sources_refreshed=True)
    monkeypatch.setattr(queue, "latest_official", lambda _: state["final"])
    monkeypatch.setattr(db, "simulations", lambda _: {gid: state["saved"]})
    monkeypatch.setattr(db, "picks", lambda: [])
    monkeypatch.setattr(db, "overrides", lambda *a: pd.DataFrame(columns=["team"]))
    monkeypatch.setattr("src.picks.projection_assumptions", lambda *a: pd.DataFrame())
    monkeypatch.setattr("src.picks.qb_confirmation_token", lambda *a: "confirmation")
    review_inputs = copy.deepcopy(draft)
    review_inputs["weather"]["source"] = "Different display label"
    review_inputs["weather"]["forecast_hour"] = "later fetch"
    review_inputs["players"][0].update(season=2026, week=10)
    review_inputs["weather"]["temperature"] = 70.0
    authority.require_current_final(b, gid, review_inputs)
    # The retained snapshot and fingerprint are identical to the writer's data.
    assert snapshot["input_fingerprint"] == identity.fingerprint(review_inputs)
    # Run the second (legacy lock-review) guard as well, without fitting models.
    state["saved"]["results"]["projection"] = {}
    simlab.lock_review(b, gid, review_inputs, publication=True)


@pytest.mark.parametrize("change,path", [
    (lambda d: d["qbs"].update(NE="Backup"), "qbs.NE"),
    (lambda d: d["weather"].update(wind=12), "weather.wind"),
    (lambda d: d["players"][0].update(status="in"), "players.NE/Rhamondre Stevenson.status"),
    (lambda d: d.update(manual_total=50), "manual_total"),
])
def test_review_names_genuine_input_change(monkeypatch, change, path):
    before = inputs()
    after = copy.deepcopy(before)
    change(after)
    snapshot = dict(bundle_id="b", inputs=before, simmed_at="final")
    monkeypatch.setattr(queue, "latest_official", lambda _: dict(result=snapshot))
    monkeypatch.setattr(db, "simulations", lambda _: {"g": dict(bundle_id="b", results=dict(simmed_at="final"))})
    with pytest.raises(ValueError) as exc:
        authority.require_current_final(dict(bundle_id="b"), "g", after)
    text = str(exc.value)
    assert path in text
    assert identity.fingerprint(before) in text and identity.fingerprint(after) in text
    assert "Final bundle=b; latest bundle=b" in text


def test_review_names_bundle_change_even_if_inputs_identical(monkeypatch):
    draft = inputs()
    monkeypatch.setattr(queue, "latest_official", lambda _: dict(result=dict(
        bundle_id="old-generation", inputs=draft, simmed_at="final")))
    monkeypatch.setattr(db, "simulations", lambda _: {"g": dict(
        bundle_id="old-generation", results=dict(simmed_at="final"))})
    with pytest.raises(ValueError, match="Final=old-generation; latest=new-generation"):
        authority.require_current_final(dict(bundle_id="new-generation"), "g", draft)


def test_key_order_numeric_format_and_player_order_are_not_changes():
    before = inputs()
    before["players"].append(dict(team="DET", player_name="Other", status="in"))
    after = copy.deepcopy(before)
    after["players"].reverse()
    after["qbs"] = dict(reversed(list(after["qbs"].items())))
    after["weather"].update(temperature=70.0, wind=0.0)
    assert identity.fingerprint(before) == identity.fingerprint(after)
    assert identity.changes(before, after) == []


def test_sim_day_refresh_publish_precedes_finals_once(monkeypatch):
    from src import sim_day, publish_model, workflow_weekly
    bundle = dict(bundle_id="old", season=2026, week=10)
    events = []
    saved = {}
    conn = MagicMock()
    def execute(sql, args):
        row = MagicMock()
        if sql.startswith("SELECT"):
            row.fetchone.return_value = dict(payload=saved["payload"]) if saved else None
        else:
            saved["payload"] = args[1].obj
        return row
    conn.execute.side_effect = execute
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(db, "connect", connect)
    monkeypatch.setattr(publish_model, "load_model", lambda: bundle)
    def refresh(*args, **kw):
        assert kw["bundle"] is bundle
        events.extend(["refresh", "publish"])
        bundle["bundle_id"] = "prepared"
        return bundle
    monkeypatch.setattr(workflow_weekly, "refresh_injuries", refresh)
    assert sim_day.prepare(2026, 10)["bundle_id"] == "prepared"
    events.append("Final NE_DET")
    assert sim_day.prepare(2026, 10)["bundle_id"] == "prepared"
    events.append("Final KC_ATL")
    assert events == ["refresh", "publish", "Final NE_DET", "Final KC_ATL"]


@pytest.mark.parametrize("changed", [False, True])
def test_refresh_publishes_only_for_changed_sources(monkeypatch, changed):
    from src import workflow_weekly as weekly, live_source_refresh as live
    from src import workflow_assets, workflow_sources, publish_model
    before = dict(rosters="same", injuries="old")
    after = dict(rosters="same", injuries="new" if changed else "old")
    b = dict(season=2026, week=10, bundle_id="retained", published_at="original")
    monkeypatch.setattr(workflow_assets, "ensure_runtime", lambda: None)
    monkeypatch.setattr(workflow_assets, "checkpoint", lambda: None)
    monkeypatch.setattr(workflow_sources, "restore_uploads", lambda: None)
    monkeypatch.setattr(weekly, "refresh_sources", lambda *a, **kw: None)
    monkeypatch.setattr(live, "refresh", lambda b: b)
    mock = MagicMock(side_effect=[before, after])
    monkeypatch.setattr(live, "source_identity", mock)
    monkeypatch.setattr("src.trade_adjustments.apply_bundle", lambda b: b)
    monkeypatch.setattr("src.roster_corrections.apply_bundle", lambda b: b)
    monkeypatch.setattr("src.stale_overrides.flagged", lambda b: [])
    monkeypatch.setattr(publish_model, "compact_bundle", lambda b: b)
    upload = MagicMock(return_value=dict(sha256="new", published_at="now"))
    monkeypatch.setattr(publish_model, "upload_bundle", upload)
    result = weekly.refresh_injuries(2026, 10, bundle=b)
    assert upload.call_count == int(changed)
    assert result["bundle_id"] == ("new" if changed else "retained")
    if changed:
        assert result["source_changes"] == ["injuries"]
    else:
        assert result["published_at"] == "original"


def test_source_identity_ignores_dataframe_order_but_detects_value_changes():
    from src.live_source_refresh import source_identity
    frame = pd.DataFrame([dict(season=2026, week=10, team="NE", value=1),
                          dict(season=2026, week=10, team="DET", value=2)])
    players = SimpleNamespace(rosters=frame, depth=frame, injuries=frame)
    layer = SimpleNamespace(rosters=frame, injuries=frame)
    b = dict(season=2026, week=10, players=players, effects=SimpleNamespace(layer=layer),
             qb_defaults=frame)
    before = source_identity(b)
    players.rosters = frame.iloc[::-1][list(reversed(frame.columns))]
    assert source_identity(b) == before
    players.rosters = frame.copy()
    players.rosters.loc[0, "value"] = 9
    assert source_identity(b)["skill_rosters"] != before["skill_rosters"]
