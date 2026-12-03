"""Isolated official locks, confirmation, quota, fixed-side grading, and CLI."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import importlib

import numpy as np
import pandas as pd
import pytest

from src import config
from src.odds import OddsError, ODDS_COLUMNS, pull_odds
from src.pick_record import edge_table, grade_picks, record_table
from src.picks import (
    check_before_kickoff, lock_picks, projection_assumptions, qb_confirmation_token,
    read_picks, validate_official_week,
)

command = importlib.import_module("src.lock_picks")
NOW = datetime(2026, 10, 29, 16, tzinfo=timezone.utc)


@pytest.fixture
def context(tmp_path):
    games = pd.DataFrame([
        dict(season=2026, week=8, game_id="2026_08_NYJ_CLE", home_team="CLE", away_team="NYJ",
             game_type="REG", gameday="2026-10-29", gametime="20:15", home_score=np.nan, away_score=np.nan),
        dict(season=2026, week=8, game_id="2026_08_DAL_PHI", home_team="PHI", away_team="DAL",
             game_type="REG", gameday="2026-11-01", gametime="13:00", home_score=np.nan, away_score=np.nan),
    ])
    predictions = pd.DataFrame([
        dict(game_id=game, projected_margin=margin, projected_total=total,
             consensus_spread=spread, consensus_total=45.,
             spread_pull_timestamp=NOW.isoformat(), total_pull_timestamp=NOW.isoformat(),
             home_starter_qb_id="home-id", home_starter_qb_name="Home QB", home_qb_source="prior-game",
             away_starter_qb_id="away-id", away_starter_qb_name="Away QB", away_qb_source="prior-game")
        for game, margin, total, spread in [
            ("2026_08_NYJ_CLE", 5., 46., 3.), ("2026_08_DAL_PHI", -4., 40., -2.)]
    ])
    pull = dict(status="ok", pull_id="fresh", pull_timestamp=NOW.isoformat())
    return games, predictions, pull, tmp_path / "official.csv"


def test_all_games_locked_with_correct_handicap_and_immutable_first_row(context):
    games, p, pull, path = context
    assert lock_picks(p, games, pull, path=path, now=NOW) == 2
    rows = read_picks(path)
    assert rows[0]["ats_pick"] == "CLE -3" and rows[0]["ou_pick"] == "Over 45"
    assert rows[1]["ats_pick"] == "DAL -2" and rows[1]["ou_pick"] == "Under 45"
    assert len({r["lock_id"] for r in rows}) == 1
    before = path.read_bytes()
    changed = p.assign(projected_margin=100)
    assert lock_picks(changed, games, pull, path=path, now=datetime(2026, 11, 2, tzinfo=timezone.utc)) == 0
    assert path.read_bytes() == before


def test_wave_selection_by_team_id_and_eastern_kickoff_window(context):
    from src.picks import select_lock_games
    games, _, _, _ = context
    assert select_lock_games(games, [], selectors="cle", now=NOW).game_id.tolist() == [games.iloc[0].game_id]
    assert select_lock_games(games, [], selectors=games.iloc[1].game_id, now=NOW).game_id.tolist() == [games.iloc[1].game_id]
    assert select_lock_games(games, [], window="thursday", now=NOW).game_id.tolist() == [games.iloc[0].game_id]
    assert select_lock_games(games, [], selectors="DAL,CLE", window="sunday", now=NOW).game_id.tolist() == [games.iloc[1].game_id]
    with pytest.raises(ValueError, match="does not identify"):
        select_lock_games(games, [], selectors="NOT_A_TEAM", now=NOW)


def test_wave_skips_locked_and_started_without_blocking_future_games(context):
    from src.picks import select_lock_games
    games, _, _, _ = context
    locked = [{"game_id": games.iloc[0].game_id}]
    assert select_lock_games(games, locked, now=NOW).game_id.tolist() == [games.iloc[1].game_id]
    after_thursday = datetime(2026, 10, 30, 12, tzinfo=timezone.utc)
    assert select_lock_games(games, [], now=after_thursday).game_id.tolist() == [games.iloc[1].game_id]
    assert select_lock_games(games, locked, selectors="CLE", now=NOW).empty


def test_review_hold_cleared_only_by_same_week_team_override(tmp_path):
    from src.picks import load_review_holds
    path = tmp_path / "holds.csv"
    path.write_text("season,week,team\n2026,8,BAL\n2026,8,ATL\n")
    assert load_review_holds(2026, 8, path=path) == {"BAL", "ATL"}
    override = pd.DataFrame([dict(season=2026, week=8, team="BAL", qb_name="Lamar Jackson")])
    assert load_review_holds(2026, 8, override, path=path) == {"ATL"}
    assert load_review_holds(2026, 9, override, path=path) == set()


def test_wave_confirmation_preview_contains_selected_game_only(context, monkeypatch, capsys):
    games, predictions, _, path = context
    monkeypatch.setattr(config, "OFFICIAL_PICKS_PATH", path)
    monkeypatch.setattr(config, "PROCESSED_DIR", path.parent)
    monkeypatch.setattr(command, "utc_now", lambda: NOW)
    monkeypatch.setattr(importlib.import_module("src.picks"), "utc_now", lambda: NOW)
    monkeypatch.setattr(command, "load_week", lambda *a: (games, games))
    monkeypatch.setattr(command, "prior_week_errors", lambda *a: [])
    def prepare(selected, *args):
        subset = predictions.loc[predictions.game_id.isin(selected.game_id)]
        return subset, projection_assumptions(subset, selected)
    monkeypatch.setattr(command, "prepare_projections", prepare)
    monkeypatch.setattr(command, "pull_odds", lambda *a, **k: pytest.fail("Preview must not spend"))
    assert command.main(["--week", "8", "--games", "CLE", "--preview"]) == 0
    output = capsys.readouterr().out
    assert games.iloc[0].game_id in output and games.iloc[1].game_id not in output
    assert not path.exists()


def test_explicit_held_wave_refuses_before_spending(context, monkeypatch):
    games, _, _, path = context
    games.loc[0, "home_team"] = "BAL"
    monkeypatch.setattr(config, "OFFICIAL_PICKS_PATH", path)
    monkeypatch.setattr(command, "load_week", lambda *a: (games, games))
    monkeypatch.setattr(command, "utc_now", lambda: NOW)
    monkeypatch.setattr(command, "pull_odds", lambda *a, **k: pytest.fail("Held game must not spend"))
    assert command.main(["--week", "8", "--games", "BAL"]) == 1
    assert not path.exists()


def test_record_shows_pending_lock_even_before_first_official_pick(context, monkeypatch, capsys):
    from types import SimpleNamespace
    from unittest.mock import Mock
    module = importlib.import_module("src.pick_record")
    # Keep the fixture's Thursday upcoming even after the real calendar passes it.
    frozen_pandas = SimpleNamespace(**vars(pd))
    frozen_pandas.Timestamp = Mock(wraps=pd.Timestamp)
    frozen_pandas.Timestamp.now.return_value = pd.Timestamp(NOW)
    monkeypatch.setattr(module, "pd", frozen_pandas)
    games, _, _, _ = context
    monkeypatch.setattr(module, "load_dataset", lambda *a, **k: SimpleNamespace(to_pandas=lambda: games))
    monkeypatch.setattr(module, "read_picks", lambda: [])
    assert module.main(["--season", "2026"]) == 0
    output = capsys.readouterr().out
    assert "pending lock" in output and games.iloc[0].game_id in output and games.iloc[1].game_id in output


def test_concurrent_runs_cannot_duplicate_or_overwrite(context):
    games, p, pull, path = context
    with ThreadPoolExecutor(2) as executor:
        counts = list(executor.map(lambda _: lock_picks(p, games, pull, path=path, now=NOW), range(2)))
    assert sorted(counts) == [0, 2] and len(read_picks(path)) == 2


def test_later_batch_skips_locked_thursday_and_preserves_file_prefix(context):
    games, p, pull, path = context
    assert lock_picks(p.iloc[:1], games.iloc[:1], pull, path=path, now=NOW) == 1
    original = path.read_bytes()
    later = datetime(2026, 11, 1, 16, tzinfo=timezone.utc)
    fresh = {**pull, "pull_id": "sunday", "pull_timestamp": later.isoformat()}
    updated = p.copy()
    updated["spread_pull_timestamp"] = updated["total_pull_timestamp"] = later.isoformat()
    assert lock_picks(updated, games, fresh, path=path, now=later) == 1
    assert path.read_bytes().startswith(original) and len(read_picks(path)) == 2


@pytest.mark.parametrize("column,value", [
    ("consensus_total", np.nan), ("projected_margin", np.inf),
    ("spread_pull_timestamp", "2026-10-28T16:00:00+00:00"),
    ("home_starter_qb_name", None),
])
def test_atomic_validation_no_partial_batch(context, column, value):
    games, p, pull, path = context
    p.loc[1, column] = value
    with pytest.raises(ValueError):
        lock_picks(p, games, pull, path=path, now=NOW)
    assert not path.exists()


@pytest.mark.parametrize("now", [
    datetime(2026, 10, 30, 0, 15, tzinfo=timezone.utc),
    datetime(2026, 10, 30, 0, 16, tzinfo=timezone.utc),
])
def test_at_or_after_kickoff_refuses_whole_batch(context, now):
    games, p, pull, path = context
    with pytest.raises(ValueError, match="started"):
        lock_picks(p, games, pull, path=path, now=now)
    assert not path.exists()


def test_unknown_kickoff_or_completed_game_refused(context):
    games, _, _, _ = context
    games.loc[0, "gametime"] = None
    with pytest.raises(ValueError):
        check_before_kickoff(games, NOW)
    games.loc[0, ["gametime", "home_score", "away_score"]] = ["20:15", 20., 17.]
    with pytest.raises(ValueError):
        check_before_kickoff(games, NOW)


@pytest.mark.parametrize("season,week", [(2026, 7), (2025, 18), (2026, 0), (2026, 19), (2027, 1)])
def test_no_backdated_or_invalid_official_weeks(season, week):
    with pytest.raises(ValueError):
        validate_official_week(season, week)


def test_corrupt_existing_file_is_not_replaced(context):
    games, p, pull, path = context
    path.write_text("wrong,header\none,two\n")
    before = path.read_bytes()
    with pytest.raises(ValueError, match="schema"):
        lock_picks(p, games, pull, path=path, now=NOW)
    assert path.read_bytes() == before


def test_confirmation_cannot_be_reused_after_starter_changes(context):
    games, p, _, _ = context
    table = projection_assumptions(p, games)
    token = qb_confirmation_token(table)
    command.confirm_qbs(table, token)
    changed = table.copy()
    changed.loc[0, "qb_name"] = "Different QB"
    with pytest.raises(ValueError, match="stale"):
        command.confirm_qbs(changed, token)
    with pytest.raises(ValueError, match="Not confirmed"):
        command.confirm_qbs(table, input_fn=lambda _: "no")
    command.confirm_qbs(table, input_fn=lambda _: "LOCK")


def test_same_locked_side_is_graded_against_both_lines(context):
    games, p, pull, path = context
    lock_picks(p, games, pull, path=path, now=NOW)
    original = path.read_bytes()
    games.loc[0, ["home_score", "away_score"]] = [23., 19.]
    games["spread_line"], games["total_line"] = 6., 40.
    graded = grade_picks(read_picks(path), games, pd.DataFrame(columns=ODDS_COLUMNS))
    row = graded.iloc[0]
    assert (row.ats_result, row.final_ats_result) == ("W", "L")
    assert (row.ou_result, row.final_ou_result) == ("L", "W")
    assert row.final_spread_source == "nflverse_close"
    report = record_table(graded)
    assert report.loc[report.market.eq("ATS") & report.period.eq("week 8"), "w_l_p"].iloc[0] == "1-0-0"
    assert report.pending.eq(1).all()
    edges = edge_table(graded)
    assert edges.loc[edges.market.eq("ATS") & edges.edge.eq("2-3"), "picks"].iloc[0] == 2
    assert path.read_bytes() == original


def test_pushes_and_exact_zero_edge_no_picks(context):
    games, p, pull, path = context
    p.loc[0, ["projected_margin", "projected_total"]] = [3., 45.]
    lock_picks(p, games, pull, path=path, now=NOW)
    games.loc[:, ["home_score", "away_score"]] = [23., 21.]
    games["spread_line"], games["total_line"] = 2., 44.
    graded = grade_picks(read_picks(path), games, pd.DataFrame(columns=ODDS_COLUMNS))
    assert graded.iloc[0].ats_result == graded.iloc[0].ou_result == "N"
    # Second game: away -2 loses, under 45 wins; final total 44 is a push.
    assert graded.iloc[1].ats_result == "L" and graded.iloc[1].ou_result == "W"
    assert graded.iloc[1].final_ou_result == "P"


def test_rescheduled_before_lock_is_excluded_from_record(context):
    games, p, pull, path = context
    lock_picks(p, games, pull, path=path, now=NOW)
    games.loc[0, ["gameday", "gametime", "home_score", "away_score"]] = ["2026-10-28", "20:15", 20., 17.]
    graded = grade_picks(read_picks(path), games, pd.DataFrame(columns=ODDS_COLUMNS))
    assert graded.iloc[0].status == "invalid_lock_timing" and graded.iloc[0].ats_result == ""


def test_low_free_tier_balance_protects_cost_plus_reserve(context, tmp_path, monkeypatch):
    import json
    games, _, _, _ = context
    ledger = tmp_path / "pulls.jsonl"
    ledger.write_text(json.dumps(dict(pull_timestamp=NOW.isoformat(), status="ok", remaining=11)) + "\n")
    def forbidden(_):
        pytest.fail("Must not spend below the ten-credit reserve after the two-credit call")
    monkeypatch.setenv("ODDS_API_KEY", "offline-fixture")
    with pytest.raises(OddsError, match="quota low/unknown"):
        pull_odds(games, now=NOW, pulls_path=ledger, snapshots_path=tmp_path / "odds.parquet", fetcher=forbidden)


@pytest.mark.parametrize("wave", [False, True])
def test_cli_confirmation_before_one_fresh_pull_and_no_relock_spend(context, monkeypatch, wave):
    games, p, pull, path = context
    monkeypatch.setattr(config, "OFFICIAL_PICKS_PATH", path)
    monkeypatch.setattr(config, "PROCESSED_DIR", path.parent)
    monkeypatch.setattr(config, "PROJECT_ROOT", path.parent)
    override = path.parent / "overrides.csv"
    override.write_text("season,week,team,qb_name\n")
    monkeypatch.setattr(config, "QB_OVERRIDES_PATH", override)
    monkeypatch.setattr(command, "load_week", lambda *args: (games, games))
    monkeypatch.setattr(command, "prior_week_errors", lambda *args: [])
    selected = games.iloc[:1] if wave else games
    assumptions = projection_assumptions(p.loc[p.game_id.isin(selected.game_id)], selected)
    prepared = p.drop(columns=["consensus_spread", "consensus_total", "spread_pull_timestamp", "total_pull_timestamp"])
    monkeypatch.setattr(command, "prepare_projections",
                        lambda targets, *args: (prepared.loc[prepared.game_id.isin(targets.game_id)], assumptions))
    monkeypatch.setattr(command, "utc_now", lambda: NOW)
    monkeypatch.setattr(importlib.import_module("src.picks"), "utc_now", lambda: NOW)
    calls = []
    def fetch(schedules, **kwargs):
        assert kwargs["force"] is True
        calls.append(1)
        return pull
    monkeypatch.setattr(command, "pull_odds", fetch)
    history = []
    for i, game in games.iterrows():
        row = dict.fromkeys(ODDS_COLUMNS)
        row.update(game_id=game.game_id, pull_id="fresh", pull_timestamp=NOW.isoformat(),
                   book="fixture", home_spread=-p.iloc[i].consensus_spread, total=45.)
        history.append(row)
    monkeypatch.setattr(command, "load_snapshots", lambda: pd.DataFrame(history))
    selection = ["--window", "thursday"] if wave else []
    assert command.main(["--season", "2026", "--week", "8", *selection, "--confirm-qbs", "stale"]) == 1
    assert not calls and not path.exists()
    token = qb_confirmation_token(assumptions)
    assert command.main(["--season", "2026", "--week", "8", *selection, "--confirm-qbs", token]) == 0
    assert len(calls) == 1 and len(read_picks(path)) == len(selected)
    assert command.main(["--season", "2026", "--week", "8", *selection]) == 0
    assert len(calls) == 1


def test_overrides_edited_during_confirmation_require_rerun_before_spending(context, monkeypatch):
    monkeypatch.setattr(command, "utc_now", lambda: NOW)
    games, p, _, path = context
    monkeypatch.setattr(config, "OFFICIAL_PICKS_PATH", path)
    monkeypatch.setattr(config, "PROCESSED_DIR", path.parent)
    override = path.parent / "overrides.csv"
    override.write_text("season,week,team,qb_name\n")
    monkeypatch.setattr(config, "QB_OVERRIDES_PATH", override)
    monkeypatch.setattr(command, "load_week", lambda *a: (games, games))
    monkeypatch.setattr(command, "prior_week_errors", lambda *a: [])
    monkeypatch.setattr(command, "prepare_projections", lambda *a: (p, projection_assumptions(p, games)))
    monkeypatch.setattr(importlib.import_module("src.picks"), "utc_now", lambda: NOW)
    def edit(*args):
        override.write_text("season,week,team,qb_name\n2026,8,CLE,Changed QB\n")
    monkeypatch.setattr(command, "confirm_qbs", edit)
    monkeypatch.setattr(command, "pull_odds", lambda *a, **k: pytest.fail("Edited assumptions must not spend"))
    assert command.main(["--season", "2026", "--week", "8"]) == 1
    assert not path.exists()


def test_cli_prior_week_incomplete_never_fetches_or_writes(context, monkeypatch):
    monkeypatch.setattr(command, "utc_now", lambda: NOW)
    games, _, _, path = context
    monkeypatch.setattr(config, "OFFICIAL_PICKS_PATH", path)
    monkeypatch.setattr(command, "load_week", lambda *args: (games, games))
    monkeypatch.setattr(command, "prior_week_errors", lambda *args: ["Prior week not final"])
    monkeypatch.setattr(importlib.import_module("src.picks"), "utc_now", lambda: NOW)
    monkeypatch.setattr(command, "pull_odds", lambda *a, **k: pytest.fail("Unready input must not spend"))
    assert command.main(["--season", "2026", "--week", "8"]) == 1
    assert not path.exists()
