from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import Mock
import copy
import pandas as pd
import pytest

from src import simlab, simlab_store as db
from src.stale_overrides import describe, flagged, resolve


def bundle():
    r = pd.DataFrame([
        dict(season=2026, week=9, team="IND", player_id="downs", player_name="Josh Downs"),
        dict(season=2026, week=10, team="IND", player_id="other", player_name="Other Player"),
        dict(season=2026, week=10, team="KC", player_id="downs", player_name="Josh Downs"),
        dict(season=2026, week=9, team="ATL", player_id="bates", player_name="Jessie Bates III"),
        dict(season=2026, week=10, team="ATL", player_id="penix", player_name="Michael Penix Jr."),
        dict(season=2026, week=10, team="JAX", player_id="bates", player_name="Jessie Bates"),
    ])
    return dict(season=2026, week=10, effects=SimpleNamespace(layer=SimpleNamespace(rosters=r)),
                fixtures=pd.DataFrame([dict(game_id="g", home_team="ATL", away_team="KC")]))


def override(**kwargs):
    return dict(season=2026, week=10, team="ATL", player_name="Jessie Bates",
                status="out", tier="", share_multiplier=1, **kwargs)


def test_moved_player_flag_is_derived_without_mutating_row_or_bundle():
    b = bundle()
    row = override()
    before = copy.deepcopy(row)
    result = describe(b, row)
    assert result["message"] == "Stale override: Jessie Bates moved ATL -> JAX"
    assert row == before
    assert describe(b, {**row, "team": "JAX"})["stale"] is False
    assert describe(b, {**row, "player_name": "Unknown"})["new_team"] is None
    assert describe(b, {**row, "team": "IND", "player_name": "Josh Downs"})["new_team"] == "KC"


def test_flags_cover_player_and_qb_and_refresh_against_each_bundle(monkeypatch):
    b = bundle()
    monkeypatch.setattr(db, "overrides", lambda kind, *a: pd.DataFrame(
        [override()] if kind == "player" else [dict(team="IND", qb_name="Josh Downs")]))
    assert len(flagged(b)) == 2
    b["effects"].layer.rosters.loc[lambda r: r.player_id.eq("bates") & r.week.eq(10), "team"] = "ATL"
    assert len(flagged(b)) == 1


def test_validation_names_player_team_and_exact_input():
    b = bundle()
    roster = lambda team: pd.DataFrame([dict(player_name="QB", position="QB")])
    inputs = dict(qbs={"KC": "QB", "ATL": "QB"}, players=[override()], weather={})
    with pytest.raises(ValueError, match=r"players\[0\]: Jessie Bates.*ATL.*ATL -> JAX"):
        simlab.validate_inputs(b, "g", inputs, roster_lookup=roster)
    inputs["qbs"]["KC"] = "Wrong QB"
    with pytest.raises(ValueError, match=r"qbs\[KC\]: Wrong QB"):
        simlab.validate_inputs(b, "g", inputs, roster_lookup=roster)


class Connection:
    def __init__(self, rows, conflict=False):
        self.rows, self.conflict, self.calls = rows, conflict, []
    def execute(self, sql, params=None):
        self.calls.append((sql, params))
        return self
    def fetchall(self):
        return [{"payload": r} for r in self.rows]
    def fetchone(self):
        return {"found": 1} if self.conflict else None


def connect_mock(monkeypatch, conn):
    @contextmanager
    def connect():
        yield conn
    monkeypatch.setattr(db, "connect", connect)


@pytest.mark.parametrize("resolution", ["fix", "clear"])
def test_explicit_resolution_only_changes_requested_saved_override(monkeypatch, resolution):
    b, row = bundle(), override()
    conn = Connection([row])
    connect_mock(monkeypatch, conn)
    save = Mock()
    monkeypatch.setattr(db, "save_override", save)
    result = resolve(b, dict(kind="player", team="ATL", player_name="Jessie Bates", resolution=resolution))
    assert result["resolved"]
    assert save.call_args_list[-1].kwargs == dict(delete=True, conn=conn)
    if resolution == "fix":
        new = save.call_args_list[0].args[1]
        assert new["team"] == "JAX" and new["status"] == "out"
    else:
        assert save.call_count == 1


def test_fix_refuses_to_overwrite_destination_or_infer_starting_qb(monkeypatch):
    conn = Connection([override()], conflict=True)
    connect_mock(monkeypatch, conn)
    save = Mock()
    monkeypatch.setattr(db, "save_override", save)
    with pytest.raises(ValueError, match="Destination"):
        resolve(bundle(), dict(kind="player", team="ATL", player_name="Jessie Bates", resolution="fix"))
    save.assert_not_called()
    conn.rows = [dict(season=2026, week=10, team="IND", qb_name="Josh Downs")]
    with pytest.raises(ValueError, match="Confirm a starter"):
        resolve(bundle(), dict(kind="qb", team="IND", player_name="Josh Downs", resolution="fix"))
    save.assert_not_called()


def test_single_game_lookup_never_fetches_other_game_draws(monkeypatch):
    conn = Connection([])
    connect_mock(monkeypatch, conn)
    db.simulation("2026_10_KC_ATL")
    sql, params = conn.calls[0]
    assert "WHERE game_id=%s" in sql
    assert params == ("2026_10_KC_ATL",)
