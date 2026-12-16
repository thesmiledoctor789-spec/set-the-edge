"""TD card: the top-five-by-edge tables."""
import numpy as np
import pytest

from src import td_card


def quote(pid, stat, book, price, minutes_ago=0):
    return dict(player_id=pid, stat=stat, book=book, over_price=price,
                timestamp=f"2026-11-23T{20 - minutes_ago // 60:02d}:{59 - minutes_ago % 60:02d}:00+00:00")


def test_sections_use_the_best_fresh_price_and_rank_by_edge():
    row = lambda pid, category, p: dict(player_id=pid, player_name=f"P{pid}", team="GB", category=category, probability=p)
    result = dict(td_scorers=dict(probabilities=[row(i, "anytime_td", .30 + i / 100) for i in range(1, 8)]
                                  + [row(1, "two_plus_td", .10)]))
    quotes = [quote(i, "anytime_td", "DraftKings", 200) for i in range(1, 8)]
    quotes += [quote(1, "anytime_td", "FanDuel", 300),              # better price wins
               quote(2, "anytime_td", "BetMGM", 900, minutes_ago=600),  # stale price is ignored
               quote(1, "anytime_td", "DraftKings", 150, minutes_ago=30),  # superseded by the newer DK price
               quote(1, "first_td", "DraftKings", 1500), quote(99, "anytime_td", "DraftKings", 100),
               quote(1, "rushing_yards", "DraftKings", -110)]
    parts, newest = td_card.sections(result, quotes)
    anytime, two = parts
    assert [p["title"] for p in parts] == ["Anytime TD", "2+ TDs"]  # First TD is gone, priced or not
    assert len(anytime["rows"]) == 5 and anytime["rows"][0]["player_name"] == "P1"
    top = anytime["rows"][0]
    assert (top["price"], top["book"]) == (300, "FD") and top["edge"] == pytest.approx(.31 - .25)
    assert [r["edge"] for r in anytime["rows"]] == sorted((r["edge"] for r in anytime["rows"]), reverse=True)
    assert next(r for r in anytime["rows"] if r["player_name"] == "P7")["price"] == 200
    assert all(r["player_name"] != "P2" or r["price"] == 200 for r in anytime["rows"])
    assert two["rows"] == [] and two["modeled"] and newest.minute == 59


def test_only_positive_edges_are_listed():
    result = dict(td_scorers=dict(simulations=10000, probabilities=[
        dict(player_id=1, player_name="A", team="GB", category="anytime_td", probability=.50),
        dict(player_id=2, player_name="B", team="GB", category="anytime_td", probability=.20)]))
    parts, _ = td_card.sections(result, [quote(1, "anytime_td", "DraftKings", 150), quote(2, "anytime_td", "DraftKings", 150)])
    assert [r["player_name"] for r in parts[0]["rows"]] == ["A"]   # B is 20% against a 40% price: not a play
