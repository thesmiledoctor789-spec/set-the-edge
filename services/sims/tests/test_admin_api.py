"""Every HTTP endpoint and command, isolated from real DB/provider/picks."""
import copy
import time
from types import SimpleNamespace

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from src.admin_api import create_app
from src.admin_auth import Sessions, COOKIE
from src.admin_service import AdminService, ACTIONS, clean
from src import simlab, workflow_store as queue


@pytest.fixture
def client(monkeypatch):
    # Deliberately fake test credentials, never the workspace's secret value.
    monkeypatch.setenv("APP_PASSWORD","unit-only-password")
    monkeypatch.delenv("ADMIN_TEST_MODE",raising=False)
    service = SimpleNamespace(models=SimpleNamespace(), calls=[])
    for name in ("state","game","record","shadow","diagnostics","market"):
        setattr(service,name,lambda *args,_name=name: {"endpoint":_name})
    service.command = lambda body: service.calls.append(body) or {"job_id":73}
    with TestClient(create_app(service,warm=False),base_url="https://testserver",
                    raise_server_exceptions=False) as client:
        client.service = service
        yield client


def login(client):
    r = client.post("/api/admin/login",json={"password":"unit-only-password"})
    assert r.status_code == 200
    return {"X-CSRF-Token":r.json()["csrf"]}


@pytest.mark.parametrize("path",["state","games/2026_09_JAX_BAL","record","shadow","diagnostics","market","assets/73/0"])
def test_all_private_endpoints_reject_anonymous(client,path):
    r = client.get("/api/admin/"+path)
    assert r.status_code == 401
    assert "no-store" in r.headers["cache-control"]


@pytest.mark.parametrize("path",["state","games/2026_09_JAX_BAL","record","shadow","diagnostics","market"])
def test_authenticated_reads(client,path):
    login(client)
    assert client.get("/api/admin/"+path).status_code == 200


def test_session_cookie_csrf_logout_and_revocation(client):
    before = time.time()
    response = client.post("/api/admin/login",json={"password":"unit-only-password"})
    assert response.status_code == 200
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie and "Secure" in cookie
    assert "Max-Age=43200" in cookie and "Path=/api/admin" in cookie and "SameSite=strict" in cookie
    assert before+43199 < response.json()["expires_at"] < time.time()+43201
    assert client.get("/api/admin/session").json()["authenticated"]
    assert client.post("/api/admin/commands",json={"action":"scores"}).status_code == 403
    headers = {"X-CSRF-Token":response.json()["csrf"]}
    assert client.post("/api/admin/commands",json={"action":"scores"},headers=headers).status_code == 200
    assert client.delete("/api/admin/session",headers=headers).status_code == 200
    assert not client.get("/api/admin/session").json()["authenticated"]
    assert client.get("/api/admin/state").status_code == 401


def test_origin_and_validation_do_not_echo_password(client):
    assert client.post("/api/admin/login",json={"password":"unit-only-password"},
                       headers={"Origin":"https://attacker.invalid"}).status_code == 403
    value = "x"*257
    r = client.post("/api/admin/login",json={"password":value})
    assert r.status_code == 422 and value not in r.text
    r = client.post("/api/admin/login",json={"password":"wrong"})
    assert r.status_code == 401
    assert client.post("/api/admin/login",content=(part for part in [b"x"*4097]),
                       headers={"Content-Type":"application/json"}).status_code == 413


def test_login_rate_limit(client):
    for _ in range(5):
        assert client.post("/api/admin/login",json={"password":"wrong"}).status_code == 401
    assert client.post("/api/admin/login",json={"password":"wrong"}).status_code == 429


def test_expired_and_forged_sessions(client,monkeypatch):
    headers = login(client)
    sid = client.cookies.get(COOKIE)
    sessions = client.app.state.sessions
    for row in sessions.sessions.values():
        row["expires_at"] = 0
    assert client.get("/api/admin/state").status_code == 401
    client.cookies.clear()
    client.cookies.set(COOKIE,"forged")
    assert client.post("/api/admin/commands",json={"action":"scores"},headers=headers).status_code == 401


def test_asset_lookup_authorized_and_server_owned(client,monkeypatch):
    from src import workflow_assets
    login(client)
    monkeypatch.setattr(queue,"get",lambda _:dict(kind="kit",status="done",result={"assets":[
        dict(name="still.png",mime="image/png",object="private",sha256="a")]}))
    monkeypatch.setattr(workflow_assets,"asset_bytes",lambda _:b"unit-image")
    r = client.get("/api/admin/assets/73/0")
    assert r.status_code == 200 and r.content == b"unit-image"
    assert client.get("/api/admin/assets/73/-1").status_code == 404
    assert client.get("/api/admin/assets/73/9").status_code == 404


@pytest.fixture
def actions(monkeypatch):
    b = dict(bundle_id="bundle",season=2026,week=9)
    game = SimpleNamespace(home_team="BAL",away_team="JAX")
    models = SimpleNamespace(get=lambda:b,roster=lambda b,t:pd.DataFrame([
        dict(player_id="p",player_name="Test Player",position="RB")]))
    service = AdminService(models)
    monkeypatch.setattr(service,"save_comparison",lambda *a:None)
    monkeypatch.setattr(service,"canonical_inputs",lambda b,g,inputs:inputs)
    calls = []
    monkeypatch.setattr(simlab,"fixture",lambda b,g:game if g=="g" else (_ for _ in ()).throw(ValueError("Unknown game")))
    monkeypatch.setattr(simlab,"validate_inputs",lambda *a:None)
    monkeypatch.setattr(simlab,"assert_ready",lambda *a:None)
    monkeypatch.setattr(simlab,"save_inputs",lambda *a,**kw:calls.append("saved"))
    monkeypatch.setattr(simlab,"lock_review",lambda *a,**kw:dict(token="t",identity="i",assumptions=[],result={}))
    monkeypatch.setattr(queue,"enqueue",lambda *a,**kw:calls.append((a,kw)) or 73)
    monkeypatch.setattr(queue,"request_final",lambda *a:73)
    monkeypatch.setattr(queue,"retry",lambda *a:73)
    monkeypatch.setattr(queue,"dismiss",lambda *a:73)
    monkeypatch.setattr(queue,"mark_posted",lambda *a:calls.append("posted"))
    from src import admin_lock_authority, shadow_store, simlab_leans
    monkeypatch.setattr(admin_lock_authority,"require",lambda *a:None)
    monkeypatch.setattr(admin_lock_authority,"require_current_final",lambda *a:None)
    monkeypatch.setattr(shadow_store,"runs",lambda _: [dict(id=73,game_id="g")])
    monkeypatch.setattr(shadow_store,"save_prop",lambda *a:{"id":1})
    monkeypatch.setattr(simlab_leans,"save_prop",lambda *a:{"id":1})
    return service,calls


@pytest.mark.parametrize("action",sorted(ACTIONS))
def test_every_command_dispatches_without_running_inference(actions,action,monkeypatch):
    service,calls = actions
    monkeypatch.setattr(simlab,"simulate",lambda *a,**kw:pytest.fail("Inference blocked the HTTP request"))
    cmd = dict(action=action,season=2026,week=9,game_id="g",job_id=73,stage="news",confirmed=True,inputs={},
               review={"token":"t","identity":"i"},prop={"run_id":73})
    if action in {"preview_publish_all", "publish_all_ready"}:
        from src import admin_batch_publish
        monkeypatch.setattr(admin_batch_publish, "preview", lambda *a: dict(preview_id="test"))
        monkeypatch.setattr(admin_batch_publish, "enqueue", lambda *a: dict(job_id=73))
    if action in {"maintenance","cutover_check","approve_cutover"}:
        cmd["maintenance"] = {}
        from src import admin_maintenance, admin_readiness
        target = admin_maintenance if action == "maintenance" else admin_readiness
        def delegated(s, c):
            assert s is service and c is cmd
            calls.append(action)
            return {"delegated": action}
        monkeypatch.setattr(target,"execute",delegated)
    if action == "save_schedule":
        from src import workflow_settings
        monkeypatch.setattr(workflow_settings, "save", lambda value, fixtures: value)
        service.models.get()["fixtures"] = []
        cmd["schedule"] = workflow_settings.defaults()
    result = service.command(cmd)
    assert isinstance(result,dict)
    if action in {"simulate","simulate_week","market","props","scores","reload_bundle","lock","publish"}:
        assert result["job_id"] == 73
        args,payload = calls[-1]
        assert args[0] == "admin" and payload["payload"]["admin_action"] == action
        assert payload["payload"]["bundle_id"] == "bundle"


def test_sim_week_rejects_display_period_without_matching_bundle(actions):
    service, calls = actions
    with pytest.raises(ValueError, match="2026 Week 10"):
        service.command(dict(action="simulate_week", season=2026, week=10))
    assert calls == []


def test_sim_week_enqueues_explicit_selected_period(actions):
    service, calls = actions
    service.command(dict(action="simulate_week", season=2026, week=9))
    args, kwargs = calls[-1]
    assert args[1:3] == (2026, 9)
    assert (kwargs["payload"]["season"], kwargs["payload"]["week"]) == (2026, 9)


@pytest.mark.parametrize("action",["props","weekly","injuries","lock","publish","posted"])
def test_confirmation_required(actions,action):
    service,_ = actions
    with pytest.raises(ValueError,match="confirmation"):
        service.command(dict(action=action,game_id="g",inputs={},review={},job_id=73,confirmed=False))


def test_web_lock_rejected_while_legacy_active(actions,monkeypatch):
    from src import admin_lock_authority
    monkeypatch.setattr(admin_lock_authority,"owner",lambda conn=None:"legacy")
    def require(surface, conn=None):
        if admin_lock_authority.owner(conn) != surface:
            raise ValueError("Legacy is the active writer")
    monkeypatch.setattr(admin_lock_authority,"require",require)
    service,_ = actions
    with pytest.raises(ValueError,match="active writer"):
        service.command(dict(action="lock",game_id="g",inputs={},review={},confirmed=True))


def test_unknown_action_and_missing_fields_rejected(actions):
    service,_ = actions
    with pytest.raises(ValueError,match="Unknown action"):
        service.command({"action":"run_shell"})
    with pytest.raises(ValueError,match="Inputs"):
        service.command({"action":"simulate","game_id":"g"})
    with pytest.raises(ValueError,match="confirmation"):
        service.command({"action":"stage","stage":"news","game_id":"g"})


def test_nested_frames_are_arrays_not_strings():
    data = clean({"rows":pd.DataFrame([dict(probability=.57,value=float("nan"))])})
    assert data == {"rows":[{"probability":.57,"value":None}]}


def test_production_ignores_test_password(monkeypatch):
    monkeypatch.setenv("ADMIN_TEST_MODE","true")
    monkeypatch.setenv("ADMIN_TEST_PASSWORD","test-only")
    monkeypatch.setenv("APP_PASSWORD","production-unit")
    monkeypatch.setenv("REPLIT_DEPLOYMENT","1")
    sessions = Sessions()
    from fastapi import HTTPException
    with pytest.raises(HTTPException):
        sessions.login("test-only","address")
    assert sessions.login("production-unit","address")[1]["authenticated"]


def test_platform_status_is_not_deployment_marker(monkeypatch):
    from src.admin_auth import test_mode
    monkeypatch.delenv("REPLIT_DEPLOYMENT",raising=False)
    monkeypatch.setenv("NODE_ENV","development")
    monkeypatch.setenv("ADMIN_TEST_MODE","true")
    monkeypatch.setenv("REPLIT_ENVIRONMENT","production")
    assert test_mode()
