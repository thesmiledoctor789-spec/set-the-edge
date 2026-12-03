"""Phase four: real schemas and leakage boundaries, no network or real keys."""

import csv
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
import pytest

from src import config
from src.backtest import qb_change_diagnostic
from src.calibration import add_cover_probabilities, fit_residual_scales
from src.grade_log import grade_predictions, print_logged_record
from src.odds import OddsError, load_snapshots, normalize_events, pull_odds, read_pulls
from src.odds_history import closing_lines, summarize_odds
from src.prediction_log import LEGACY_LOG_FIELDS, append_predictions

NOW = datetime(2026, 10, 26, 18, tzinfo=timezone.utc)


def schedule():
    return pd.DataFrame([{
        "season": 2026, "week": 7, "game_id": "2026_07_DAL_PHI",
        "home_team": "PHI", "away_team": "DAL", "gameday": "2026-10-26",
        "gametime": "20:15", "home_score": 28.0, "away_score": 21.0,
        "spread_line": 10.0, "total_line": 60.0,
    }])


def events():
    return [{
        "id": "fixture-event", "home_team": "Philadelphia Eagles", "away_team": "Dallas Cowboys",
        "commence_time": "2026-10-27T00:15:00Z",
        "bookmakers": [{
            "key": name, "title": name,
            "markets": [
                {"key": "spreads", "last_update": "2026-10-26T17:59:00Z", "outcomes": [
                    {"name": "Philadelphia Eagles", "point": -spread, "price": -110},
                    {"name": "Dallas Cowboys", "point": spread, "price": -105},
                ]},
                {"key": "totals", "outcomes": [
                    {"name": "Over", "point": total, "price": -110},
                    {"name": "Under", "point": total, "price": -115},
                ]},
            ],
        } for name, spread, total in [("book_a", 3, 45), ("book_b", 5, 47)]],
    }]


def history():
    return normalize_events(events(), schedule(), NOW, "pull-one")[0]


def test_mapping_consensus_opening_sign_and_best_numbers():
    row = summarize_odds(history(), schedule(), as_of=NOW).iloc[0]
    assert row.consensus_spread == 4 and row.consensus_total == 46
    assert row.opening_spread == 4 and row.opening_total == 46
    assert row.best_home_number == -3 and row.best_home_book == "book_a"
    assert row.best_away_number == 5 and row.best_away_book == "book_b"
    assert row.best_over_number == 45 and row.best_under_number == 47
    assert history().game_id.eq("2026_07_DAL_PHI").all()


def test_match_requires_pair_and_kickoff_and_keeps_unmatched():
    payload = events()
    payload[0]["commence_time"] = "2026-11-01T00:15:00Z"
    frame, unmatched = normalize_events(payload, schedule(), NOW, "mismatch")
    assert frame.game_id.isna().all() and len(unmatched) == 1
    payload[0]["home_team"] = "Unrecognized Team"
    assert len(normalize_events(payload, schedule(), NOW, "unknown")[1]) == 1


def test_asof_and_strict_kickoff_exclude_future_and_inplay_quotes():
    opening = history()
    closing = opening.copy()
    closing["pull_timestamp"] = "2026-10-27T00:14:59+00:00"
    closing["home_spread"], closing["away_spread"], closing["total"] = -6, 6, 48
    at_kickoff = closing.copy()
    at_kickoff["pull_timestamp"], at_kickoff["home_spread"] = "2026-10-27T00:15:00+00:00", -999
    inplay = at_kickoff.copy()
    inplay["pull_timestamp"] = "2026-10-27T00:16:00+00:00"
    all_rows = pd.concat([opening, closing, at_kickoff, inplay], ignore_index=True)
    current = summarize_odds(all_rows, schedule(), as_of=NOW).iloc[0]
    assert current.consensus_spread == 4
    final = closing_lines(all_rows, next(schedule().itertuples(index=False)))
    assert final["spread"] == 6 and final["total"] == 48
    assert final["spread_timestamp"] == "2026-10-27T00:14:59+00:00"


def test_pulls_append_preserve_old_rows_one_request_and_skip_fresh(tmp_path, monkeypatch):
    monkeypatch.setenv("ODDS_API_KEY", "offline-fixture-only")
    path, pulls = tmp_path / "snapshots.parquet", tmp_path / "pulls.jsonl"
    calls = []
    def fetch(params):
        assert params["regions"] == "us" and params["markets"] == "spreads,totals"
        assert params["oddsFormat"] == "american"
        calls.append(1)
        return events(), {"x-requests-remaining": str(100 - len(calls) * 2)}, None
    kwargs = dict(snapshots_path=path, pulls_path=pulls, fetcher=fetch)
    first = pull_odds(schedule(), now=NOW, **kwargs)
    old = load_snapshots(path)
    assert first["games_matched"] == 1 and first["books"] == ["book_a", "book_b"]
    pull_odds(schedule(), now=NOW.replace(hour=19), force=False, **kwargs)
    assert len(calls) == 1
    pull_odds(schedule(), now=NOW.replace(hour=19), force=True, **kwargs)
    assert len(calls) == 2 and len(read_pulls(pulls)) == 2
    pd.testing.assert_frame_equal(old, load_snapshots(path).iloc[:len(old)].reset_index(drop=True))


def test_low_quota_saved_then_blocked_without_another_request(tmp_path, monkeypatch):
    monkeypatch.setenv("ODDS_API_KEY", "offline-fixture-only")
    path, pulls = tmp_path / "snapshots.parquet", tmp_path / "pulls.jsonl"
    calls = []
    def fetch(params):
        calls.append(1)
        return events(), {"x-requests-remaining": "9"}, None
    kwargs = dict(now=NOW, snapshots_path=path, pulls_path=pulls, fetcher=fetch)
    with pytest.raises(OddsError, match="Snapshot saved"):
        pull_odds(schedule(), **kwargs)
    assert len(load_snapshots(path)) == 2
    with pytest.raises(OddsError, match="no request made"):
        pull_odds(schedule(), **kwargs)
    assert len(calls) == 1


def test_stale_weekly_snapshot_triggers_exactly_one_refresh(tmp_path, monkeypatch):
    monkeypatch.setenv("ODDS_API_KEY", "offline-fixture-only")
    calls = []
    def fetch(params):
        calls.append(1)
        return events(), {"x-requests-remaining": "98"}, None
    kwargs = dict(snapshots_path=tmp_path / "s.parquet", pulls_path=tmp_path / "p.jsonl", fetcher=fetch)
    pull_odds(schedule(), now=NOW, force=False, **kwargs)
    pull_odds(schedule(), now=NOW + timedelta(hours=6, minutes=1), force=False, **kwargs)
    assert len(calls) == 2


def test_missing_header_saves_and_stops(tmp_path, monkeypatch):
    monkeypatch.setenv("ODDS_API_KEY", "offline-fixture-only")
    with pytest.raises(OddsError, match="low/unknown"):
        pull_odds(schedule(), now=NOW, snapshots_path=tmp_path / "s.parquet",
                  pulls_path=tmp_path / "p.jsonl", fetcher=lambda _: (events(), {}, None))


def test_missing_secret_fails_before_request(tmp_path, monkeypatch):
    monkeypatch.delenv("ODDS_API_KEY", raising=False)
    with pytest.raises(OddsError, match="ODDS_API_KEY is missing"):
        pull_odds(schedule(), now=NOW, snapshots_path=tmp_path / "s.parquet",
                  pulls_path=tmp_path / "p.jsonl",
                  fetcher=lambda _: pytest.fail("must not request without a key"))


def test_http_error_has_no_credential_or_response_body(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("ODDS_API_KEY", "offline-fixture-only")
    with pytest.raises(OddsError, match="401") as raised:
        pull_odds(schedule(), now=NOW, snapshots_path=tmp_path / "s.parquet",
                  pulls_path=tmp_path / "p.jsonl",
                  fetcher=lambda _: (None, {"x-requests-remaining": "99"}, 401))
    assert "offline-fixture-only" not in str(raised.value) + capsys.readouterr().out


def test_future_quote_is_explicitly_excluded(capsys):
    payload = events()
    payload[0]["bookmakers"][0]["markets"][0]["last_update"] = "2026-10-27T00:00:00Z"
    frame, _ = normalize_events(payload, schedule(), NOW, "future-quote")
    assert pd.isna(frame.iloc[0].home_spread)
    assert "future-dated" in capsys.readouterr().out


def test_calibration_uses_only_prior_seasons_and_genuine_oof_predictions():
    data = pd.DataFrame({
        "season": [2024, 2024, 2025, 2026], "training_max_season": [2023, 2023, 2024, 2025],
        "actual_margin": [1, 2, 4, 1e12], "projected_margin": [0, 0, 0, 0],
        "actual_total": [40, 45, 50, 1e12], "projected_total": [41, 43, 46, 0],
    })
    scales = fit_residual_scales(data, 2026)
    assert scales["margin_n"] == 3 and scales["calibration_max_season"] == 2025
    assert scales["margin_std"] == pytest.approx(np.std([1, 2, 4], ddof=1))
    from src.data_loader import DataUnavailableError
    data.loc[0, "training_max_season"] = 2024
    with pytest.raises(DataUnavailableError):
        fit_residual_scales(data, 2026)


def test_probabilities_have_correct_direction_and_complements():
    frame = pd.DataFrame({"projected_margin": [5.0], "projected_total": [48.0],
                          "consensus_spread": [4.0], "opening_spread": [3.0],
                          "consensus_total": [46.0], "opening_total": [45.0]})
    row = add_cover_probabilities(frame, {"margin_std": 13, "total_std": 14}).iloc[0]
    assert 0.5 < row.consensus_home_cover_probability < 1
    assert row.opening_home_cover_probability > row.consensus_home_cover_probability
    assert row.consensus_home_cover_probability + row.consensus_away_cover_probability == pytest.approx(1)
    assert row.consensus_over_probability + row.consensus_under_probability == pytest.approx(1)


def test_qb_change_uses_strict_config_threshold_and_holdout_only():
    data = pd.DataFrame({
        "game_id": ["a", "b", "excluded"], "season": [2023, 2024, 2022],
        "home_qb_delta": [0.05, 0.050001, 1], "away_qb_delta": [0, 0, 1],
        "actual_margin": [3, 5, 1e12], "projected_margin": [2, 4, 0],
        "actual_total": [40, 50, 1e12], "projected_total": [41, 49, 0],
        "spread_line": [1, 2, 0], "total_line": [42, 46, 0],
    })
    baseline = data.copy()
    baseline["projected_margin"] = 0
    result = qb_change_diagnostic(baseline, data).set_index("group")
    assert result.loc["QB change", "games"] == 1 and result.loc["no change", "games"] == 1
    assert result.loc["QB change", "margin_mae_before"] == 5
    assert result.loc["QB change", "margin_mae_after"] == 1


def projection():
    return pd.DataFrame([{
        "game_id": "2026_07_DAL_PHI", "matchup": "DAL @ PHI",
        "home_starter_qb_id": "HOME", "home_starter_qb_name": "Home QB", "home_qb_source": "fixture",
        "away_starter_qb_id": "AWAY", "away_starter_qb_name": "Away QB", "away_qb_source": "fixture",
        "projected_margin": 7.0, "projected_total": 50.0, "vegas_spread": 99, "vegas_total": 99,
        "consensus_spread": 3.0, "consensus_total": 45.0,
        "odds_pull_timestamp": NOW.isoformat(), "spread_pull_timestamp": NOW.isoformat(),
        "total_pull_timestamp": NOW.isoformat(),
    }])


def test_consensus_logged_immutable_and_own_snapshot_used_for_clv(tmp_path, capsys):
    path = tmp_path / "log.csv"
    append_predictions(projection(), schedule(), path=path, timestamp=NOW)
    before = pd.read_csv(path, keep_default_na=False).iloc[0]
    assert before.market_spread == 3 and before.market_source == "odds_consensus"
    result = grade_predictions(schedule(), path=path, odds_history=history()).iloc[0]
    assert result.final_spread_source == "odds_snapshot" and result.final_total_source == "odds_snapshot"
    assert float(result.spread_clv) == 1 and float(result.total_clv) == 1
    assert float(result.final_spread_line) == 4  # Not schedule line 10.
    assert result.odds_pull_timestamp == before.odds_pull_timestamp
    print_logged_record(pd.DataFrame([result]))
    assert "mean signed CLV 1.000 points" in capsys.readouterr().out


def test_legacy_log_migration_preserves_every_original_value_and_backup(tmp_path):
    path = tmp_path / "legacy.csv"
    original = {key: "" for key in LEGACY_LOG_FIELDS}
    original.update(run_id="legacy", run_timestamp="2026-10-26T17:00:00+00:00",
                    game_id="2026_07_DAL_PHI", season="2026", week="7",
                    market_spread="-4.50000", market_total="44.500", model_margin="-5.1300",
                    model_total="43.0700", prospective="True")
    with path.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=LEGACY_LOG_FIELDS)
        writer.writeheader()
        writer.writerow(original)
    original_bytes = path.read_bytes()
    append_predictions(projection(), schedule(), path=path, timestamp=NOW)
    with path.open(newline="") as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == 2
    assert {key: rows[0][key] for key in LEGACY_LOG_FIELDS} == original
    assert path.with_name("legacy.phase3.csv").read_bytes() == original_bytes


def test_no_snapshot_falls_back_per_market_and_marks_source(tmp_path):
    path = tmp_path / "log.csv"
    append_predictions(projection(), schedule(), path=path, timestamp=NOW)
    result = grade_predictions(schedule(), path=path, odds_history=pd.DataFrame()).iloc[0]
    assert result.final_spread_source == "nflverse" and result.final_total_source == "nflverse"
    assert float(result.final_spread_line) == 10 and float(result.final_total_line) == 60
