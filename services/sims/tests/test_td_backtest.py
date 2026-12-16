"""TD backtest: top N by edge per week, graded and summed at the price."""
from src import td_backtest


def row(week, name, edge, price, result, market="anytime_td", model=.4):
    won = result == "W"
    return dict(week=week, market=market, player_name=name, edge=edge, price=price, model=model, result=result,
                units=None if not result else (price / 100 if won else -1.))


def test_top_n_by_edge_per_week_and_a_season_line():
    rows = [row(11, "A", .20, 300, "W"), row(11, "B", .10, 150, "L"), row(11, "C", .05, 100, "W"),
            row(12, "D", .15, 200, "L"), row(12, "E", .30, 400, ""),          # E's game is not final: left out
            row(12, "F", .12, 1000, "W", market="two_plus_td", model=.15)]
    table = td_backtest.summary(rows, top=2)
    by = {(r["scope"], r["market"]): r for r in table}
    assert by[("Week 11", "Anytime TD")] == dict(scope="Week 11", market="Anytime TD", bets=2, wins=1, losses=1,
                                                 units=2.0, roi=1.0, expected_wins=.8)   # C is third by edge
    assert by[("Week 12", "Anytime TD")]["bets"] == 1 and by[("Week 12", "Anytime TD")]["units"] == -1
    assert by[("Season", "Anytime TD")]["units"] == 1.0 and by[("Season", "Anytime TD")]["bets"] == 3
    assert by[("Season", "2+ TDs")]["units"] == 10.0
