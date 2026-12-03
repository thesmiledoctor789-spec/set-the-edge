"""React routing and permanent redirects must not expose a second admin."""
from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest
from src import admin_server


@pytest.fixture
def routed(monkeypatch):
    monkeypatch.delenv("REPLIT_DEPLOYMENT",raising=False)
    monkeypatch.delenv("NODE_ENV",raising=False)
    monkeypatch.setattr(admin_server,"create_app",lambda:FastAPI())
    calls = []
    class Forwarder:
        def __init__(self,**kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self,*args): pass
        async def get(self,url,**kwargs):
            calls.append((url,kwargs))
            return httpx.Response(200,text="<title>Sunday Ledger</title><div id='root'></div>",
                                  request=httpx.Request("GET",url))
        async def request(self,method,url,**kwargs):
            calls.append((url,kwargs))
            return httpx.Response(200,text="legacy-fallback")
    monkeypatch.setattr(admin_server.httpx,"AsyncClient",Forwarder)
    return TestClient(admin_server.make_server()),calls


@pytest.mark.parametrize("path",["/admin","/admin/","/admin/games/2026_09_BUF_MIN"])
def test_admin_is_react_without_database_authority_lookup(routed,monkeypatch,path):
    from src import admin_lock_authority
    def forbidden(*a,**k):
        raise AssertionError("Frontend routing must not read or change lock authority")
    monkeypatch.setattr(admin_lock_authority,"owner",forbidden)
    client,calls = routed
    response = client.get(path,headers={"Cookie":"private-owner-cookie","X-CSRF-Token":"private-token"})
    assert response.status_code==200 and "Sunday Ledger" in response.text
    assert response.headers["cache-control"]=="no-store"
    assert calls==[("http://localhost:80/",{})]


@pytest.mark.parametrize("path", ["/admin-legacy", "/admin-legacy/", "/admin-legacy/anything"])
def test_legacy_redirects_without_contacting_an_upstream(routed, path):
    client,calls = routed
    response = client.get(path, follow_redirects=False)
    assert response.status_code == 308
    assert response.headers["location"] == "/admin/"
    assert calls == []


def test_deployment_reads_built_react_not_streamlit(routed,monkeypatch,tmp_path):
    client,calls = routed
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("REPLIT_DEPLOYMENT","1")
    path = tmp_path/"artifacts/sunday-ledger-public/dist/public/index.html"
    path.parent.mkdir(parents=True)
    path.write_text("<title>Built React admin</title>")
    assert client.get("/admin/").text=="<title>Built React admin</title>"
    assert calls==[]
    path.unlink()
    assert client.get("/admin/").status_code==503
