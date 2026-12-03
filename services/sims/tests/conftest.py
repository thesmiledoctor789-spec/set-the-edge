"""Tests default to their isolated CSV fixtures, never the real ledger database."""
import pytest


@pytest.fixture(autouse=True)
def isolated_storage_environment(monkeypatch):
    monkeypatch.setenv("SIMLAB_DATABASE", "false")
    monkeypatch.setenv("SIMLAB_ENABLED", "false")
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "false")
    # Unit tests must not render/upload production recap assets.
    monkeypatch.setattr("src.recap.after_grading",lambda bundle:None)
