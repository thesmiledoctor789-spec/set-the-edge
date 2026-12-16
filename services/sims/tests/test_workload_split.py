"""Share x edits: summed, order-free, and never rejected for asking too much."""
import pandas as pd
import pytest

from src import workload_preview
from src.player_availability import ALLOC_SHARES, redistribute


def room(edits, order=None):
    rows = [("QB", "QB", 0., .10), ("RB", "RB1", .04, .50), ("RB", "RB2", .06, .22),
            ("RB", "RB3", .02, .08), ("WR", "WR1", .50, .05), ("WR", "WR2", .38, .05)]
    frame = pd.DataFrame([dict(player_id=str(i), player_name=f"P{i}", position=position, role=role, is_out=False,
                               target_share=target, carry_share=carry, red_zone_target_share=target,
                               red_zone_carry_share=carry, goal_line_carry_share=carry)
                          for i, (position, role, target, carry) in enumerate(rows)])
    frame["share_multiplier"] = 1.
    for col in ALLOC_SHARES:
        frame["_unscaled_" + col] = frame[col]
    for index, multiplier in edits.items():
        frame.loc[index, "share_multiplier"] = multiplier
        for col in ALLOC_SHARES:
            frame.loc[index, col] *= multiplier
    if order:
        frame = frame.iloc[order].reset_index(drop=True)
    result, _ = redistribute(frame)
    return result.set_index("player_name")


def test_increase_within_the_group_comes_from_untouched_teammates_only():
    result = room({1: 1.2})
    assert result.loc["P1", "carry_share"] == pytest.approx(.60)
    assert result.loc[["P2", "P3"], "carry_share"].sum() == pytest.approx(.20)
    assert result.loc[["P0", "P4", "P5"], "carry_share"].tolist() == pytest.approx([.10, .05, .05])


def test_raise_and_cut_in_one_group_no_longer_depends_on_row_order():
    # RB1 up, RB2 down: the old step-by-step check failed when the raise came first.
    first = room({1: 1.5, 2: .5})
    second = room({1: 1.5, 2: .5}, order=[0, 2, 1, 3, 4, 5])
    for col in ALLOC_SHARES:
        assert first[col].sum() == pytest.approx(1)
        assert first[col].to_dict() == pytest.approx(second[col].to_dict())
    # RB3 cannot cover the last 6 points, so they come from the whole team.
    assert first.loc["P1", "carry_share"] == pytest.approx(.75 / 1.06)
    assert first.loc["P2", "carry_share"] == pytest.approx(.11 / 1.06)
    assert first.loc["P3", "carry_share"] == pytest.approx(0, abs=1e-12)


def test_asking_for_more_than_the_group_holds_is_not_an_error():
    result = room({1: 2.5})
    for col in ALLOC_SHARES:
        assert result[col].ge(0).all() and result[col].sum() == pytest.approx(1)
    assert result.loc[["P2", "P3"], "carry_share"].tolist() == pytest.approx([0, 0], abs=1e-12)
    # 125% asked; the excess is taken from the whole team by normalization.
    assert result.loc["P1", "carry_share"] == pytest.approx(1.25 / 1.45)


def test_only_player_at_a_position_can_be_raised():
    result = room({0: 2})
    assert result.loc["P0", "carry_share"] > .10
    assert result.carry_share.sum() == pytest.approx(1)


def test_preview_reports_model_and_edited_split_and_emptied_teammates(monkeypatch):
    model, edited = room({}).reset_index(), room({1: 2.5}).reset_index()
    edited.loc[1, "share_multiplier"] = 2.5
    monkeypatch.setattr(workload_preview, "_prepare",
        lambda bundle, game, team, opponent, qb, rows: (
            (edited if any(r["share_multiplier"] != 1 for r in rows) else model), None, None))
    roster = model.assign(display_unit=model.position)[["player_name", "position", "display_unit"]]
    rows = [dict(team="GB", player_name="P1", status="in", tier="", share_multiplier=2.5)]
    result = workload_preview.team_preview({}, None, "GB", "CHI", "P0", rows, roster)
    people = {p["player_name"]: p for p in result["players"]}
    assert result["ok"] and people["P1"]["model_carries"] == pytest.approx(.50)
    assert people["P1"]["carries"] == pytest.approx(1.25 / 1.45)
    backs = next(g for g in result["groups"] if g["unit"] == "RB")
    assert backs["emptied"] == ["P2", "P3"] and backs["model_carries"] == pytest.approx(.80)
    assert next(g for g in result["groups"] if g["unit"] == "WR")["emptied"] == []
