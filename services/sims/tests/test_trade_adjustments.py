import json
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import pandas as pd
import pytest
from src.trade_adjustments import corrected_rosters, require_qb_check
from src.trade_ramp import apply, fit
from src.player_sim import multinomial_rows


def test_old_week_ten_bundle_cannot_silently_skip_corrections():
    from src.trade_adjustments import require_reconciled_bundle
    with pytest.raises(ValueError, match="injury/source refresh"):
        require_reconciled_bundle(dict(season=2026, week=10))
    require_reconciled_bundle(dict(season=2026, week=10, trade_reconciliation={"version":1}))


def test_moves_keep_history_and_old_team_teammates():
    roster = pd.DataFrame([
        dict(season=2026, week=9, team="IND", player_id=p, player_name=p, status="ACT")
        for p in ("downs", "remaining")]+[
        dict(season=2026, week=9, team="KC", player_id="chief", player_name="chief", status="ACT")])
    move = dict(player_id="downs", player_name="downs", old_team="IND", new_team="KC",
                first_week=10, new_team_game=1, date="2026-11-10", source="verified")
    result = corrected_rosters(roster, [move], 2026, 10)
    pd.testing.assert_frame_equal(result.loc[result.week.eq(9), roster.columns].reset_index(drop=True), roster)
    live = result.loc[result.week.eq(10)]
    assert live.loc[live.player_id.eq("downs"), "team"].tolist() == ["KC"]
    assert live.loc[live.team.eq("IND"), "player_id"].tolist() == ["remaining"]
    assert set(live.loc[live.team.eq("KC"), "player_id"]) == {"chief", "downs"}
    assert not live.duplicated("player_id").any()


def test_no_policy_is_exact_legacy_path():
    p = pd.DataFrame([dict(position="WR", target_share=.2, carry_share=.01, snap_share=.8)])
    assert apply(p, None) is p


def test_ramp_expires_and_shares_stay_nonnegative():
    policy = json.loads(Path("src/trade_ramp_policy.json").read_text())
    p = pd.DataFrame([dict(position="WR", target_share=.25, carry_share=.01, snap_share=.8,
                          new_team_game=n) for n in (1, 4)])
    result = apply(p, policy)
    assert 0 < result.loc[0, "target_share"] < .25
    assert result.loc[1, "target_share"] == .25
    assert 0 < result.loc[0, "trade_concentration_scale"] <= 1
    assert result.loc[1, "trade_concentration_scale"] == 1


def test_wider_usage_keeps_totals_and_expected_shares():
    totals = np.full(30000, 100)
    narrow = multinomial_rows(totals, [.3, .7], np.random.default_rng(1), concentration=np.array([50., 50.]))
    wide = multinomial_rows(totals, [.3, .7], np.random.default_rng(1), concentration=np.array([20., 50.]))
    assert (wide.sum(axis=1) == totals).all()
    assert abs(wide[:, 0].mean()-30) < .4
    assert wide[:, 0].var() > narrow[:, 0].var()


def test_qb_trade_does_not_automatically_confirm_starter(monkeypatch):
    from src import simlab_store
    monkeypatch.setattr(simlab_store, "overrides", lambda *a: pd.DataFrame(columns=["team"]))
    with pytest.raises(ValueError, match="QB check"):
        require_qb_check(dict(season=2026, week=10, trade_qb_review={"MIN":"Kirk Cousins"}),
                         SimpleNamespace(home_team="GB", away_team="MIN"))
