"""Control-panel adapters must not weaken the existing pipeline safeguards."""

import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from src import config
from src import control_panel as cp, panel_actions as actions


@pytest.fixture
def store(tmp_path, monkeypatch):
    raw, processed, overrides = [tmp_path / n for n in ("raw", "processed", "overrides")]
    for path in (raw, processed, overrides):
        path.mkdir()
    monkeypatch.setattr(config, "RAW_DIR", raw)
    monkeypatch.setattr(config, "PROCESSED_DIR", processed)
    monkeypatch.setattr(config, "QB_OVERRIDES_PATH", overrides / "qbs.csv")
    monkeypatch.setattr(config, "PLAYER_OVERRIDES_PATH", overrides / "players.csv")
    monkeypatch.setattr(config, "QB_REVIEW_HOLDS_PATH", overrides / "holds.csv")
    config.QB_OVERRIDES_PATH.write_text("season,week,team,qb_name\n")
    config.PLAYER_OVERRIDES_PATH.write_text("season,week,team,player_name,status,share_multiplier,tier\n")
    config.QB_REVIEW_HOLDS_PATH.write_text("season,week,team\n")
    monkeypatch.setattr(actions, "clear_model_caches", lambda: None)
    pd.DataFrame([
        dict(season=2026, week=7, team="GB", full_name="Jordan Love", position="QB", gsis_id="1", game_type="REG"),
        dict(season=2026, week=7, team="GB", full_name="Josh Jacobs", position="RB", gsis_id="2", game_type="REG"),
        dict(season=2026, week=7, team="CAR", full_name="Former Packer", position="RB", gsis_id="3", game_type="REG"),
        dict(season=2026, week=6, team="GB", full_name="Former Packer", position="RB", gsis_id="3", game_type="REG"),
        dict(season=2026, week=9, team="GB", full_name="Future Player", position="QB", gsis_id="4", game_type="REG"),
    ]).to_parquet(raw / "weekly_rosters_2026.parquet")
    return tmp_path


def test_roster_is_asof_and_respects_transfer(store):
    assert set(actions.roster(2026, 8, "GB").full_name) == {"Jordan Love", "Josh Jacobs"}
    assert actions.roster(2026, 8, "GB", True).full_name.tolist() == ["Jordan Love"]


def test_qb_crud_validates_real_position(store):
    actions.save_override("qb", 2026, 8, "GB", "Jordan Love")
    assert actions.read_overrides("qb").qb_name.tolist() == ["Jordan Love"]
    actions.save_override("qb", 2026, 8, "GB", "Jordan Love")
    assert len(actions.read_overrides("qb")) == 1
    with pytest.raises(ValueError, match="real player"):
        actions.save_override("qb", 2026, 8, "GB", "Josh Jacobs")
    actions.save_override("qb", 2026, 8, "GB", "Jordan Love", delete=True)
    assert actions.read_overrides("qb").empty


def test_player_edit_preserves_zero_and_removes(store):
    actions.save_override("player", 2026, 8, "GB", "Josh Jacobs", status="out", tier="elite", share_multiplier=0)
    row = actions.read_overrides("player").iloc[0]
    assert row.status == "out" and row.tier == "elite" and row.share_multiplier == 0
    actions.save_override("player", 2026, 8, "GB", "Josh Jacobs", status="in", tier="starter", share_multiplier=.6)
    frame = actions.read_overrides("player")
    assert len(frame) == 1 and frame.iloc[0].share_multiplier == .6
    actions.save_override("player", 2026, 8, "GB", "Josh Jacobs", delete=True)
    assert actions.read_overrides("player").empty


@pytest.mark.parametrize("kwargs", [
    {"team": "NOTTEAM"}, {"player_name": "Imaginary Person"}, {"status": "questionable"},
    {"tier": "superstar"}, {"share_multiplier": -1}, {"share_multiplier": np.nan},
    {"week": 0}, {"week": 8.5}, {"season": 2040},
])
def test_invalid_override_never_changes_csv(store, kwargs):
    before = config.PLAYER_OVERRIDES_PATH.read_bytes()
    values = dict(kind="player", season=2026, week=8, team="GB", player_name="Josh Jacobs")
    values.update(kwargs)
    with pytest.raises(ValueError):
        actions.save_override(**values)
    assert config.PLAYER_OVERRIDES_PATH.read_bytes() == before


def test_stale_lock_confirmation_cannot_launch_subprocess(store, monkeypatch):
    called = []
    monkeypatch.setattr(actions.subprocess, "run", lambda *a, **k: called.append(a))
    review = dict(ready=True, game_ids=["2026_08_CAR_GB"], fingerprint=cp.fingerprint(), token="approved")
    actions.save_override("qb", 2026, 8, "GB", "Jordan Love")
    with pytest.raises(ValueError, match="changed"):
        actions.execute_lock(2026, 8, review)
    assert not called


def test_lock_executes_existing_cli_for_exact_reviewed_games(store, monkeypatch):
    calls = []
    def capture(command, **kwargs):
        calls.append(command)
        return SimpleNamespace(returncode=0, stdout="Locked", stderr="")
    monkeypatch.setattr(actions.subprocess, "run", capture)
    review = dict(ready=True, game_ids=["2026_08_CAR_GB"], fingerprint=cp.fingerprint(), token="approved")
    assert actions.execute_lock(2026, 8, review) == "Locked"
    assert calls[0][1:3] == ["-m", "src.lock_picks"]
    assert calls[0][calls[0].index("--games")+1] == "2026_08_CAR_GB"
    assert calls[0][calls[0].index("--confirm-qbs")+1] == "approved"


def test_review_incomplete_sources_never_prepares_projection(store, monkeypatch):
    from src import pick_context, picks
    game = dict(game_id="2026_08_CAR_GB", season=2026, week=8, home_team="GB", away_team="CAR")
    games = pd.DataFrame([game])
    monkeypatch.setattr(pick_context, "load_week", lambda *a: (games, games))
    monkeypatch.setattr(pick_context, "prior_week_errors", lambda *a: ["Prior-week PBP missing"])
    monkeypatch.setattr(pick_context, "provisional_assumptions", lambda *a: pd.DataFrame())
    monkeypatch.setattr(pick_context, "prepare_projections", lambda *a: pytest.fail("Cannot prepare when incomplete"))
    monkeypatch.setattr(picks, "select_lock_games", lambda *a, **kw: games)
    result = actions.lock_review(2026, 8, games=[game["game_id"]])
    assert not result["ready"] and "Prior-week PBP missing" in result["warnings"]


def test_saved_simulation_staleness_is_visible(store, tmp_path, monkeypatch):
    monkeypatch.setattr(cp, "PANEL_DIR", tmp_path / "panel")
    folder = cp.PANEL_DIR / "2026/8/2026_08_CAR_GB"
    storage = folder / "generation"
    storage.mkdir(parents=True)
    pd.DataFrame([dict(game_id="2026_08_CAR_GB", projected_margin=3)]).to_parquet(storage / "summary.parquet")
    (folder / "metadata.json").write_text(json.dumps(dict(fingerprint=cp.fingerprint(), storage="generation")))
    assert not cp.saved_game(2026, 8, "2026_08_CAR_GB")[0]["stale"]
    actions.save_override("qb", 2026, 8, "GB", "Jordan Love")
    saved, warnings = cp.saved_game(2026, 8, "2026_08_CAR_GB")
    assert saved["stale"] and warnings


@pytest.mark.skipif(not (config.PROJECT_ROOT / "generated-artifacts/phase8_player_rows.parquet").exists(),
                    reason="Frozen local validation artifact is not checked into Git.")
def test_diagnostic_uses_frozen_starter_cohort():
    result = cp.diagnostic()
    overall = result["qb"].loc[result["qb"].season.eq("2024–2026")]
    assert set(overall.n) == {1168}
    assert set(result["units"].prediction_season) == {2026}
    assert len(result["units"]) == 6
    assert (result["units"].training_max_season < result["units"].prediction_season).all()


def test_rerun_stops_before_simulation_when_prior_week_incomplete(store, monkeypatch):
    from src import pick_context, simulate
    from src.prediction_log import kickoff_time
    monkeypatch.setattr(cp, "game_detail", lambda *a: {})
    games = pd.DataFrame([dict(game_id="2026_08_CAR_GB", season=2026, week=8,
        home_team="GB", away_team="CAR", gameday="2099-10-29", gametime="20:15",
        home_score=np.nan, away_score=np.nan)])
    monkeypatch.setattr(pick_context, "load_week", lambda *a: (games, games))
    monkeypatch.setattr(pick_context, "prior_week_errors", lambda *a: ["Prior-week PBP missing"])
    monkeypatch.setattr(simulate, "simulate_upcoming", lambda *a, **k: pytest.fail("No simulation allowed"))
    with pytest.raises(Exception, match="Prior-week PBP missing"):
        actions.run_game(2026, 8, "2026_08_CAR_GB")


def test_rerun_calls_existing_pipeline_for_one_game_and_never_writes_picks(store, monkeypatch):
    from src import (pick_context, player_data, data_loader, ratings_cache, qb_cache,
                     team_stats, availability_effects, simulate, player_usage,
                     player_efficiency, player_project)
    monkeypatch.setattr(cp, "PANEL_DIR", store / "panel")
    monkeypatch.setattr(config, "OFFICIAL_PICKS_PATH", store / "official.csv")
    config.OFFICIAL_PICKS_PATH.write_text("immutable sentinel\n")
    previous = dict(summary=pd.DataFrame([dict(projected_margin=3., projected_total=40.)]),
                    players=pd.DataFrame([dict(player_id="1", team="GB", pass_yards_median=200)]))
    monkeypatch.setattr(cp, "game_detail", lambda *a: previous)
    game_id = "2026_08_CAR_GB"
    games = pd.DataFrame([dict(game_id=game_id, season=2026, week=8, game_type="REG",
        home_team="GB", away_team="CAR", gameday="2099-10-29", gametime="20:15",
        home_score=np.nan, away_score=np.nan)])
    monkeypatch.setattr(pick_context, "load_week", lambda *a: (games, games))
    monkeypatch.setattr(pick_context, "prior_week_errors", lambda *a: [])
    monkeypatch.setattr(player_data, "require_prior_player_week", lambda *a, **k: None)
    monkeypatch.setattr(data_loader, "load_dataset", lambda *a, **k: None)
    projections = pd.DataFrame([dict(projected_home_score=24, projected_away_score=20,
        baseline_projected_home_score=23, baseline_projected_away_score=20)])
    monkeypatch.setattr(pick_context, "prepare_projections", lambda *a: (projections, pd.DataFrame()))
    monkeypatch.setattr(ratings_cache, "load_schedules", lambda *a: games)
    monkeypatch.setattr(ratings_cache, "precompute_ratings", lambda *a, **k: pd.DataFrame())
    monkeypatch.setattr(qb_cache, "precompute_qb_ratings", lambda *a, **k: pd.DataFrame())
    monkeypatch.setattr(team_stats, "build_components",
                        lambda *a, **k: (pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), pd.DataFrame()))
    monkeypatch.setattr(team_stats, "paired_residuals", lambda *a: pd.DataFrame())
    layer = SimpleNamespace(snapshot=lambda *a, **k: pd.DataFrame([dict(
        player_name="Roster Player", unit="QB", is_out=False, missing_index=0.)]))
    effects = SimpleNamespace(layer=layer, teams=pd.DataFrame(), games=pd.DataFrame(),
        apply_components=lambda *a: (pd.DataFrame(), pd.DataFrame()),
        team_features=lambda *a, **k: {"own_OL": 0},
        model=lambda *a: SimpleNamespace(predict=lambda *a: np.array([0.])))
    monkeypatch.setattr(availability_effects, "load_effects", lambda: effects)
    calls = []
    def simulation(selected, *args, **kwargs):
        calls.append(selected.game_id.tolist())
        assert kwargs["counterfactual_path"].parent.name == game_id
        summary = pd.DataFrame([dict(game_id=game_id, home_qb_name="Jordan Love",
            away_qb_name="Bryce Young", projected_margin=4., projected_total=44.)])
        draws = pd.DataFrame({f"{side}_{stat}": [1, 2] for side in ("home", "away") for stat in team_stats.STATS})
        return summary, draws
    monkeypatch.setattr(simulate, "simulate_upcoming", simulation)
    monkeypatch.setattr(player_usage, "build_history", lambda *a: object())
    monkeypatch.setattr(player_efficiency, "PlayerEfficiency", lambda *a, **k: object())
    def project(*a, **kwargs):
        assert kwargs["phase8"] is True
        return pd.DataFrame([dict(player_id="1", team=kwargs["team"], pass_yards_median=220)]), pd.DataFrame(), []
    monkeypatch.setattr(player_project, "project_team", project)
    result = actions.run_game(2026, 8, game_id)
    assert result["before"]["spread"] == 3 and result["after"]["spread"] == 4
    assert calls == [[game_id]]
    assert config.OFFICIAL_PICKS_PATH.read_text() == "immutable sentinel\n"
    saved, warnings = cp.saved_game(2026, 8, game_id)
    assert not warnings and len(saved["players"]) == 2 and not saved["stale"]


@pytest.mark.parametrize("after_kickoff", [True, False])
def test_official_clv_uses_locked_side_and_saved_snapshot(store, monkeypatch, after_kickoff):
    from src import pick_record, picks
    row = dict.fromkeys(picks.PICK_FIELDS, "")
    row.update(season="2026", week="8", game_id="2026_08_CAR_GB",
        locked_at="2026-10-01T00:00:00Z", home_team="GB", away_team="CAR",
        ats_pick_team="GB", ou_direction="Over", consensus_spread="3",
        consensus_total="44", ats_edge="1", ou_edge="1", model_version="original")
    game = dict(game_id=row["game_id"], season=2026, week=8, home_team="GB",
        away_team="CAR", gameday="2026-10-20" if after_kickoff else "2099-10-20",
        gametime="20:15", home_score=24. if after_kickoff else np.nan,
        away_score=20. if after_kickoff else np.nan, spread_line=7., total_line=48.)
    monkeypatch.setattr(cp, "read_picks", lambda: [row])
    monkeypatch.setattr(cp, "schedule", lambda *a: pd.DataFrame([game]))
    monkeypatch.setattr(cp, "load_snapshots", pd.DataFrame)
    close = dict(spread=6., total=45., spread_timestamp="saved", total_timestamp="saved")
    monkeypatch.setattr(cp, "closing_lines", lambda *a: close)
    monkeypatch.setattr(pick_record, "closing_lines", lambda *a: close)
    result = cp.official_record(2026)
    graded = result["picks"].iloc[0]
    assert graded.model_version == "original"
    if after_kickoff:
        assert graded.spread_clv == 3. and graded.total_clv == 1.
        assert graded.snapshot_close_spread == 6. and graded.final_spread == 7.
    else:
        assert pd.isna(graded.spread_clv) and pd.isna(graded.snapshot_close_spread)
