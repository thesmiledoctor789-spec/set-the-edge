"""The weekly top 10 anytime TD plays: the rules, the slate fill and the record."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
import pandas as pd
import pytest
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from src import official_tds as tds, official_public, prop_clv

NOW = datetime.now(timezone.utc)


def play(pid, chance, price, team="KC", gid="G1", role="Starter", stat="anytime_td", book="DraftKings"):
    return dict(game_id=gid, player_id=pid, player_name=f"P{pid}", team=team, stat=stat, side="over", line=.5,
                price=price, book=book, probability=chance, role=role, season=2026, week=13,
                kickoff=(NOW+timedelta(hours=5)).isoformat())


def snapshot(rows, gid="G1", hours=5):
    return dict(payload=dict(game_id=gid, season=2026, week=13, kickoff=(NOW+timedelta(hours=hours)).isoformat(), props=rows))


def test_rules_cut_longshots_big_gaps_backups_and_losing_prices():
    rows = [play("1", .50, 120),            # costs 45.5%: gap 4.5 points, return +10%
            play("2", .20, 600, team="A"),  # longshot: under 25%
            play("3", .60, 150, team="B"),  # 20 points above the price: news, not an edge
            play("4", .45, 100, team="C"),  # loses money at the price
            play("5", .50, 120, team="D", role="Backup"),
            play("6", .40, 200, team="E", stat="two_plus_td"),
            play("7", .30, 280, team="F")]  # costs 26.3%: return +14%
    got = tds.eligible([snapshot(rows)], NOW)
    assert [p["player_id"] for p in got] == ["7", "1"]
    assert got[1]["cost"] == round(100/220, 4) and got[1]["gap"] == round(.5-100/220, 4) and got[1]["ev"] == round(.5*2.2-1, 4)
    assert tds.eligible([snapshot(rows, hours=-1)], NOW) == []   # started games are never picked


def test_kalshi_fee_is_part_of_the_price():
    assert tds.measure(play("1", .5, 120, book="Kalshi"))[0] > tds.measure(play("1", .5, 120))[0]


def test_one_play_per_player_and_per_team_and_never_one_already_official():
    rows = [play("1", .50, 130), play("2", .45, 150), play("3", .40, 180, team="DEN"), play("4", .35, 220, team="LV")]
    chosen, short = tds.selection([snapshot(rows)], 3, NOW)
    assert [p["player_id"] for p in chosen] == ["1", "3", "4"] and short == 0   # P2 is skipped: his teammate P1 returns more
    chosen, short = tds.selection([snapshot(rows)], 3, NOW, official=[dict(player_id="3", team="DEN")])
    assert [p["player_id"] for p in chosen] == ["1", "4"] and short == 1


@pytest.fixture
def sandbox(monkeypatch):
    if not os.getenv("DATABASE_URL") or os.getenv("REPLIT_DEPLOYMENT") == "1":
        pytest.skip("Development-only session-local database test")
    conn = psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
    try:
        conn.execute("CREATE TEMP TABLE ledger_public_versions(id bigserial PRIMARY KEY,game_id text,"
                     "published_at timestamptz DEFAULT clock_timestamp(),payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_settings(name text PRIMARY KEY,payload jsonb)")
        @contextmanager
        def connect():
            with conn.transaction():
                yield conn
        monkeypatch.setattr(tds.store, "connect", connect)
        monkeypatch.setattr(official_public, "enrich", lambda p, *a, **k: dict(p))
        yield conn
    finally:
        conn.rollback()
        conn.close()


def test_slate_publishes_once_a_day_before_kickoff_and_respects_the_weekly_ten(sandbox, monkeypatch):
    from src import prediction_log
    monkeypatch.setattr(prediction_log, "kickoff_time", lambda game: NOW+timedelta(hours=23))
    monkeypatch.setattr(tds, "pull_prices", lambda *a, **k: {})        # no paid pull in tests
    monkeypatch.setattr(tds, "saved_prices", lambda game_ids: {})      # keep the published prices
    rows = [play(str(i), .40, 180, team=f"T{i}") for i in range(12)]
    for row in rows:
        row["kickoff"] = (NOW+timedelta(hours=23)).isoformat()
    sandbox.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES('G1',%s)",
                    (Jsonb(dict(game_id="G1", season=2026, week=13, kickoff=(NOW+timedelta(hours=23)).isoformat(), props=rows)),))
    bundle = dict(season=2026, week=13, schedules=pd.DataFrame([dict(
        game_id="G1", season=2026, week=13, home_team="KC", away_team="DEN")]))
    tds.due(bundle)
    saved = tds.official_rows(sandbox, 2026, 13)
    assert len(saved) == 10 and len({p["team"] for p in saved}) == 10
    tds.due(bundle)                                           # a second pass publishes nothing more
    assert len(tds.official_rows(sandbox, 2026, 13)) == 10
    assert len(tds.frozen_rows(sandbox, dict(season=2026, week=13, game_id="G1"))) == 10
    assert prop_clv._official(sandbox)["G1"][0]["stat"] == "anytime_td"   # closing prices are tracked for them too


def test_lead_is_a_day():
    assert tds.LEAD == timedelta(hours=24)


def quote(pid, price, book, at, stat="anytime_td"):
    return dict(player_id=pid, stat=stat, over_price=price, under_price=None, book=book, timestamp=at.isoformat())


def test_best_prices_take_the_cheapest_fresh_book_and_drop_stale_ones():
    old, new = NOW-timedelta(hours=10), NOW
    got = tds.best_prices([quote("1", 150, "DraftKings", old), quote("1", 200, "FanDuel", new),
                           quote("1", 180, "BetMGM", new), quote("2", 400, "DraftKings", old),
                           quote("3", 300, "FanDuel", new, stat="two_plus_td")])
    assert set(got) == {"1"} and got["1"]["book"] == "FanDuel"    # DK +150 is stale; P2 only has a stale price
    assert tds.best_prices([quote("3", 300, "FanDuel", new, stat="two_plus_td")]) is None


def test_fresh_prices_replace_the_published_ones_and_unpriced_players_drop():
    rows = [play("1", .40, 160, team="A"), play("2", .40, 200, team="B")]
    fresh = {"G1": {"1": quote("1", 190, "FanDuel", NOW)}}
    got = tds.eligible([snapshot(rows)], NOW, fresh)
    assert [p["player_id"] for p in got] == ["1"]                 # P2 has no fresh price: left out
    assert got[0]["price"] == 190 and got[0]["book"] == "FanDuel"
    assert got[0]["ev"] == pytest.approx(.40*2.9-1, abs=1e-3)
    kept = tds.eligible([snapshot(rows)], NOW, {})               # no pull for the game: published prices stand
    assert {p["player_id"] for p in kept} == {"1", "2"}


def test_candidates_carry_the_rules_they_break():
    rows = [play("1", .50, 120), play("2", .20, 600, team="A"), play("3", .60, 150, team="B"), play("4", .45, 100, team="C")]
    got = {p["player_id"]: p["breaks"] for p in tds.priced([snapshot(rows)], NOW)}
    assert got["1"] == [] and "longshot" in got["2"][0] and "points above" in got["3"][0]
    assert got["4"] == ["no expected return at the price"]


def test_hand_picks_publish_early_count_toward_ten_and_shrink_the_auto_fill(sandbox, monkeypatch):
    from src import prediction_log
    monkeypatch.setattr(prediction_log, "kickoff_time", lambda game: NOW+timedelta(hours=48))
    monkeypatch.setattr(tds, "pull_prices", lambda *a, **k: {})
    monkeypatch.setattr(tds, "saved_prices", lambda game_ids: {})
    rows = [play(str(i), .40, 180, team=f"T{i}") for i in range(12)] + [play("99", .20, 600, team="T0")]
    for row in rows:
        row["kickoff"] = (NOW+timedelta(hours=48)).isoformat()
    sandbox.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES('G1',%s)",
                    (Jsonb(dict(game_id="G1", season=2026, week=13, kickoff=(NOW+timedelta(hours=48)).isoformat(), props=rows)),))
    bundle = dict(season=2026, week=13, schedules=pd.DataFrame([dict(
        game_id="G1", season=2026, week=13, home_team="KC", away_team="DEN")]))
    view = tds.picks(bundle, 2026, 13)
    assert view["remaining"] == 10 and len(view["candidates"]) == 13      # longshots are offered, flagged
    long = next(c for c in view["candidates"] if c["player_id"] == "99")
    assert long["breaks"] and long["key"] == "G1|99|anytime_td"
    # Two days out: the auto fill is not due, but a hand pick publishes now, longshot and same team allowed.
    tds.publish_picks(bundle, 2026, 13, [long["key"], "G1|0|anytime_td"])
    with pytest.raises(ValueError, match="already has"):
        tds.publish_picks(bundle, 2026, 13, ["G1|0|anytime_td"])
    view = tds.picks(bundle, 2026, 13)
    assert view["remaining"] == 8 and {p["picked"] for p in view["official"]} == {"hand"}
    assert tds.slates(bundle, 2026, 13)["slates"][0]["open_slots"] == 8
    with pytest.raises(ValueError, match="capped"):
        tds.publish_picks(bundle, 2026, 13, [f"G1|{i}|anytime_td" for i in range(1, 10)])
    tds.withdraw(bundle, 2026, 13, [long["key"]])
    assert tds.picks(bundle, 2026, 13)["remaining"] == 9
    assert len(tds.frozen_rows(sandbox, dict(season=2026, week=13, game_id="G1"))) == 1
    # The automatic fill a day out takes only the open slots and skips the hand-picked team.
    monkeypatch.setattr(prediction_log, "kickoff_time", lambda game: NOW+timedelta(hours=23))
    for r in rows:
        r["kickoff"] = (NOW+timedelta(hours=23)).isoformat()
    sandbox.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES('G1',%s)",
                    (Jsonb(dict(game_id="G1", season=2026, week=13, kickoff=(NOW+timedelta(hours=23)).isoformat(), props=rows)),))
    tds.due(bundle)
    saved = tds.official_rows(sandbox, 2026, 13)
    assert len(saved) == 10 and sum(p["team"] == "T0" for p in saved) == 1
    assert sum(p["picked"] == "auto" for p in saved) == 9
