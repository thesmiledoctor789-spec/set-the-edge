"""TD price check: one day's likeliest scorers, grouped by model chance against the best price."""
from datetime import datetime, timezone

import pytest

from src import td_card, td_prices


def scorer(pid, p, team="GB"):
    return dict(player_id=pid, player_name=f"P{pid}", team=team, category="anytime_td", probability=p)


def quote(pid, book, price, stat="anytime_td", hour=20):
    return dict(player_id=pid, stat=stat, book=book, over_price=price, timestamp=f"2026-11-28T{hour:02d}:00:00+00:00")


def test_groups_by_gap_and_keeps_only_the_likeliest():
    one = dict(td_scorers=dict(probabilities=[scorer(1, .50), scorer(2, .40), scorer(3, .30), scorer(4, .05),
                                              dict(scorer(1, .12), category="two_plus_td")]))
    two = dict(td_scorers=dict(probabilities=[scorer(5, .45, "LA"), scorer(6, .35, "LA")]))
    games = [(one, [quote(1, "DraftKings", 150), quote(1, "FanDuel", 120),      # 50% vs +150 (40%): underpriced by 10
                    quote(2, "DraftKings", 100), quote(3, "DraftKings", 233),   # 40% vs 50%: over; 30% vs 30%: fair
                    quote(4, "DraftKings", 1000), quote(1, "DraftKings", 900, stat="two_plus_td")]),
             (two, [quote(5, "DraftKings", 400, hour=18), quote(6, "DraftKings", 200, hour=18)])]  # 45% vs 20%: news
    groups, pulled, count = td_prices.board(games, top=5)
    found = {g["key"]: [r["player_name"] for r in g["rows"]] for g in groups}
    assert found == dict(under=["P1"], over=["P2"], fair=["P6", "P3"], news=["P5"])  # P4 is not among the top five
    assert [g["key"] for g in groups] == ["under", "over", "fair", "news"] and count == 5
    top = groups[0]["rows"][0]
    assert (top["price"], top["book"]) == (150, "DK") and top["edge"] == pytest.approx(.10)
    assert pulled.hour == 18                                    # the oldest of the games' newest pulls


def test_kalshi_price_carries_its_fee():
    assert td_card.cost(100, "DraftKings") == pytest.approx(.5)
    assert td_card.cost(100, "Kalshi") == pytest.approx(.5175)  # 50 cents + 0.07 x .5 x .5
    result = dict(td_scorers=dict(probabilities=[scorer(1, .50)]))
    # Kalshi's +104 (49.0 cents) costs 50.8 with the fee, so DraftKings' +100 is the better price.
    rows, _, _ = td_card.priced(result, [quote(1, "Kalshi", 104), quote(1, "DraftKings", 100)], ("anytime_td",))
    assert rows[0]["book"] == "DK" and rows[0]["edge"] == pytest.approx(0)


def test_slate_is_the_next_day_with_games_in_central_time():
    game = lambda gid, kickoff: dict(game_id=gid, kickoff=kickoff)
    week = [game("a", "2026-11-26T21:30:00+00:00"), game("b", "2026-11-29T18:00:00+00:00"),
            game("c", "2026-11-30T01:20:00+00:00"),   # Sunday night in Central time
            game("d", "2026-12-01T01:15:00+00:00")]   # Monday night
    now = datetime(2026, 11, 28, 8, tzinfo=timezone.utc)
    day, games = td_prices.slate(week, now=now)
    assert day == "2026-11-29" and [g["game_id"] for g in games] == ["b", "c"]
    assert [g["game_id"] for g in td_prices.slate(week, day="2026-11-30", now=now)[1]] == ["d"]
    with pytest.raises(ValueError):
        td_prices.slate(week, now=datetime(2026, 12, 2, tzinfo=timezone.utc))
