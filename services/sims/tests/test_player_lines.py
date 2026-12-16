"""Every priced line per player, for the public player pages."""
import pytest
from src.player_lines import build

GAME = dict(game_id="2026_15_WAS_JAX", season=2026, week=15, home_team="JAX", away_team="WAS")


def result(**extra):
    yards = dict(values=[20, 40, 60, 80, 100], counts=[1, 2, 4, 2, 1])
    return dict(players=[dict(player_id="p1", player_name="Bhayshul Tuten", team="JAX", position="RB",
                              projected_snap_share=.55, rushing_yards_median=60, **extra)],
                lean_distributions=dict(players=dict(p1=dict(rushing_yards=yards))),
                td_scorers=dict(probabilities=[dict(player_id="p1", category="anytime_td", probability=.42),
                                               dict(player_id="p1", category="two_plus_td", probability=.09)]))


def quote(stat, book, over, under=None, line=None, at="2026-12-14T20:00"):
    return dict(player_id="p1", stat=stat, book=book, over_price=over, under_price=under, line=line, timestamp=at)


def test_one_row_per_market_at_the_line_most_books_use():
    quotes = [quote("rushing_yards", "DraftKings", -110, -110, 55.5), quote("rushing_yards", "FanDuel", -105, -115, 55.5),
              quote("rushing_yards", "BetMGM", -110, -110, 57.5), quote("anytime_td", "DraftKings", 150),
              quote("anytime_td", "FanDuel", 165)]
    rows = {r["stat"]: r for r in build(GAME, result(), quotes)}
    rush = rows["rushing_yards"]
    assert rush["line"] == 55.5 and rush["books"] == 2 and rush["opponent"] == "WAS" and rush["median"] == 60
    assert rush["over_probability"] == pytest.approx(.7) and rush["under_probability"] == pytest.approx(.3)
    assert (rush["over_price"], rush["over_book"]) == (-105, "FanDuel")
    assert (rush["under_price"], rush["under_book"]) == (-110, "DraftKings")
    # No-vig market: DraftKings 50%, FanDuel 48.9% over.
    assert rush["over_edge"] == pytest.approx(.7 - (.5 + (105 / 205) / (105 / 205 + 115 / 215)) / 2)
    assert rush["over_edge"] + rush["under_edge"] == pytest.approx(0)
    td = rows["anytime_td"]
    assert (td["price"], td["book"], td["probability"]) == (165, "FanDuel", .42)
    assert td["edge"] == pytest.approx(.42 - 100 / 265)
    assert "two_plus_td" not in rows        # no book price, no row


def test_out_players_are_left_off_and_low_snap_lines_are_flagged():
    quotes = [quote("rushing_yards", "DraftKings", -110, -110, 55.5)]
    assert build(GAME, result(is_out=True), quotes) == []
    low = result()
    low["players"][0]["projected_snap_share"] = .1
    assert build(GAME, low, quotes)[0]["check"] is True
    assert build(GAME, result(), quotes)[0]["check"] is False
