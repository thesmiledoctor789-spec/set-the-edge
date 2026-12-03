"""Display invalidation is selective, but no pre-write reader can refill it."""
import threading
import copy
from types import SimpleNamespace
import pandas as pd
import pytest

from src.admin_service import AdminService
from src import simlab


def test_input_save_keeps_unrelated_views_warm():
    service = AdminService(None)
    keys = [("inputs", "b", "edited"), ("game", "b", "edited"), ("game", "b", "other"),
            ("state", "b", 2026, 9), ("record", "b"), ("shadow", "b")]
    for key in keys:
        service.memo(key, lambda: {"value": "warm"})
    service.clear(inputs_game="edited")
    assert keys[0] not in service.cache
    assert all(key in service.cache for key in keys[1:])
    service.clear()
    assert service.cache == {}


def test_cold_reader_cannot_repopulate_view_after_save():
    service = AdminService(None)
    entered, release = threading.Event(), threading.Event()
    key = ("inputs", "b", "edited")

    def old_read():
        entered.set()
        assert release.wait(2)
        return {"value": "before-save"}

    reader = threading.Thread(target=lambda: service.memo(key, old_read))
    reader.start()
    assert entered.wait(2)
    service.clear(inputs_game="edited")
    assert service.memo(key, lambda: {"value": "after-save"}) == {"value": "after-save"}
    release.set()
    reader.join(2)
    assert not reader.is_alive()
    assert service.memo(key, lambda: {}) == {"value": "after-save"}


def test_reload_after_save_reuses_result_view_but_reads_committed_inputs(monkeypatch):
    b = dict(bundle_id="b", fixtures=pd.DataFrame([dict(game_id="g")]))
    service = AdminService(SimpleNamespace(get=lambda: b))
    service.memo(("game", "b", "g"), lambda: dict(result={"simmed_at": "unchanged"}, roster=[]))
    current = {"manual_total": 45}
    monkeypatch.setattr(service, "defaults", lambda *args: dict(current))
    monkeypatch.setattr(service, "saved", lambda *args: pytest.fail("Rebuilt the expensive saved-result view"))
    assert service.game("g")["inputs"] == current
    current["manual_total"] = 46.5
    service.clear(inputs_game="g")
    view = service.game("g")
    assert view["inputs"] == current
    assert view["result"] == {"simmed_at": "unchanged"}


@pytest.mark.parametrize("change", [
    None, "unknown_qb", "duplicate_qb", "wrong_team", "unknown_player",
    "bad_status", "bad_tier", "bad_share", "bad_weather", "bad_roof", "bad_line",
])
def test_cached_roster_validation_matches_legacy(monkeypatch, change):
    from types import SimpleNamespace
    b = {"fixtures": pd.DataFrame([dict(game_id="g", home_team="H", away_team="A")]),
         "season": 2026, "week": 10,
         "effects": SimpleNamespace(layer=SimpleNamespace(rosters=pd.DataFrame(
             columns=["season", "week", "team", "player_id", "player_name"])))}
    roster = pd.DataFrame([dict(player_name="Quarterback", position="QB"),
                           dict(player_name="Runner", position="RB")])
    inputs = dict(qbs={"H": "Quarterback", "A": "Quarterback"},
                  players=[dict(team="H", player_name="Runner", status="in", tier="", share_multiplier=1)],
                  weather=dict(temperature=65, wind=3, precipitation=0, roof="outdoors"),
                  manual_spread=None, manual_total=45)
    if change == "unknown_qb": inputs["qbs"]["H"] = "Missing"
    if change == "duplicate_qb": roster = pd.concat([roster, roster.iloc[:1]])
    if change == "wrong_team": inputs["players"][0]["team"] = "X"
    if change == "unknown_player": inputs["players"][0]["player_name"] = "Missing"
    if change == "bad_status": inputs["players"][0]["status"] = "invalid"
    if change == "bad_tier": inputs["players"][0]["tier"] = "invalid"
    if change == "bad_share": inputs["players"][0]["share_multiplier"] = float("nan")
    if change == "bad_weather": inputs["weather"]["wind"] = -1
    if change == "bad_roof": inputs["weather"]["roof"] = "invalid"
    if change == "bad_line": inputs["manual_spread"] = float("inf")
    original = copy.deepcopy(roster)
    monkeypatch.setattr(simlab, "roster", lambda *a: roster)
    def outcome(**kwargs):
        try:
            simlab.validate_inputs(b, "g", inputs, **kwargs)
            return None
        except ValueError as exc:
            return str(exc)
    expected = outcome()
    calls = []
    def lookup(team):
        calls.append(team)
        return roster
    assert outcome(roster_lookup=lookup) == expected
    assert len(calls) == len(set(calls))
    assert (expected is None) == (change is None)
    pd.testing.assert_frame_equal(roster, original)
