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
from src import admin_jobs, admin_lock_authority, simlab


@pytest.mark.parametrize("action",["simulate"])
def test_worker_rejects_bundle_change(monkeypatch,action):
    from src import publish_model
    monkeypatch.setattr(publish_model,"load_model",lambda:dict(bundle_id="new",season=2026,week=9))
    with pytest.raises(ValueError,match="refreshed"):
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


@pytest.mark.parametrize("action",["lock","publish","publish_all_ready"])
def test_old_lock_and_publish_actions_no_longer_exist(monkeypatch,action):
    from src import publish_model
    monkeypatch.setattr(publish_model,"load_model",lambda:dict(bundle_id="b",season=2026,week=9))
    with pytest.raises(ValueError,match="Unsupported"):
        admin_jobs.execute(dict(season=2026,week=9,game_id="g",
            payload={"admin_action":action,"bundle_id":"b","inputs":{},"review":{},"confirmed":True}))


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
