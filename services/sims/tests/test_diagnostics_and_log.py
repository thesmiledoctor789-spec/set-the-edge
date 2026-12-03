"""Wilson, market residual diagnostics, immutable logs, grading, and CLV."""

import csv
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import pytest

from src.grade_log import grade_predictions, print_logged_record
from src.market_diagnostic import market_diagnostics, wilson_interval
from src.prediction_log import FORECAST_FIELDS, LOG_FIELDS, append_predictions


def test_wilson_known_interval_and_no_decisions():
    low, high = wilson_interval(50, 50)
    assert low == pytest.approx(40.3832, abs=0.001)
    assert high == pytest.approx(59.6168, abs=0.001)
    assert all(np.isnan(value) for value in wilson_interval(0, 0))
    assert wilson_interval(0, 1)[0] == pytest.approx(0, abs=1e-10)
    assert wilson_interval(1, 0)[1] == pytest.approx(100, abs=1e-10)


def test_market_diagnostic_uses_only_holdouts_and_recovers_edge_coefficient():
    rng = np.random.default_rng(42)
    n = 2000
    market, edge, error = rng.normal(size=(3, n))
    data = pd.DataFrame({
        "season": 2023, "spread_line": market, "projected_margin": market + edge,
        "actual_margin": market + 2 * edge + error,
        "total_line": 45 + market, "projected_total": 45 + market + edge,
        "actual_total": 45 + market + 2 * edge + error,
    })
    before = market_diagnostics(data)
    validation = data.copy()
    validation["season"], validation["actual_margin"] = 2022, 1e10
    after = market_diagnostics(pd.concat([data, validation]))
    pd.testing.assert_frame_equal(before, after)
    assert before["games"].eq(n).all()
    assert before["edge_coefficient"].between(1.9, 2.1).all()
    assert before["edge_standard_error"].gt(0).all()
    assert before["correlation_p_value"].lt(0.001).all()


def projections():
    return pd.DataFrame([{
        "game_id": "2026_07_DAL_PHI", "matchup": "DAL @ PHI",
        "home_starter_qb_id": "HOME", "home_starter_qb_name": "Home QB",
        "home_qb_source": "override", "away_starter_qb_id": "AWAY",
        "away_starter_qb_name": "Away QB", "away_qb_source": "last game",
        "projected_margin": 5.0, "projected_total": 48.0,
        "vegas_spread": 3.0, "vegas_total": 45.0,
    }])


def schedule():
    return pd.DataFrame([{
        "game_id": "2026_07_DAL_PHI", "season": 2026, "week": 7,
        "gameday": "2026-10-26", "gametime": "20:15",
        "home_score": 28.0, "away_score": 21.0,
        "spread_line": 4.0, "total_line": 46.0,
    }])


def read_rows(path):
    with path.open(newline="") as stream:
        return list(csv.DictReader(stream))


def test_append_twice_keeps_past_rows_and_grading_never_changes_forecasts(tmp_path):
    path = tmp_path / "predictions.csv"
    timestamp = datetime(2026, 10, 26, 12, tzinfo=timezone.utc)
    append_predictions(projections(), schedule(), path=path, timestamp=timestamp)
    original = read_rows(path)[0].copy()
    append_predictions(projections(), schedule(), path=path, timestamp=timestamp)
    assert read_rows(path)[0] == original
    assert len(read_rows(path)) == 2
    graded = grade_predictions(schedule(), path=path, odds_history=pd.DataFrame())
    for row in read_rows(path):
        assert {key: row[key] for key in FORECAST_FIELDS if key != "run_id"} == {
            key: original[key] for key in FORECAST_FIELDS if key != "run_id"
        }
    assert graded["ats_result"].eq("W").all()
    assert graded["ou_result"].eq("W").all()
    assert graded["spread_clv"].astype(float).eq(1).all()
    assert graded["total_clv"].astype(float).eq(1).all()
    assert graded["prospective"].eq("True").all()
    assert graded["kickoff_utc"].eq("2026-10-27T00:15:00+00:00").all()
    # Grading a second time cannot append duplicate predictions.
    grade_predictions(schedule(), path=path, odds_history=pd.DataFrame())
    assert len(read_rows(path)) == 2


def test_grading_away_under_direction_pushes_and_pending(tmp_path):
    path = tmp_path / "predictions.csv"
    frame = projections()
    frame["projected_margin"], frame["projected_total"] = 1, 42
    append_predictions(frame, schedule(), path=path,
                       timestamp=datetime(2026, 10, 26, 12, tzinfo=timezone.utc))
    pending = schedule()
    pending[["home_score", "away_score"]] = np.nan
    assert grade_predictions(pending, path=path, odds_history=pd.DataFrame()).iloc[0]["ats_result"] == ""
    done = schedule()
    done["home_score"], done["away_score"] = 24, 21  # margin equals logged line.
    done["spread_line"], done["total_line"] = 2, 44
    row = grade_predictions(done, path=path, odds_history=pd.DataFrame()).iloc[0]
    assert row["ats_result"] == "P" and row["ou_result"] == "P"
    assert float(row["spread_clv"]) == 1 and float(row["total_clv"]) == 1


def test_retrospective_rows_are_excluded_from_prospective_record(tmp_path, capsys):
    path = tmp_path / "predictions.csv"
    append_predictions(projections(), schedule(), path=path,
                       timestamp=datetime(2026, 10, 28, tzinfo=timezone.utc))
    graded = grade_predictions(schedule(), path=path, odds_history=pd.DataFrame())
    print_logged_record(graded)
    output = capsys.readouterr().out
    assert "retrospective/unknown-time rows excluded: 1" in output
    assert "ATS: 0-0-0" in output


def test_missing_market_line_does_not_create_fake_record_or_clv(tmp_path):
    path = tmp_path / "predictions.csv"
    frame = projections()
    frame[["vegas_spread", "vegas_total"]] = np.nan
    append_predictions(frame, schedule(), path=path,
                       timestamp=datetime(2026, 10, 26, 12, tzinfo=timezone.utc))
    row = grade_predictions(schedule(), path=path, odds_history=pd.DataFrame()).iloc[0]
    assert row["ats_result"] == "" and row["ou_result"] == ""
    assert row["spread_clv"] == "" and row["total_clv"] == ""


def test_schema_error_never_overwrites_a_log(tmp_path):
    path = tmp_path / "predictions.csv"
    path.write_text("some,old,columns\n1,2,3\n")
    old = path.read_bytes()
    with pytest.raises(ValueError, match="schema mismatch"):
        append_predictions(projections(), schedule(), path=path)
    assert path.read_bytes() == old


def test_qb_models_use_both_sides_without_using_current_season_targets():
    from src.features import NUMERIC_FEATURES
    from src.game_model import fit_models, predict_games, qb_feature_coefficients
    rng = np.random.default_rng(3)
    n = 120
    home, away = rng.normal(size=(2, n))
    frame = pd.DataFrame({
        **{column: np.zeros(n) for column in NUMERIC_FEATURES},
        "season": np.repeat([2017, 2018, 2019, 2020], 30),
        "roof": "outdoors", "eligible": True, "ratings_available": True, "qb_available": True,
        "home_qb_delta": home, "away_qb_delta": away, "qb_delta_difference": home - away,
        "actual_margin": 2 * home - 3 * away, "actual_total": 45 + home + away,
        "spread_line": 0.0, "total_line": 45.0,
    })
    fitted = fit_models(frame, 2020, include_qb=True)
    assert fitted.qb_enabled
    coefficients = qb_feature_coefficients(fitted)
    assert len(coefficients) == 4
    assert set(coefficients["target"]) == {"margin", "total"}
    assert set(coefficients["feature"]) == {"home_qb_delta", "away_qb_delta"}
    poisoned = frame.copy()
    poisoned.loc[poisoned["season"].eq(2020), ["actual_margin", "actual_total"]] = 1e12
    pd.testing.assert_frame_equal(coefficients, qb_feature_coefficients(fit_models(poisoned, 2020, include_qb=True)))
    original = predict_games(fitted, frame.loc[frame["season"].eq(2020)])
    changed = frame.loc[frame["season"].eq(2020)].copy()
    changed["home_qb_delta"] += 1
    changed["qb_delta_difference"] += 1
    adjusted = predict_games(fitted, changed)
    assert not np.allclose(original["projected_margin"], adjusted["projected_margin"])
    assert not np.allclose(original["projected_total"], adjusted["projected_total"])
