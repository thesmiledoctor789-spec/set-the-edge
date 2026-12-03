"""Regression guards for retained-Final usage and opt-in replay observations."""
import copy
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.player_usage import retained_usage, _RETAINED_LEGACY_USAGE
from src.workflow_kit import _same_forecast


def test_retained_usage_is_scoped_and_current_policy_is_explicit():
    assert not _RETAINED_LEGACY_USAGE.get()
    with retained_usage({"players": []}):
        assert _RETAINED_LEGACY_USAGE.get()
        with retained_usage({"player_usage_policy": "individual-usage-v2"}):
            assert not _RETAINED_LEGACY_USAGE.get()
        assert _RETAINED_LEGACY_USAGE.get()
    assert not _RETAINED_LEGACY_USAGE.get()
    with pytest.raises(ValueError, match="Unknown retained"):
        with retained_usage({"player_usage_policy": "unknown"}):
            pass


@pytest.mark.parametrize("team,name,saved_value,rerun_value", [
    ("CHI", "Kalif Raymond", 19, 15),
    ("ATL", "Austin Hooper", 6, 3),
])
def test_forecast_error_names_exact_player_stat_and_stage(team, name, saved_value, rerun_value):
    summary = {k: .5 for k in ("win_probability_home", "projected_margin", "projected_total")}
    summary.update({f"{side}_{stat}_median": 25 for side in ("home", "away")
                    for stat in ("points", "passing_yards", "rushing_yards")})
    saved = dict(summary=summary, players=[dict(team=team, player_name=name,
                 player_id="p", receiving_yards_median=saved_value)])
    changed = copy.deepcopy(saved)
    changed["players"][0]["receiving_yards_median"] = rerun_value
    with pytest.raises(AssertionError) as error:
        _same_forecast(saved, changed)
    text = str(error.value)
    for word in (team, name, "receiving yards median", "before replay play 1"):
        assert word in text


def test_extra_trace_details_off_by_default_and_outcomes_identical(monkeypatch):
    from src.pbp_sim.core import simulate
    root = Path("generated-artifacts/pbp-flow-realism/frozen")
    file = root/"inputs/kernels_2026_before_week_09_SF_LV.json"
    if not file.exists():
        pytest.skip("Frozen local test inputs unavailable")
    pack = json.loads(file.read_text())
    pack["flow_parameters"] = json.loads((root/"parameters.json").read_text())
    monkeypatch.delenv("PBP_REPLAY_TRACE_DETAILS", raising=False)
    args = dict(sims=16, seed=1102, trace_index=5, collect_players=True)
    off = simulate(pack, "SF", "LV", **args)
    on = simulate(pack, "SF", "LV", trace_details=True, **args)
    assert "special_events" not in off["play_log"]
    assert "timeouts_before" not in off["play_log"]
    assert "punt_return_yards" not in off["play_log"]
    assert "special_events" in on["play_log"]
    pd.testing.assert_frame_equal(off["draws"], on["draws"], check_exact=True)
    for key in off["player_arrays"]:
        np.testing.assert_array_equal(off["player_arrays"][key], on["player_arrays"][key])
    # Conversion events are annotations of the scored TD, never extra score rows.
    for row in on["play_log"].to_dict("records"):
        conversions = [e for e in row["special_events"]
                       if e["event"] in ("extra_point", "two_point_attempt")]
        if conversions:
            assert row["event"] == "touchdown"
            key = "home_score" if row["team"] == "SF" else "away_score"
            assert row[key] - row[key+"_before"] == 6 + conversions[0]["points"]


def test_conversion_annotation_does_not_double_count_and_error_identifies_play():
    from src.pbp_sim.replay_checks import validate_scores
    row = dict(step=7, quarter=1, team="TB", event="touchdown",
               home_score_before=0, away_score_before=0, home_score=0, away_score=7,
               special_events=[dict(event="extra_point", points=1)])
    validate_scores([row], "CHI", "TB", {"CHI": 0, "TB": 7})
    broken = copy.deepcopy(row)
    broken["away_score"] += 1
    with pytest.raises(ValueError, match=r"TB points on play 1 .*trace step 7.*expected 7, got 8"):
        validate_scores([broken], "CHI", "TB", {"CHI": 0, "TB": 7})


def test_retained_availability_uses_captured_inputs_without_mutating_source():
    from types import SimpleNamespace
    from src.availability import MODEL_UNITS
    from src.retained_inference import retained_bundle
    source = SimpleNamespace(indices=lambda *args, **kwargs: dict.fromkeys((*MODEL_UNITS, "cb1_out"), 0.))
    bundle = dict(season=2026, week=9, effects=SimpleNamespace(layer=source),
                  efficiency=SimpleNamespace(availability_layer=source,
                                             cb_effects=SimpleNamespace(layer=source)))
    saved = dict(availability=dict(units=[
        dict(team="TB", unit=unit, missing_index=.25) for unit in MODEL_UNITS]))
    retained = retained_bundle(bundle, saved)
    assert retained["effects"].layer.indices(2026, 9, "TB", historical=False)["OL"] == .25
    assert source.indices(2026, 9, "TB", historical=False)["OL"] == 0
    assert bundle["effects"].layer is source
    assert bundle["efficiency"].cb_effects.layer is source
    saved["availability"]["units"][0]["missing_index"] = None
    with pytest.raises(ValueError, match="Unknown"):
        retained_bundle(bundle, saved)


def test_exact_draw_check_names_team_and_stat_without_changing_tolerance():
    from src.pbp_sim.replay_checks import validate_draws
    before = pd.DataFrame({"home_points": [24], "away_passing_yards": [200.]})
    after = before.copy()
    after.loc[0, "away_passing_yards"] += .0000001
    with pytest.raises(AssertionError, match="TB passing yards"):
        validate_draws(before, after, "CHI", "TB")
