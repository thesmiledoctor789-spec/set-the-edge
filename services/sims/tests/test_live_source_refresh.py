from types import SimpleNamespace
from unittest.mock import Mock
import pandas as pd
import pytest

from src.live_source_refresh import refresh


def test_live_sources_refresh_without_rebuilding_weekly_histories(monkeypatch):
    from src import live_source_refresh as live
    history = pd.DataFrame([dict(season=2025, data=123)])
    roster = pd.DataFrame([dict(season=2026, week=10, team="KC", gsis_id="d", full_name="Josh Downs",
        position="WR", status="ACT", depth_chart_position="WR", pfr_id="DownJo")])
    prior = pd.DataFrame([dict(season=2025, week=18, team="IND", player_id="d",
                               player_name="Josh Downs", position="WR", status="ACT", unit="WR", pfr_id="DownJo")])
    depth = pd.DataFrame([dict(season=2026, week=9, club_code="KC", gsis_id="d", depth_team=3)])
    injuries = pd.DataFrame([dict(season=2026, week=10, team="KC", gsis_id="d", report_status="")])
    frames = dict(weekly_rosters=roster, depth_charts=depth, injuries=injuries)
    monkeypatch.setattr(live, "load_dataset", lambda kind, season: SimpleNamespace(to_pandas=lambda: frames[kind].copy()))
    p = SimpleNamespace(history=history, rosters=prior.copy(), depth=depth.iloc[:0].copy(),
                        injuries=injuries.iloc[:0].copy(), _depth_cache={"old": 1})
    layer = SimpleNamespace(history=history, rosters=prior.copy(), injuries=injuries.iloc[:0].copy(),
                            cache={"old": 1}, contracts=history, _groups={"weekly": history})
    effects = SimpleNamespace(layer=layer, cache={"fit": object()})
    efficiency = SimpleNamespace(data=p, availability_layer=layer, history=history)
    b = dict(season=2026, week=10, players=p, effects=effects, efficiency=efficiency)
    coefficients = effects.cache
    refresh(b)
    assert p.history is history and layer.history is history and efficiency.history is history
    assert effects.cache is coefficients and effects.layer is layer and efficiency.data is p
    assert layer.contracts is history and layer._groups["weekly"] is history
    assert p.rosters.loc[p.rosters.season.eq(2026), "team"].tolist() == ["KC"]
    assert ("2026", "KC") not in layer._rosters
    assert (2026, "KC") in layer._rosters
    assert len(p.rosters.loc[p.rosters.season.eq(2025)]) == 1
    assert not p._depth_cache and not layer.cache
    assert p.depth.team_code.tolist() == ["KC"]
    assert p.injuries.report_status.tolist() == [""]
