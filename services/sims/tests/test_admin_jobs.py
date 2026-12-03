def test_manual_worker_does_not_enable_scheduled_paid_actions(monkeypatch):
    from unittest.mock import MagicMock
    from src import workflow_worker as worker
    import pytest
    calls = []
    thread = MagicMock()
    monkeypatch.setattr(worker,"_thread",None)
    monkeypatch.setattr(worker.threading,"Thread",thread)
    monkeypatch.setenv("WORKFLOW_ENABLED","true")
    monkeypatch.setattr(worker,"schedule",lambda *a:calls.append("schedule"))
    monkeypatch.setattr(worker,"tick",lambda:calls.append("tick"))
    event = MagicMock()
    event.return_value.wait.side_effect = RuntimeError("stop test loop")
    monkeypatch.setattr(worker.threading,"Event",event)
    worker.start(schedule_enabled=False)
    with pytest.raises(RuntimeError,match="stop test loop"):
        thread.call_args.kwargs["target"]()
    assert calls==["tick"]

"""Worker delegation and authority tests; no external requests or pick writes."""
from types import SimpleNamespace
import pytest
from src import admin_jobs, admin_lock_authority, admin_cutover, simlab


@pytest.mark.parametrize("action",["simulate","lock","publish"])
def test_worker_rejects_bundle_change(monkeypatch,action):
    from src import publish_model
    monkeypatch.setattr(publish_model,"load_model",lambda:dict(bundle_id="new",season=2026,week=9))
    with pytest.raises(ValueError,match="changed"):
        admin_jobs.execute(dict(season=2026,week=9,game_id="g",
            payload={"admin_action":action,"bundle_id":"old"}))


def test_simulation_delegates_existing_function(monkeypatch):
    from src import publish_model
    b = dict(bundle_id="b",season=2026,week=9)
    monkeypatch.setattr(publish_model,"load_model",lambda:b)
    seen = []
    monkeypatch.setattr(simlab,"run_and_save",lambda *args:seen.append(args) or
                        (dict(simmed_at="time",summary={"projected_margin":3.1}, inputs=args[2]),{}))
    result = admin_jobs.execute(dict(season=2026,week=9,game_id="g",payload={
        "admin_action":"simulate","bundle_id":"b","inputs":{"unchanged":"inputs"}}))
    assert seen == [(b,"g",{"unchanged":"inputs"})]
    assert result["summary"]["projected_margin"] == 3.1


def test_worker_lock_explicitly_uses_web_authority(monkeypatch):
    from src import publish_model
    b = dict(bundle_id="b",season=2026,week=9)
    monkeypatch.setattr(publish_model,"load_model",lambda:b)
    final_guard = []
    monkeypatch.setattr(admin_lock_authority,"require_current_final",
                        lambda *args: final_guard.append(args))
    seen = []
    monkeypatch.setattr(simlab,"execute_lock",lambda *a,**kw:seen.append(kw) or 1)
    result = admin_jobs.execute(dict(season=2026,week=9,game_id="g",payload={
        "admin_action":"lock","bundle_id":"b","inputs":{},"review":{},"confirmed":True}))
    assert seen == [{"surface":"web"}] and result["locked"] == 1
    assert final_guard == [(b, "g", {})]


@pytest.mark.parametrize("value",["legacy","web"])
def test_one_lock_surface_only(value):
    class Conn:
        def execute(self,*a):
            return SimpleNamespace(fetchone=lambda:{"payload":{"owner":value}})
    conn = Conn()
    assert admin_lock_authority.owner(conn) == "web"
    admin_lock_authority.require("web",conn)
    with pytest.raises(ValueError,match="Only /admin"):
        admin_lock_authority.require("legacy",conn)


def test_missing_authority_still_has_only_web_writer():
    conn = SimpleNamespace(execute=lambda *a:SimpleNamespace(fetchone=lambda:None))
    assert admin_lock_authority.owner(conn) == "web"


def test_cutover_requires_explicit_approval():
    with pytest.raises(ValueError,match="approval|approved"):
        admin_cutover.switch("web",approved=False)
