"""Roster controls must expose Phase 8, not invent new personnel effects."""
import copy
from types import SimpleNamespace

import pandas as pd
import pytest

from src import simlab as lab
from src.availability import Availability, UNITS
from src.availability_effects import AvailabilityEffects
from src.simlab_availability import (
    UNIT_ORDER, availability_roster, comparison, parsed_overrides, unit_report, with_availability,
)


@pytest.fixture
def bundle():
    rows, history = [], []
    for team in ("ARI", "DAL"):
        for i, unit in enumerate(UNITS):
            pid = f"{team}-{unit}"
            rows.append(dict(season=2026, week=8, team=team, player_id=pid, player_name=pid,
                             position=unit, unit=unit, status="ACT"))
            history.append(dict(season=2026, week=7, team=team, player_id=pid, player_name=pid,
                                unit=unit, snap_share=.5, expected_snap_share=.5,
                                tick=(2026-2017)*20+7))
    injuries = pd.DataFrame([
        dict(season=2026, week=8, team="ARI", gsis_id="ARI-RB", report_status="Out"),
        dict(season=2026, week=8, team="ARI", gsis_id="ARI-IDL", report_status="Doubtful"),
        dict(season=2026, week=8, team="DAL", gsis_id="DAL-OL", report_status="IR"),
    ])
    layer = Availability(pd.DataFrame(history), pd.DataFrame(rows), injuries)
    effects = AvailabilityEffects.__new__(AvailabilityEffects)
    effects.layer = layer
    return dict(season=2026, week=8, effects=effects,
                # Deliberately skill-only: it must not control available UI players.
                players=SimpleNamespace(rosters=pd.DataFrame()),
                fixtures=pd.DataFrame([dict(game_id="game", home_team="DAL", away_team="ARI")]))


def inputs():
    return dict(qbs={"ARI": "ARI-QB", "DAL": "DAL-QB"}, players=[],
                weather=dict(temperature=70., wind=0., precipitation=0., roof="closed"))


def test_full_roster_all_units_and_ol_aggregation(bundle):
    people = lab.roster(bundle, "ARI")
    assert set(people.display_unit) == set(UNIT_ORDER)
    assert len(people) == len(UNITS)
    assert len(people.loc[people.display_unit.eq("OL")]) == 3
    assert people.expected_snap_share.eq(.5).all()
    assert people.quality_source.str.contains("expected snaps only").all()
    assert people.loc[people.unit.isin(["RB", "IDL"]), "is_out"].all()
    assert not people.loc[people.unit.eq("CB"), "is_out"].any()


@pytest.mark.parametrize("status", ["Out", "Doubtful", "IR"])
def test_injury_default_out_statuses(bundle, status):
    layer = bundle["effects"].layer
    layer.injuries.loc[layer.injuries.gsis_id.eq("ARI-RB"), "report_status"] = status
    assert availability_roster(bundle, "ARI").set_index("unit").loc["RB", "is_out"]


@pytest.mark.parametrize("unit", UNITS)
def test_every_modeled_unit_can_be_validated_and_toggled(bundle, unit):
    data = inputs()
    data["players"] = [dict(team="ARI", player_name=f"ARI-{unit}", status="out")]
    lab.validate_inputs(bundle, "game", data)
    parsed = parsed_overrides(bundle, data)
    layer = bundle["effects"].layer
    snapshot = layer.snapshot(2026, 8, "ARI", historical=False, overrides=parsed)
    assert snapshot.set_index("unit").loc[unit, "is_out"]
    data["players"][0]["status"] = "in"
    snapshot = layer.snapshot(2026, 8, "ARI", historical=False, overrides=parsed_overrides(bundle, data))
    assert not snapshot.set_index("unit").loc[unit, "is_out"]


def test_defensive_override_is_opponents_feature_and_tier_uses_existing_weights(bundle):
    from src.config import AVAILABILITY_TIER_WEIGHTS
    effects = bundle["effects"]
    before = effects.team_features(2026, 8, "DAL", "ARI", historical=False)
    data = inputs()
    data["players"] = [dict(team="ARI", player_name="ARI-CB", status="out", tier="elite")]
    overrides = parsed_overrides(bundle, data)
    after = effects.team_features(2026, 8, "DAL", "ARI", historical=False, overrides=overrides)
    assert before["opp_CB"] == 0
    assert after["opp_CB"] == .5 * AVAILABILITY_TIER_WEIGHTS["elite"]
    assert after["own_CB"] == before["own_CB"]
    assert all(after[k] == before[k] for k in before if k != "opp_CB")
    report = unit_report(bundle, lab.fixture(bundle, "game"), overrides)
    assert len(report["units"]) == 20
    assert next(r["missing_index"] for r in report["units"] if r["team"] == "ARI" and r["unit"] == "CB") == after["opp_CB"]


def test_contract_source_and_snap_only_provenance(bundle):
    layer = bundle["effects"].layer
    layer.contracts = pd.DataFrame([
        dict(player_id="ARI-CB", position="CB", year_signed=2025, apy=10.),
        dict(player_id="other-CB", position="CB", year_signed=2025, apy=20.),
        dict(player_id="ARI-IDL", position="IDL", year_signed=2026, apy=50.),
    ])
    people = availability_roster(bundle, "ARI").set_index("unit")
    assert people.loc["CB", "quality_weight"] == .5
    assert "APY percentile" in people.loc["CB", "quality_source"]
    assert people.loc["IDL", "quality_weight"] == 1.
    assert "expected snaps only" in people.loc["IDL", "quality_source"]


def result():
    summary = dict(away_team="ARI", home_team="DAL")
    for side in ("home", "away"):
        summary[side+"_projected_score"] = 20.
        for stat in ("passing_yards", "rushing_yards", "sacks"):
            summary[f"{side}_{stat}_mean"] = 100.
    return dict(summary=summary, inputs=inputs(), players=[
        dict(team="DAL", player_name="Player", receiving_yards_median=40., receptions_median=4.)])


def test_legacy_baseline_annotation_does_not_mutate_or_resim(bundle):
    original = result()
    saved = copy.deepcopy(original)
    annotated = with_availability(bundle, lab.fixture(bundle, "game"), original)
    assert original == saved
    assert annotated["summary"] == original["summary"]
    assert len(annotated["availability"]["units"]) == 20


def test_comparison_uses_same_team_scores_and_stat_means_and_player_medians():
    baseline = result()
    baseline["availability"] = {"units": [dict(team="ARI", unit="CB", missing_index=.2)]}
    current = copy.deepcopy(baseline)
    current["availability"]["units"][0]["missing_index"] = .6
    current["summary"]["home_projected_score"] = 21.2
    current["summary"]["home_passing_yards_mean"] = 112.
    current["players"][0]["receiving_yards_median"] = 48.
    report = comparison(current, baseline)
    assert report["units"][0]["Change"] == pytest.approx(.4)
    passing = next(r for r in report["teams"] if r["Team"] == "DAL" and r["Metric"] == "Passing Yards")
    assert passing["Change"] == 12.
    assert report["players"][0]["Change"] == 8.
    assert all(r["Baseline"] is None and r["Change"] is None for r in comparison(current)["teams"])
