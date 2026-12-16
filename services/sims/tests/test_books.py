"""Odds come only from DraftKings, FanDuel, BetMGM, Fanatics and Kalshi."""
from datetime import datetime, timezone

import pandas as pd

from src import books, simlab_leans, simlab_market, simlab_market_data, simlab_prop_market as props


def test_allowed_books_match_keys_and_titles():
    assert [b for b in ("DraftKings", "fanduel", "BetMGM", "Fanatics", "Kalshi", "Circa Sports", "BetRivers",
                        "Caesars", "williamhill_us", "", None) if books.allowed(b)] == [
        "DraftKings", "fanduel", "BetMGM", "Fanatics", "Kalshi"]
    assert books.REQUEST == "draftkings,fanduel,betmgm,fanatics,kalshi"


def book(key, over, under=-110, name="Yes"):
    other = "No" if name == "Yes" else "Under"
    outcomes = [dict(description="Jahmyr Gibbs", name=name, price=over, point=None if name == "Yes" else 60.5)]
    if under is not None:
        outcomes.append(dict(description="Jahmyr Gibbs", name=other, price=under,
                             point=None if name == "Yes" else 60.5))
    return dict(key=key, title=key.title(), markets=[
        dict(key="player_anytime_td" if name == "Yes" else "player_rush_yds", outcomes=outcomes)])


def test_prop_pull_keeps_only_allowed_books():
    people = [dict(player_id="g", player_name="Jahmyr Gibbs", team="DET")]
    payload = dict(bookmakers=[book("circasports", 205, None), book("draftkings", -250, None),
                               book("betrivers", -240, None), book("kalshi", -245, None)])
    assert [(r["book"], r["over_price"]) for r in props.normalize(payload, people)] == [
        ("Draftkings", -250), ("Kalshi", -245)]


def test_one_empty_kalshi_side_is_skipped_not_fatal():
    people = [dict(player_id="g", player_name="Jahmyr Gibbs", team="DET")]
    payload = dict(bookmakers=[book("kalshi", 0, 0, name="Over"), book("fanduel", -115, -105, name="Over")])
    assert [r["book"] for r in props.normalize(payload, people)] == ["Fanduel"]


def test_saved_quotes_from_other_books_are_not_read(monkeypatch):
    at = datetime(2026, 11, 26, 7, 34, tzinfo=timezone.utc)
    rows = [dict(id=i, source=source, captured_at=at, payload=dict(player_id="g", stat="anytime_td", book=name,
                                                                    over_price=price))
            for i, (name, source, price) in enumerate([("Circa Sports", "odds_api", 205), ("DraftKings", "odds_api", -250),
                                                       ("BetRivers", "odds_api", -240), ("Fanatics", "odds_api", -260),
                                                       ("My local", "manual", -230)])]

    class Conn:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def execute(self, *a): return rows
    monkeypatch.setattr(simlab_leans.store, "connect", lambda: Conn())
    assert [q["book"] for q in simlab_leans.prop_quotes("x")] == ["DraftKings", "Fanatics", "My local"]


def test_game_line_request_and_import_use_only_allowed_books(monkeypatch):
    seen = {}
    monkeypatch.setattr(simlab_market, "_request", lambda path, params: seen.update(params) or ([], {}, None))
    simlab_market._fetch()
    assert seen["bookmakers"] == books.REQUEST
    now = datetime.now(timezone.utc)
    games = pd.DataFrame([dict(game_id="2099_08_ARI_DAL", season=2099, week=8, home_team="DAL", away_team="ARI",
                               gameday="2099-11-01", gametime="13:00", game_type="REG")])
    markets = lambda price: [dict(key="h2h", outcomes=[dict(name="Dallas Cowboys", price=price),
                                                       dict(name="Arizona Cardinals", price=150)])]
    event = dict(id="e", home_team="Dallas Cowboys", away_team="Arizona Cardinals", commence_time="2099-11-01T17:00:00Z",
                 bookmakers=[dict(key="betrivers", markets=markets(-170)), dict(key="betmgm", markets=markets(-175)),
                             dict(key="kalshi", markets=markets(0))])
    rows, _ = simlab_market_data.normalize([event], games, now)
    assert {r["book"] for r in rows} == {"betmgm"}
