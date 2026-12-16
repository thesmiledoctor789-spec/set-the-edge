import threading
from types import SimpleNamespace
import pandas as pd
from src.admin_service import AdminService


def test_stale_view_refreshes_without_blocking_and_mutations_fence_old_results():
    service = AdminService(None)
    gate, started, done = threading.Event(),threading.Event(),threading.Event()
    assert service.memo("key",lambda:{"value":"old"}) == {"value":"old"}
    def slow():
        started.set()
        gate.wait(3)
        done.set()
        return {"value":"stale"}
    assert service.memo("key",slow,ttl=0) == {"value":"old"}
    assert started.wait(1)
    service.clear()
    assert service.memo("key",lambda:{"value":"new"}) == {"value":"new"}
    gate.set()
    assert done.wait(1)
    assert service.memo("key",lambda:{"value":"unexpected"}) == {"value":"new"}


def test_history_never_substitutes_current_roster_or_inputs(monkeypatch):
    from src import workflow_store,simlab_market,simlab_market_data,simlab_leans
    b = dict(bundle_id="b",fixtures=pd.DataFrame([{"game_id":"current"}]),
             schedules=pd.DataFrame([dict(game_id="old",season=2025,week=9)]))
    service = AdminService(SimpleNamespace(get=lambda:b))
    monkeypatch.setattr(service,"saved",lambda _: {})
    monkeypatch.setattr(service,"stages",lambda *a:{})
    monkeypatch.setattr(workflow_store,"jobs_brief",lambda *a,**k:[])
    monkeypatch.setattr(simlab_market,"quote_rows",lambda *a:[])
    monkeypatch.setattr(simlab_market_data,"history",lambda *a:[])
    monkeypatch.setattr(simlab_market_data,"timeline",lambda *a:[])
    monkeypatch.setattr(simlab_leans,"prop_quotes",lambda *a:[])
    result = service.game("old")
    assert result["game"]["historical"]
    assert result["roster"] == [] and result["inputs"] == {}
    assert result["result"] is None


def test_new_final_replaces_old_manual_comparison_without_weakening_identity():
    preference = {"manual_spread":-3.5,"manual_total":46.5,"base_simmed_at":"before"}
    before = {"inputs":{},"results":{"simmed_at":"before"}}
    after = {"inputs":{"manual_spread":None,"manual_total":None},"results":{"simmed_at":"after"}}
    assert AdminService.comparison(preference,before)["manual_spread"] == -3.5
    assert AdminService.comparison(preference,after) == {"manual_spread":None,"manual_total":None}


def test_form_metadata_rehydrated_for_strict_lock_equality(monkeypatch):
    service = AdminService(None)
    current = dict(weather={"temperature":70,"wind":0,"precipitation":0,"roof":"outdoors",
                            "source":"Manual","roof_type":"outdoor"},
                   players=[dict(team="BUF",player_name="Josh Allen",tier="starter",share_multiplier=1,
                                 status="in",season=2026,week=9,updated_at="server-stamp")])
    monkeypatch.setattr(service,"defaults",lambda *a:current)
    client = dict(qbs={"BUF":"Josh Allen"},weather={"temperature":68,"wind":4,"precipitation":0,"roof":"closed"},
                  players=[dict(team="BUF",player_name="Josh Allen",tier="starter",share_multiplier=1,status="in")])
    actual = service.canonical_inputs({}, "game", client)
    assert actual["weather"] == {**current["weather"],**client["weather"]}
    assert actual["players"] == current["players"]
    assert "source" not in client["weather"] and "updated_at" not in client["players"][0]


def test_cached_view_is_served_as_prepared_json_and_stays_private_per_caller():
    """A poll gets JSON text made once per cached view; dict callers still get their own copy."""
    import json
    from types import SimpleNamespace
    from src.admin_service import AdminService
    service = AdminService(SimpleNamespace())
    calls = []
    def load():
        calls.append(1)
        return {"games": [{"id": 1}], "n": len(calls)}
    first = service.memo(("state", "b", 2026, 14), load, ttl=60, raw=True)
    assert isinstance(first, bytes) and json.loads(first) == {"games": [{"id": 1}], "n": 1}
    assert service.memo(("state", "b", 2026, 14), load, ttl=60, raw=True) is first
    copy = service.memo(("state", "b", 2026, 14), load, ttl=60)
    copy["games"].append("changed by caller")
    assert json.loads(service.memo(("state", "b", 2026, 14), load, ttl=60, raw=True)) == {"games": [{"id": 1}], "n": 1}
    assert len(calls) == 1
    # Official props or TD plays changing drops the week, game and record views only.
    service.memo(("inputs", "b", "g"), lambda: {"kept": True}, ttl=60)
    service.clear(picks=True)
    assert ("inputs", "b", "g") in service.cache and ("state", "b", 2026, 14) not in service.cache
    assert json.loads(service.memo(("state", "b", 2026, 14), load, ttl=60, raw=True))["n"] == 2
