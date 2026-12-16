"""Every publishing stage pulls player props before it publishes."""
from types import SimpleNamespace
from unittest.mock import Mock

import pandas as pd
import pytest

from src import workflow_actions, simlab_prop_market


@pytest.fixture
def setup(monkeypatch):
    monkeypatch.delenv("MARKET_PLAYER_PROPS_ENABLED", raising=False)
    monkeypatch.setattr(workflow_actions.simlab, "roster",
                        lambda b, team: pd.DataFrame([dict(player_id=team+"1", player_name=team+" One")]))
    logs = []
    monkeypatch.setattr(workflow_actions.queue, "log", lambda job_id, text: logs.append(text))
    monkeypatch.setattr("time.sleep", lambda s: None)
    game = SimpleNamespace(game_id="2026_11_PIT_PHI", home_team="PHI", away_team="PIT")
    return game, logs


@pytest.mark.parametrize("kind", ["initial", "news", "final", "game_day"])
def test_every_publishing_stage_pulls_props(setup, monkeypatch, kind):
    game, _ = setup
    refresh = Mock(return_value=dict(quotes=40))
    monkeypatch.setattr(simlab_prop_market, "refresh", refresh)
    assert workflow_actions.stage_props(dict(id=1, kind=kind), {}, game) == dict(quotes=40)
    assert refresh.call_args.kwargs["stage"] == kind
    assert len(refresh.call_args.args[1]) == 2


def test_admin_resim_pulls_as_news_and_kit_does_not(setup, monkeypatch):
    game, _ = setup
    refresh = Mock(return_value=dict(quotes=1))
    monkeypatch.setattr(simlab_prop_market, "refresh", refresh)
    workflow_actions.stage_props(dict(id=1, kind="admin"), {}, game, kind="news")
    assert refresh.call_args.kwargs["stage"] == "news"
    assert workflow_actions.stage_props(dict(id=2, kind="kit"), {}, game) is None
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "false")
    assert workflow_actions.stage_props(dict(id=3, kind="final"), {}, game) is None
    assert refresh.call_count == 1


def test_waits_for_a_busy_lock_then_pulls(setup, monkeypatch):
    game, _ = setup
    refresh = Mock(side_effect=[ValueError("A market update is already running."), dict(quotes=3)])
    monkeypatch.setattr(simlab_prop_market, "refresh", refresh)
    assert workflow_actions.stage_props(dict(id=1, kind="initial"), {}, game) == dict(quotes=3)


def test_recent_pull_of_same_game_is_reused(setup, monkeypatch):
    game, logs = setup
    monkeypatch.setattr(simlab_prop_market, "refresh", Mock(side_effect=ValueError(
        "A paid market request was attempted within five minutes. Please wait.")))
    assert workflow_actions.stage_props(dict(id=1, kind="news"), {}, game) == dict(reused_recent_pull=True)


def test_other_failures_warn_and_never_block_publication(setup, monkeypatch):
    game, logs = setup
    monkeypatch.setattr(simlab_prop_market, "refresh", Mock(side_effect=ValueError("reserve")))
    result = workflow_actions.stage_props(dict(id=1, kind="final"), {}, game)
    assert "reserve" in result["warning"] and logs
