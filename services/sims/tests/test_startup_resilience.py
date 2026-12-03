"""Web listeners must not wait for inference, view prewarming or owner DB I/O."""
from types import SimpleNamespace
import threading
from fastapi.testclient import TestClient
from src.admin_api import create_app
from src.public_site_server import public_environment


def test_public_launcher_derives_only_metadata_without_connecting(monkeypatch):
    import psycopg
    monkeypatch.setenv("DATABASE_URL","postgresql://owner:private@unreachable.invalid:5433/ledger?sslmode=require")
    monkeypatch.setenv("PUBLIC_READER_PASSWORD","restricted")
    for key in ("PUBLIC_DATABASE_URL","PUBLIC_DB_HOST","PUBLIC_DB_PORT","PUBLIC_DB_NAME","PUBLIC_DB_SSL"):
        monkeypatch.delenv(key,raising=False)
    monkeypatch.setattr(psycopg,"connect",lambda *a,**k: (_ for _ in ()).throw(AssertionError("Network during bootstrap")))
    env=public_environment()
    assert env["PUBLIC_DB_HOST"] == "unreachable.invalid"
    assert env["PUBLIC_DB_NAME"] == "ledger" and env["PUBLIC_DB_PORT"] == "5433"
    assert env["PUBLIC_DB_SSL"] == "true"
    assert "DATABASE_URL" not in env and "private" not in env.values()


def test_admin_binds_before_model_load_and_does_not_prewarm(monkeypatch):
    from src import simlab_store, admin_queue_schema
    entered, release = threading.Event(), threading.Event()
    monkeypatch.setattr(simlab_store,"start_api_pool",lambda:None)
    monkeypatch.setattr(simlab_store,"close_api_pool",lambda:None)
    def slow_check():
        entered.set()
        release.wait(3)
    monkeypatch.setattr(admin_queue_schema,"startup_check",slow_check)
    stop = threading.Event()
    calls=[]
    models=SimpleNamespace(stop=stop,start=lambda:calls.append("background-loader"),
                           reload=lambda: (_ for _ in ()).throw(AssertionError("Blocking model load")))
    service=SimpleNamespace(models=models,prewarm=lambda: (_ for _ in ()).throw(AssertionError("Eager view loads")))
    try:
        with TestClient(create_app(service=service,warm=True)) as client:
            assert entered.wait(1)
            assert client.get("/api/admin/session").status_code == 200
            assert calls == ["background-loader"] and not release.is_set()
    finally:
        release.set()
    assert stop.is_set()
