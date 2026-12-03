from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import MagicMock
import csv
import pandas as pd
import pytest
from src import admin_readiness as ready, admin_maintenance as maintenance, simlab


def service():
    bundle = dict(bundle_id="b",season=2026,week=9)
    return SimpleNamespace(models=SimpleNamespace(get=lambda:bundle,reload=lambda:None),
                           defaults=lambda *a:{"qbs":{"BUF":"Josh Allen","MIN":"Carson Wentz"}},
                           saved=lambda ids:{ready.GAME:{"results":{"simmed_at":"now"}}})


def test_failed_precheck_cannot_rehearse_or_approve(monkeypatch):
    monkeypatch.setattr(ready,"prerequisites",lambda *a:[{"name":"Worker","pass":False,"detail":"Offline"}])
    monkeypatch.setattr(ready.queue,"latest_official",lambda _:None)
    monkeypatch.setattr("src.simlab_leans.prop_quotes",lambda _:[])
    lock = MagicMock(side_effect=AssertionError("Must not lock"))
    monkeypatch.setattr(simlab,"execute_lock",lock)
    result=ready.execute(service(),dict(action="cutover_check",confirmed=True,maintenance={"qb_confirmed":True}))
    assert not result["check"]["ok"]
    assert "check_id" not in result["check"]
    lock.assert_not_called()
    with pytest.raises(ValueError,match="Safety"):
        ready.execute(service(),dict(action="approve_cutover",confirmed=True,
                                    maintenance={"confirmation":"CUTOVER"}))


@pytest.mark.parametrize("action",["cutover_check","approve_cutover"])
def test_cutover_requires_explicit_confirmation(action):
    with pytest.raises(ValueError,match="confirmation"):
        ready.execute(service(),dict(action=action))


def test_assets_require_both_built_css_and_js(tmp_path,monkeypatch):
    monkeypatch.chdir(tmp_path)
    root=tmp_path/"artifacts/sunday-ledger-public/dist/public"
    root.mkdir(parents=True)
    (root/"index.html").write_text('<script src="/assets/app-a.js"></script><link href="/assets/app-b.css">')
    assert not ready.assets_ready()
    (root/"assets").mkdir()
    (root/"assets/app-a.js").write_text("valid js")
    (root/"assets/app-b.css").write_text("valid css")
    assert ready.assets_ready()


def test_dry_run_rolls_back_and_never_calls_publication(monkeypatch):
    from src import simlab_store as db, simlab_market, picks, admin_lock_authority, public_lock_outbox
    conn=MagicMock()
    conn.execute.return_value.fetchone.side_effect=[
        {"results":{"simmed_at":"now"}},None,{"n":2},{"n":1},{"n":1}]
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(db,"connect",connect)
    review={"token":"token","identity":"identity",
            "result":{"simmed_at":"now","projection":{"game_id":"g"}}}
    monkeypatch.setattr(simlab,"lock_review",lambda *a:review)
    monkeypatch.setattr(simlab,"fixture",lambda *a:pd.Series({"game_id":"g"}))
    require=MagicMock()
    monkeypatch.setattr(admin_lock_authority,"require",require)
    monkeypatch.setattr(picks,"check_before_kickoff",lambda *a:None)
    monkeypatch.setattr(simlab_market,"lock_quotes",lambda *a:({},pd.DataFrame([{"game_id":"g"}])))
    def generate(*a,path):
        with path.open("w") as f:
            w=csv.DictWriter(f,fieldnames=picks.PICK_FIELDS);w.writeheader()
            w.writerow(dict.fromkeys(picks.PICK_FIELDS,"fixture"))
    monkeypatch.setattr(picks,"lock_picks",generate)
    append=MagicMock(return_value=1)
    monkeypatch.setattr(db,"append_picks",append)
    retain=MagicMock()
    monkeypatch.setattr(public_lock_outbox,"retain",retain)
    publish=MagicMock(side_effect=AssertionError("No publish on rehearsal"))
    monkeypatch.setattr(public_lock_outbox,"retry",publish)
    assert simlab.execute_lock({"model_version":"unchanged","bundle_id":"b"},"g",{},review,
                              surface="legacy",dry_run=True)==1
    require.assert_called_once_with("legacy",conn)
    append.assert_called_once()
    retain.assert_called_once()
    conn.rollback.assert_called_once()
    publish.assert_not_called()


def test_score_correction_requires_reason_and_audits_before_and_after(monkeypatch):
    from src import simlab_scores
    audit=MagicMock()
    manual=MagicMock(return_value={"newly_graded":[]})
    monkeypatch.setattr(maintenance,"audit",audit)
    monkeypatch.setattr(simlab_scores,"manual_final",manual)
    cmd=dict(confirmed=True,game_id="g",maintenance={"operation":"manual_score","home_score":21,"away_score":17})
    with pytest.raises(ValueError,match="reason"):
        maintenance.execute(service(),cmd)
    manual.assert_not_called()
    cmd["maintenance"]["reason"]="Official scoreboard correction"
    maintenance.execute(service(),cmd)
    assert audit.call_count==2
    manual.assert_called_once_with(service().models.get(),"g",21,17)


def test_scenario_cannot_load_across_games_or_bundles(monkeypatch):
    monkeypatch.setattr(simlab,"fixture",lambda *a:None)
    monkeypatch.setattr(maintenance.db,"scenarios",lambda _: [{"id":"s","bundle_id":"old"}])
    with pytest.raises(ValueError,match="older bundle"):
        maintenance.execute(service(),dict(confirmed=True,game_id="g",maintenance={
            "operation":"load_scenario","scenario_id":"s"}))


def test_scenario_uuid_from_postgres_matches_browser_string(monkeypatch):
    from uuid import uuid4
    identifier = uuid4()
    inputs = {"qbs": {"BUF": "Josh Allen", "MIN": "Carson Wentz"}}
    monkeypatch.setattr(simlab,"fixture",lambda *a:None)
    monkeypatch.setattr(maintenance.db,"scenarios",lambda _: [
        {"id":identifier,"bundle_id":"b","inputs":inputs}])
    save=MagicMock()
    monkeypatch.setattr(simlab,"save_inputs",save)
    monkeypatch.setattr(maintenance,"audit",lambda *a:None)
    s=service()
    s.save_comparison=MagicMock()
    result=maintenance.execute(s,dict(confirmed=True,game_id="g",maintenance={
        "operation":"load_scenario","scenario_id":str(identifier)}))
    assert result["saved"] and result["inputs"]==inputs
    save.assert_called_once_with(s.models.get(),"g",inputs)


@pytest.mark.parametrize("expired,changed,used",[(True,False,False),(False,True,False),(False,False,True)])
def test_approval_rejects_expired_changed_or_reused_check(monkeypatch,expired,changed,used):
    from datetime import datetime,timedelta,timezone
    review={"identity":"i","token":"t"}
    s=service()
    monkeypatch.setattr(ready,"machine_fingerprint",lambda b:"machine")
    saved={"fingerprint":"machine",
           "expires_at":(datetime.now(timezone.utc)+timedelta(seconds=-1 if expired else 60)).isoformat(),
           "used":used}
    if changed:
        saved["fingerprint"]="different"
    conn=MagicMock()
    conn.execute.return_value.fetchone.return_value={"payload":saved}
    @contextmanager
    def connect(): yield conn
    monkeypatch.setattr(ready.db,"connect",connect)
    monkeypatch.setattr(ready,"prerequisites",lambda *a:[{"pass":True}])
    monkeypatch.setattr(simlab,"lock_review",lambda *a:review)
    with pytest.raises(ValueError,match="expired|changed"):
        ready.execute(s,dict(action="approve_cutover",confirmed=True,
                             maintenance={"check_id":"c","confirmation":"CUTOVER"}))
    assert not any("INSERT INTO ledger_settings" in c.args[0] for c in conn.execute.call_args_list)


def test_approval_switches_only_writer_and_consumes_check(monkeypatch):
    from datetime import datetime,timedelta,timezone
    from src import database_security
    review={"identity":"i","token":"t"}
    s=service()
    monkeypatch.setattr(ready,"machine_fingerprint",lambda b:"machine")
    saved={"fingerprint":"machine",
           "expires_at":(datetime.now(timezone.utc)+timedelta(minutes=1)).isoformat(),"used":False}
    conn=MagicMock()
    conn.execute.return_value.fetchone.return_value={"payload":saved}
    @contextmanager
    def connect(): yield conn
    monkeypatch.setattr(ready.db,"connect",connect)
    monkeypatch.setattr(ready,"prerequisites",lambda *a:[{"pass":True}])
    monkeypatch.setattr(database_security,"check",lambda c:[{"Status":"PASS"}])
    monkeypatch.setattr(simlab,"lock_review",lambda *a:review)
    result=ready.execute(s,dict(action="approve_cutover",confirmed=True,
                               maintenance={"check_id":"c","confirmation":"CUTOVER"}))
    assert result=={"owner":"web"}
    sql=[c.args[0] for c in conn.execute.call_args_list]
    assert any("admin_lock_owner" in q for q in sql)
    assert any('used' in q for q in sql)
    assert not any("INSERT INTO ledger_picks" in q for q in sql)
