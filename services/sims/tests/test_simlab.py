"""Regression checks for frozen inference, storage and lock safety."""
import copy
import json
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest

from src import config, simlab as lab, simlab_store as store
from src.team_stats import INPUTS, STATS, fit_stat_heads


def test_frozen_stat_heads_are_numerically_identical_and_never_refit(monkeypatch):
    rng = np.random.default_rng(42)
    data = pd.DataFrame(rng.normal(size=(140, len(INPUTS))), columns=INPUTS)
    for stat in STATS:
        data[stat] = rng.normal(size=len(data))
    data.loc[:5, INPUTS[0]] = np.nan
    live, models = fit_stat_heads(data, data.iloc[:5], return_models=True)
    for model in models.values():
        monkeypatch.setattr(model, "fit", lambda *a, **kw: pytest.fail("Runtime tried to fit"))
    frozen = fit_stat_heads(None, data.iloc[:5], fitted=models)
    pd.testing.assert_frame_equal(live, frozen, check_exact=True)


def test_frozen_qb_rushing_priors_identical(monkeypatch):
    from src.qb_bias import rushing_efficiencies
    players = pd.DataFrame(dict(scramble_yards=[40.], scrambles=[5.], non_scramble_yards=[21.],
                                designed_runs=[4.], kneels=[1.]))
    priors = pd.read_csv(config.PROCESSED_DIR/"qb_rushing_priors.csv")
    expected = rushing_efficiencies(players, 2026)
    monkeypatch.setattr(pd, "read_csv", lambda *a, **kw: pytest.fail("Runtime read local QB priors"))
    frozen = rushing_efficiencies(players, 2026, priors=priors)
    pd.testing.assert_frame_equal(expected, frozen, check_exact=True)


def test_database_immutable_guards_and_duplicate_game_rollback():
    """Real development DB, all test inserts rolled back (never official data)."""
    import psycopg
    from psycopg.types.json import Jsonb
    try:
        conn = store.connect()
    except (KeyError, psycopg.Error):
        pytest.skip("Development database unavailable")
    with conn:
        conn.execute("SAVEPOINT all_test_rows")
        gid = "__SIMLAB_ROLLBACK_TEST__"
        payload = dict(game_id=gid, model_version="test", locked_at="2026-10-27T00:00:00Z")
        conn.execute("INSERT INTO ledger_picks (game_id,payload) VALUES (%s,%s)", (gid, Jsonb(payload)))
        for sql in ("UPDATE ledger_picks SET inputs='{}' WHERE game_id=%s",
                    "DELETE FROM ledger_picks WHERE game_id=%s"):
            with pytest.raises(psycopg.Error, match="append-only"):
                with conn.transaction():
                    conn.execute(sql, (gid,))
        with pytest.raises(psycopg.Error, match="append-only"):
            with conn.transaction():
                conn.execute("TRUNCATE ledger_picks")
        with pytest.raises(psycopg.errors.UniqueViolation):
            with conn.transaction():
                conn.execute("INSERT INTO ledger_picks (game_id,payload) VALUES (%s,%s)", (gid, Jsonb(payload)))
        conn.execute("ROLLBACK TO SAVEPOINT all_test_rows")


def test_csv_migration_counts_match_without_modifying_sources():
    paths = [config.OFFICIAL_PICKS_PATH, config.QB_OVERRIDES_PATH, config.PLAYER_OVERRIDES_PATH]
    before = {p: p.read_bytes() for p in paths if p.exists()}
    report = store.migrate_csvs()
    assert all(r["csv_rows"] == r["matched_exactly"] for r in report.values())
    assert all(p.read_bytes() == content for p, content in before.items())


def test_prior_week_and_started_game_guards():
    game = pd.Series(dict(game_id="old", gameday="2020-10-29", gametime="20:15",
                          home_score=np.nan, away_score=np.nan))
    with pytest.raises(RuntimeError, match="incomplete"):
        lab.assert_ready({"errors": ["incomplete prior-week data"]}, game)
    with pytest.raises(ValueError, match="started"):
        lab.assert_ready({"errors": []}, game)


def test_lock_review_refuses_existing_and_unreviewed_qbs(monkeypatch):
    game = pd.Series(dict(game_id="2026_08_BAL_BUF", home_team="BUF", away_team="BAL"))
    b = dict(fixtures=pd.DataFrame([game]), season=2026, week=8, errors=[],
             holds=[dict(season=2026, week=8, team="BAL")])
    monkeypatch.setattr(lab, "assert_ready", lambda *a: None)
    monkeypatch.setattr(lab, "validate_inputs", lambda *a: None)
    monkeypatch.setattr(store, "picks", lambda: [{"game_id": game.game_id}])
    with pytest.raises(ValueError, match="already locked"):
        lab.lock_review(b, game.game_id, {})
    monkeypatch.setattr(store, "picks", lambda: [])
    monkeypatch.setattr(store, "overrides", lambda *a: pd.DataFrame(columns=store.OVERRIDE_COLUMNS["qb"]))
    with pytest.raises(ValueError, match="QB review needed: BAL"):
        lab.lock_review(b, game.game_id, {})


def test_changed_inputs_refuse_lock_before_paid_call(monkeypatch):
    monkeypatch.setattr(lab, "lock_review", lambda *a: {"token": "new", "identity": "different"})
    from src import odds
    monkeypatch.setattr(odds, "pull_odds", lambda *a, **kw: pytest.fail("Paid call before confirmation"))
    with pytest.raises(ValueError, match="Inputs changed"):
        lab.execute_lock({}, "game", {}, {"token": "old", "identity": "original"})


def test_weather_coordinates_and_indoor_forecast(monkeypatch):
    from src.weather import coordinates, forecast
    assert coordinates(dict(home_team="GB")) == (44.501, -88.062)
    assert coordinates(dict(home_team="JAX", location="Neutral", stadium="Wembley Stadium")) == (51.556, -.279)
    with pytest.raises(ValueError, match="Neutral stadium"):
        coordinates(dict(home_team="JAX", location="Neutral", stadium="Unknown"))
    monkeypatch.setattr("src.weather._hourly", lambda *args: {
        "time": ["2026-10-30T00:00"], "temperature_2m": [50.], "wind_speed_10m": [8.],
        "precipitation": [.4], "precipitation_probability": [40.]})
    weather = forecast(dict(home_team="DET", roof="dome", temp=None, wind=None,
                            gameday="2026-10-29", gametime="20:15"))
    assert weather["wind"] == 0 and weather["temperature"] == 70
    assert weather["outside_wind"] == 8 and weather["precipitation_probability"] == 40


def test_comparison_spread_uses_favored_team_not_internal_sign():
    from src.admin_formatting import parse_spread, spread
    assert parse_spread("GB -3.5", "GB", "CAR") == 3.5
    assert parse_spread("CAR -3.5", "GB", "CAR") == -3.5
    assert parse_spread("PK", "GB", "CAR") == 0
    assert spread("GB", "CAR", parse_spread("CAR -3.5", "GB", "CAR")) == "CAR -3.5"
    with pytest.raises(ValueError, match="Use"):
        parse_spread("MIN -3", "GB", "CAR")
