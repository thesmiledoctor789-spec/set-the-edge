from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from src import admin_readiness as ready, admin_service, workflow_weekly


def service():
    b = dict(bundle_id="current", season=2026, week=9, model_version="same")
    return SimpleNamespace(models=SimpleNamespace(reload=lambda:None, get=lambda:b))


def test_missing_game_final_and_props_do_not_block_cutover(monkeypatch):
    conn = MagicMock()
    @contextmanager
    def connect(): yield conn
    monkeypatch.setattr(ready.db, "connect", connect)
    monkeypatch.setattr(ready, "prerequisites", lambda *a:[dict(name="Safety", **{"pass":True})])
    monkeypatch.setattr(ready, "game_readiness", lambda *a:["Missing BUF @ MIN Final", "No props"])
    monkeypatch.setattr(ready, "rehearsal", lambda *a:"Fixture guards and insert rolled back")
    monkeypatch.setattr(ready, "machine_fingerprint", lambda *a:"machine")
    monkeypatch.setattr("src.simlab_market._request", lambda *a:({}, {"x-requests-remaining":"100"}, None))
    result = ready.execute(service(), dict(action="cutover_check",confirmed=True,
                                          maintenance={"assets_ok":True}))["check"]
    assert result["ok"] and result["check_id"]
    assert len(result["warnings"]) == 2
    assert not any(c["name"] in ("Current Final","Player props","Quarterbacks confirmed") for c in result["checks"])


def test_failed_rehearsal_never_issues_approval_proof(monkeypatch):
    monkeypatch.setattr(ready,"prerequisites",lambda *a:[{"pass":True}])
    monkeypatch.setattr(ready,"game_readiness",lambda *a:[])
    monkeypatch.setattr(ready,"rehearsal",MagicMock(side_effect=ValueError("Insert guard failed")))
    monkeypatch.setattr("src.simlab_market._request",lambda *a:({},{"x-requests-remaining":"100"},None))
    result = ready.execute(service(),dict(action="cutover_check",confirmed=True,maintenance={}))["check"]
    assert not result["ok"] and "check_id" not in result
    assert "Insert guard" in result["checks"][-1]["detail"]


def test_quota_refusal_prevents_rehearsal(monkeypatch):
    monkeypatch.setattr(ready,"prerequisites",lambda *a:[{"pass":True}])
    monkeypatch.setattr(ready,"game_readiness",lambda *a:[])
    rehearse=MagicMock()
    monkeypatch.setattr(ready,"rehearsal",rehearse)
    monkeypatch.setattr("src.simlab_market._request",lambda *a:({},{"x-requests-remaining":"0"},None))
    result=ready.execute(service(),dict(action="cutover_check",confirmed=True,maintenance={}))["check"]
    assert not result["ok"]
    rehearse.assert_not_called()


def test_transient_depth_chart_failure_retries_fresh_data(monkeypatch):
    from src import data_loader
    load = MagicMock(side_effect=[data_loader.DataUnavailableError(
        "depth_charts 2026 download/cache failed: 504 Server Error: Gateway Time-out"), "fresh"])
    sleep = MagicMock()
    monkeypatch.setattr(data_loader,"load_dataset",load)
    monkeypatch.setattr(workflow_weekly.time,"sleep",sleep)
    assert workflow_weekly.fresh_source("depth_charts",2026) == "fresh"
    assert load.call_count == 2
    assert all(c.kwargs == {"refresh_current":True} for c in load.call_args_list)
    sleep.assert_called_once_with(2)


@pytest.mark.parametrize("text,attempts", [("504 Server Error",3), ("source has no rows",1)])
def test_source_retry_is_bounded_and_never_falls_back(monkeypatch,text,attempts):
    from src import data_loader
    load=MagicMock(side_effect=data_loader.DataUnavailableError(text))
    monkeypatch.setattr(data_loader,"load_dataset",load)
    monkeypatch.setattr(workflow_weekly.time,"sleep",lambda _:None)
    with pytest.raises(data_loader.DataUnavailableError,match=text):
        workflow_weekly.fresh_source("depth_charts",2026)
    assert load.call_count == attempts


def test_failed_brief_job_keeps_plain_reason_and_log_tail():
    job=dict(kind="final",status="failed",error="depth_charts 2026 download/cache failed: 504 Server Error",
             message="Retry available",result=None,logs=[f"line {i}" for i in range(30)])
    view=admin_service.job_view(job,brief=True)
    assert "depth-chart source timed out" in view["failure_reason"]
    assert "504" in view["error"]
    assert view["log_tail"] == job["logs"][-12:]
    assert "logs" not in view


def test_final_uses_saved_qbs_after_source_refresh_not_stale_bundle_defaults(monkeypatch):
    import pandas as pd
    from src import simlab, workflow_actions
    from src.simlab_store import OVERRIDE_COLUMNS
    gid="2026_09_BUF_MIN"
    game=dict(game_id=gid,season=2026,week=9,home_team="MIN",away_team="BUF",
              gameday="2026-12-01",gametime="13:00",home_score=None,away_score=None)
    bundle=dict(bundle_id="fresh-source",season=2026,week=9,errors=[],fixtures=pd.DataFrame([game]),
                schedules=pd.DataFrame([game]),qb_defaults=pd.DataFrame([
                    dict(game_id=gid,home_starter_qb_name="Kyler Murray",away_starter_qb_name="Josh Allen")
                ]).set_index("game_id"))
    overrides=pd.DataFrame([dict(season=2026,week=9,team=t,qb_name=q) for t,q in
                           (("BUF","Josh Allen"),("MIN","Carson Wentz"))])
    monkeypatch.setattr(simlab.store,"overrides",lambda kind,*a:overrides if kind=="qb" else
                        pd.DataFrame(columns=OVERRIDE_COLUMNS[kind]))
    monkeypatch.setattr(simlab.store,"weather",lambda _:None)
    monkeypatch.setattr("src.weather.kickoff_weather",lambda *a:
                        dict(temperature=60,wind=0,precipitation=0,roof="closed"))
    monkeypatch.setattr(workflow_weekly,"refresh_injuries",lambda *a,**kw:bundle)
    monkeypatch.setattr("src.sim_day.prepare", lambda *a: bundle)
    monkeypatch.setattr(workflow_actions,"market",lambda *a:None)
    monkeypatch.setattr("src.simlab_market.quotes",lambda *a:pd.DataFrame([
        dict(consensus_spread=1,consensus_total=44,odds_pull_timestamp=pd.Timestamp.now(tz="UTC"))]))
    monkeypatch.setattr(workflow_actions.queue,"update",lambda *a,**kw:None)
    conn=MagicMock()
    conn.execute.return_value.fetchone.return_value=None
    @contextmanager
    def connect(): yield conn
    monkeypatch.setattr(workflow_actions.db,"connect",connect)
    class Captured(Exception): pass
    def capture(b, game_id, inputs):
        assert inputs["qbs"] == {"BUF":"Josh Allen","MIN":"Carson Wentz"}
        simlab.validate_inputs(b,game_id,inputs,roster_lookup=lambda t:pd.DataFrame([
            dict(position="QB",player_name=inputs["qbs"][t])]))
        raise Captured()
    monkeypatch.setattr(simlab,"simulate",capture)
    with pytest.raises(Captured):
        workflow_actions.run_stage(dict(id=506,kind="final",game_id=gid,payload={}),bundle)


def test_fixture_real_insert_and_negative_guards_roll_back():
    import os
    import json
    import subprocess
    import sys
    if not os.getenv("DATABASE_URL"):
        pytest.skip("Requires a development database for rollback-only integration")
    child=subprocess.run([sys.executable,"-m","src.admin_lock_rehearsal"],
                         input=json.dumps(dict(bundle_id="regression-rehearsal",season=2026,
                                               week=9,model_version="unchanged")),
                         capture_output=True,text=True,timeout=60)
    assert child.returncode == 0, child.stderr
    result=json.loads(child.stdout)
    assert result["rolled_back"]
    assert len(result["negative_guards"]) == 8
    from src.simlab_store import connect
    with connect() as conn:
        for table in ("ledger_picks","ledger_public_lock_outbox","ledger_public_versions"):
            from psycopg import sql
            assert conn.execute(sql.SQL("SELECT count(*) n FROM public.{} WHERE game_id=%s").format(
                sql.Identifier(table)),(result["game_id"],)).fetchone()["n"] == 0


@pytest.mark.parametrize("case",["absent","old_bundle","changed_inputs","standalone_sim","current"])
def test_real_lock_needs_its_own_current_final(monkeypatch,case):
    from src import admin_lock_authority as authority, workflow_store
    inputs={"qbs":{"BUF":"Josh Allen","MIN":"Carson Wentz"}}
    snapshot=dict(bundle_id="b",simmed_at="final",inputs=inputs)
    if case=="old_bundle": snapshot["bundle_id"]="old"
    if case=="changed_inputs": snapshot["inputs"]={"qbs":{"MIN":"Kyler Murray"}}
    monkeypatch.setattr(workflow_store,"latest_official",lambda _:None if case=="absent" else {"result":snapshot})
    monkeypatch.setattr(authority.db,"simulations",lambda _:{
        "g":dict(bundle_id="b",results={"simmed_at":"standalone" if case=="standalone_sim" else "final"})})
    if case=="current":
        authority.require_current_final({"bundle_id":"b"},"g",inputs)
    else:
        with pytest.raises(ValueError,match="Run Final"):
            authority.require_current_final({"bundle_id":"b"},"g",inputs)


def test_rerun_final_does_not_return_completed_stage_with_old_qb_inputs(monkeypatch):
    from src import workflow_store as queue
    monkeypatch.setattr(queue,"latest_official",lambda _:dict(id=1,result=dict(
        bundle_id="b",simmed_at="old",inputs={"qbs":{"MIN":"Kyler Murray"}})))
    monkeypatch.setattr(queue.store,"simulations",lambda _:{
        "g":dict(results=dict(simmed_at="old"))})
    enqueue=MagicMock(return_value=2)
    monkeypatch.setattr(queue,"enqueue",enqueue)
    monkeypatch.setattr(queue,"get",lambda _:dict(status="queued"))
    assert queue.request_final(2026,9,"g",bundle_id="b",
                               inputs={"qbs":{"MIN":"Carson Wentz"}}) == 2
    assert ":inputs:" in enqueue.call_args.kwargs["slot"]
