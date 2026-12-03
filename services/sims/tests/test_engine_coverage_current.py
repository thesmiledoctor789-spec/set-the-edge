"""Private uploaded profiles: validation, provenance, weights, remainders."""
import json
import pandas as pd
import pytest
from src import engine_coverage_current as c


def inputs(tmp_path, monkeypatch):
    monkeypatch.setattr(c, "EXTERNAL", tmp_path / "external")
    rates = pd.DataFrame([dict(team=t, man_rate=40, zone_rate=55,
        middle_closed_rate=50, middle_open_rate=45) for t in sorted(c.TEAMS)])
    dc = pd.DataFrame([dict(team="BAL", new_defensive_coordinator="Uploaded Coordinator", changed_since_2025=True)])
    a, b = tmp_path/"coverage.csv", tmp_path/"dc.csv"
    rates.to_csv(a,index=False)
    dc.to_csv(b,index=False)
    return rates, a, b


@pytest.mark.parametrize("bad", ["missing_team", "duplicate", "over_100", "negative", "nan"])
def test_invalid_rates_are_rejected_without_normalizing_or_replacing(tmp_path, monkeypatch, bad):
    rates, a, b = inputs(tmp_path, monkeypatch)
    c.install(a,b)
    before = (c.EXTERNAL/"coverage_2026.csv").read_bytes()
    if bad == "missing_team":
        rates = rates.iloc[:-1]
    elif bad == "duplicate":
        rates.loc[1,"team"] = rates.loc[0,"team"]
    elif bad == "over_100":
        rates.loc[0,"man_rate"] = 90
    elif bad == "negative":
        rates.loc[0,"zone_rate"] = -1
    else:
        rates.loc[0,"man_rate"] = float("nan")
    rates.to_csv(a,index=False)
    with pytest.raises(ValueError):
        c.install(a,b)
    assert (c.EXTERNAL/"coverage_2026.csv").read_bytes() == before


def test_replacement_updates_hash_and_date_but_unchanged_input_is_idempotent(tmp_path, monkeypatch):
    rates, a, b = inputs(tmp_path, monkeypatch)
    original = c.install(a,b)
    assert c.install(a,b) == original
    rates.loc[0,"man_rate"] = 42
    rates.to_csv(a,index=False)
    updated = c.install(a,b)
    assert updated["coverage_2026.csv"]["sha256"] != original["coverage_2026.csv"]["sha256"]
    assert updated["coverage_2026.csv"]["loaded_at"] >= original["coverage_2026.csv"]["loaded_at"]
    assert updated["dc_changes_2026.csv"] == original["dc_changes_2026.csv"]


def test_sample_proxy_blend_and_dc_discount_preserve_both_remainders(tmp_path, monkeypatch):
    _, a, b = inputs(tmp_path, monkeypatch)
    c.install(a,b)
    historical = pd.DataFrame([dict(defteam=t, coverage="man" if i%4<3 else "zone",
        part__defense_man_zone_type="MAN_COVERAGE" if i%4<3 else "ZONE_COVERAGE",
        part__defense_coverage_type="COVER_1" if i%4<3 else "COVER_2")
        for t in c.TEAMS for i in range(100)])
    current = pd.DataFrame([dict(defteam=t, week=8, play_type="pass", no_play=0,
        two_point_attempt=0, qb_dropback=1) for t in c.TEAMS for i in range(200)])
    profiles, changes = c.profiles(historical,current,c.TEAMS)
    rows = profiles.set_index("team")
    assert len(rows) == 32
    assert rows.loc["BAL","effective_prior_dropbacks_2025"] == 5
    assert rows.loc["DAL","effective_prior_dropbacks_2025"] == 50
    assert rows.loc["BAL","weight_2026"] == pytest.approx(200/205)
    assert rows.loc["DAL","weight_2026"] == .8
    assert rows.loc["BAL","calibrated_2026_man_rate"] == pytest.approx(.75)
    assert rows.loc["BAL","blended_2026_man_rate"] == pytest.approx(.75)
    assert rows.loc["DAL","profile_2025_man_rate"] == .75
    assert rows.loc["DAL","uploaded_2026_man_zone_other_rate"] == pytest.approx(.05)
    assert rows.loc["DAL","uploaded_2026_shell_other_rate"] == pytest.approx(.05)
    for prefix in ("profile_2025_", "uploaded_2026_", "calibrated_2026_", "blended_2026_"):
        assert (profiles[prefix+"man_rate"]+profiles[prefix+"zone_rate"]+
                profiles[prefix+"man_zone_other_rate"]).tolist() == pytest.approx([1]*32)
        assert (profiles[prefix+"middle_closed_rate"]+profiles[prefix+"middle_open_rate"]+
                profiles[prefix+"shell_other_rate"]).tolist() == pytest.approx([1]*32)
    assert changes.largest_change_pp.is_monotonic_decreasing
    assert profiles.private_research_only.all()
    assert profiles.sample_size_basis.str.contains("proxy").all()
    assert (profiles.uploaded_at == c.provenance()["coverage_2026.csv"]["loaded_at"]).all()


def test_calibration_preserves_rank_other_and_matches_historical_primary_means():
    uploaded = pd.DataFrame({"man_rate":[.1,.2,.3], "zone_rate":[.82,.72,.62],
        "man_zone_other_rate":[.08]*3, "middle_closed_rate":[.3,.4,.5],
        "middle_open_rate":[.65,.55,.45], "shell_other_rate":[.05]*3})
    historical = pd.DataFrame({"man_rate":[.2,.3,.4],"middle_closed_rate":[.4,.5,.6]})
    result = c.calibrated_rates(uploaded, historical)
    assert result.man_rate.mean() == pytest.approx(.3)
    assert result.middle_closed_rate.mean() == pytest.approx(.5)
    assert result.man_rate.is_monotonic_increasing
    assert result.zone_rate.rank().tolist() == uploaded.zone_rate.rank().tolist()
    assert result.middle_open_rate.rank().tolist() == uploaded.middle_open_rate.rank().tolist()
    assert result.man_zone_other_rate.tolist() == uploaded.man_zone_other_rate.tolist()
    assert result.shell_other_rate.tolist() == uploaded.shell_other_rate.tolist()
    assert (result.man_rate + result.zone_rate + result.man_zone_other_rate).tolist() == pytest.approx([1]*3)


def test_invalid_dc_flag_is_not_silently_treated_as_unchanged():
    with pytest.raises(ValueError, match="flags"):
        c.validate_dc(b"team,new_defensive_coordinator,changed_since_2025\nBAL,Name,maybe\n")
