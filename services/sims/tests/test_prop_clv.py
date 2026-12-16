"""Closing line value for official props: the measure, the once-only save and the narrowed closing pull."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
import pandas as pd
import pytest
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from src import prop_clv

KO = datetime(2026, 11, 29, 18, 0, tzinfo=timezone.utc)


def quote(book, line, over, under, minutes=10, pid="7", stat="rushing_yards"):
    return dict(player_id=pid, stat=stat, book=book, line=line, over_price=over, under_price=under,
                captured_at=KO-timedelta(minutes=minutes))


def pick(side="over", line=50.5, price=-110):
    return dict(game_id="G1", player_id="7", stat="rushing_yards", side=side, line=line, price=price,
                kickoff=KO.isoformat())


def test_line_moving_our_way_beats_the_close():
    got = prop_clv.measure(pick(), [quote("DraftKings", 53.5, -110, -110), quote("FanDuel", 52.5, -115, -105),
                                    quote("BetMGM", 53.5, -110, -110)], KO)
    assert got["closing_line"] == 53.5 and got["clv_line"] == 3 and got["beat_close"] == 1
    assert got["clv_ev"] is None and got["closing_books"] == 3 and got["closing_minutes"] == 10
    under = prop_clv.measure(pick("under"), [quote("DraftKings", 53.5, -110, -110)], KO)
    assert under["clv_line"] == -3 and under["beat_close"] == -1


def test_same_line_is_judged_on_price_against_the_no_vig_close():
    got = prop_clv.measure(pick(price=-110), [quote("DraftKings", 50.5, -140, 110)], KO)
    fair = (140/240)/(140/240+100/210)
    assert got["clv_line"] == 0 and got["beat_close"] == 1
    assert got["closing_fair"] == round(fair, 4) and got["clv_ev"] == round(fair*(1+100/110)-1, 4)
    flat = prop_clv.measure(pick(price=-110), [quote("DraftKings", 50.5, -110, -110)], KO)
    assert flat["beat_close"] == 0 and flat["clv_ev"] == round(.5*(1+100/110)-1, 4)   # no move: the vig is the cost
    assert prop_clv.measure(pick(price=-110), [quote("DraftKings", 50.5, 105, -125)], KO)["beat_close"] == -1


def test_only_the_newest_price_per_book_and_the_same_player_and_stat_count():
    got = prop_clv.measure(pick(), [quote("DraftKings", 48.5, -110, -110, minutes=200),
                                    quote("DraftKings", 51.5, -110, -110, minutes=12),
                                    quote("DraftKings", 99.5, -110, -110, pid="8"),
                                    quote("DraftKings", 9.5, -110, -110, stat="receptions")], KO)
    assert got["closing_line"] == 51.5 and got["closing_books"] == 1 and got["closing_minutes"] == 12
    assert prop_clv.measure(pick(), [], KO) == dict.fromkeys(prop_clv.FIELDS)


def test_summary_counts_and_averages():
    rows = [dict(beat_close=1, clv_line=1.0, clv_ev=None), dict(beat_close=-1, clv_line=-2.0, clv_ev=None),
            dict(beat_close=0, clv_line=0, clv_ev=-.04), dict(beat_close=None)]
    assert prop_clv.summary(rows) == dict(price=None, props=3, beat=1, lost=1, same=1, line=-1/3, ev=-.04, priced=1)


def test_same_line_is_judged_against_the_best_closing_price_not_the_average():
    # We took -105 at the best book. At the close one book is still -105 and another -125: nothing moved.
    got = prop_clv.measure(pick(price=-105), [quote("DraftKings", 50.5, -105, -115), quote("FanDuel", 50.5, -125, 105)], KO)
    assert got["beat_close"] == 0 and got["clv_price"] == 0
    worse = prop_clv.measure(pick(price=-105), [quote("DraftKings", 50.5, -120, 100), quote("FanDuel", 50.5, -125, 105)], KO)
    assert worse["beat_close"] == 1 and worse["clv_price"] == round(120/220-105/205, 4)


def test_anytime_td_has_one_side_so_it_is_judged_on_price_alone():
    td = dict(game_id="G1", player_id="7", stat="anytime_td", side="over", line=.5, price=150, kickoff=KO.isoformat())
    quotes = [dict(quote("DraftKings", .5, 120, None, stat="anytime_td")), dict(quote("FanDuel", .5, 135, None, stat="anytime_td"))]
    got = prop_clv.measure(td, quotes, KO)
    assert got["beat_close"] == 1 and got["clv_price"] == round(100/235-100/250, 4) and got["clv_ev"] is None
    assert got["closing_line"] == .5 and got["clv_line"] == 0 and got["closing_books"] == 2
    two_sided = prop_clv.measure(td, [quote("Kalshi", .5, 140, -160, stat="anytime_td")], KO)
    assert two_sided["closing_fair"] is not None and two_sided["clv_ev"] is not None


@pytest.fixture
def sandbox(monkeypatch):
    if not os.getenv("DATABASE_URL") or os.getenv("REPLIT_DEPLOYMENT") == "1":
        pytest.skip("Development-only session-local database test")
    conn = psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
    try:
        conn.execute("CREATE TEMP TABLE ledger_settings(name text PRIMARY KEY,payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_public_versions(id bigserial PRIMARY KEY,game_id text,payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_prop_quotes(id bigserial PRIMARY KEY,game_id text,"
                     "captured_at timestamptz,source text,payload jsonb)")
        @contextmanager
        def connect():
            with conn.transaction():
                yield conn
        monkeypatch.setattr(prop_clv.store, "connect", connect)
        yield conn
    finally:
        conn.rollback()
        conn.close()


def official(conn, kickoff, gid="G1"):
    conn.execute("INSERT INTO ledger_settings VALUES(%s,%s)", (f"official-props:2026:13:hand:{gid}", Jsonb(dict(rows=[
        dict(pick(), game_id=gid, kickoff=kickoff.isoformat())]))))


def test_measured_once_after_kickoff_from_prices_before_it_and_attached_to_the_record(sandbox):
    now = datetime.now(timezone.utc)
    kickoff = now-timedelta(minutes=5)
    official(sandbox, kickoff)
    def add(minutes_before, line, book="DraftKings", source="odds_api"):
        sandbox.execute("INSERT INTO ledger_prop_quotes(game_id,captured_at,source,payload) VALUES('G1',%s,%s,%s)",
                        (kickoff-timedelta(minutes=minutes_before), source,
                         Jsonb(dict(player_id="7", stat="rushing_yards", book=book, line=line, over_price=-110, under_price=-110))))
    add(300, 40.5)            # too old to be a closing price
    add(15, 52.5)
    add(15, 60.5, book="Caesars")   # not an allowed book
    add(-2, 70.5)             # after kickoff: never read
    assert prop_clv.run(None, now) == dict(pulled=[], measured=["G1"])
    key = "G1|7|rushing_yards|over"
    assert prop_clv.saved(sandbox, "G1")[key]["closing_line"] == 52.5
    add(1, 44.5)              # a later write cannot change a measured game
    assert prop_clv.run(None, now) == dict(pulled=[], measured=[])
    row = prop_clv.attach(sandbox, "G1", [dict(pick(), result="W")])[0]
    assert row["clv_line"] == 2 and row["beat_close"] == 1 and row["result"] == "W"
    assert prop_clv.attach(sandbox, "G2", [dict(pick(), game_id="G2")])[0].get("clv_line") is None


def test_closing_pull_runs_once_in_its_window_for_the_props_markets_only(sandbox, monkeypatch):
    now = datetime.now(timezone.utc)
    official(sandbox, now+timedelta(minutes=15))
    official(sandbox, now+timedelta(minutes=90), gid="G2")
    calls = []
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "true")
    monkeypatch.setattr(prop_clv, "_pull", lambda bundle, gid, rows: calls.append(gid) or dict(quotes=4))
    bundle = dict(fixtures=pd.DataFrame(dict(game_id=["G1", "G2"])))
    assert prop_clv.run(bundle, now)["pulled"] == ["G1"]
    assert prop_clv.run(bundle, now)["pulled"] == [] and calls == ["G1"]
    monkeypatch.setenv("PROP_CLOSING_PULL", "off")
    assert prop_clv.run(bundle, now+timedelta(minutes=75))["pulled"] == []


def test_closing_pull_asks_for_only_the_markets_in_play(monkeypatch):
    from src import simlab, simlab_prop_market
    seen = {}
    game = pd.Series(dict(game_id="G1", home_team="KC", away_team="DEN"))
    monkeypatch.setattr(simlab, "fixture", lambda bundle, gid: game)
    monkeypatch.setattr(simlab, "roster", lambda bundle, team: pd.DataFrame([dict(player_id="7", player_name="P7")]))
    monkeypatch.setattr(simlab_prop_market, "refresh", lambda g, players, **kw: seen.update(kw, players=len(players)) or "ok")
    assert prop_clv._pull({}, "G1", [pick(), dict(pick(), stat="receptions")]) == "ok"
    assert seen == dict(stage="closing", markets=["player_receptions", "player_rush_yds"], players=2)
