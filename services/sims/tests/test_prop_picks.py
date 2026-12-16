"""Hand-picked official props: weekly 10+10 cap, per-game kickoff, automatic fill of open slots."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
import pandas as pd
import pytest
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from src import official_props as props, official_public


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
        monkeypatch.setattr(props.store, "connect", connect)
        monkeypatch.setattr(official_public, "enrich", lambda p, *a, **k: dict(p))
        yield conn
    finally:
        conn.rollback()
        conn.close()


NOW = datetime.now(timezone.utc)


def prop(gid, pid, role, edge, stat="rushing_yards", side="over"):
    return dict(game_id=gid, player_id=pid, player_name=f"P{pid}", stat=stat, side=side, line=50.5,
                price=-110, probability_edge=edge, role=role, season=2026, week=10)


def seed(conn, games):
    """games: {game_id: (hours_to_kickoff, [props])}"""
    for gid, (hours, rows) in games.items():
        for row in rows:  # real prop rows carry their game's kickoff
            row.setdefault("kickoff", (NOW+timedelta(hours=hours)).isoformat())
        conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",
                     (gid, Jsonb(dict(game_id=gid, season=2026, week=10,
                                      kickoff=(NOW+timedelta(hours=hours)).isoformat(), props=rows))))
    return dict(schedules=pd.DataFrame([dict(game_id=g, season=2026, week=10) for g in games]))


def test_pick_publish_and_caps(sandbox):
    starters = [prop("a", i, "Starter", .2-i/100) for i in range(12)]
    backups = [prop("a", 100+i, "Backup", .2-i/100) for i in range(3)]
    b = seed(sandbox, {"a": (5, starters+backups), "late": (-1, [prop("late", 900, "Starter", .9)])})
    view = props.picks(b, 2026, 10)
    assert view["remaining"] == {"Starter": 10, "Backup": 0} and view["roles"] == ["Starter"]
    # A started game offers nothing, backups are not offered; every candidate carries its key.
    assert {c["game_id"] for c in view["candidates"]} == {"a"} and len(view["candidates"]) == 12
    keys = [c["key"] for c in view["candidates"] if c["role"] == "Starter"]
    with pytest.raises(ValueError, match="no longer picked"):
        props.publish_picks(b, 2026, 10, keys[:4]+[props.prop_key(backups[0])])
    assert props.publish_picks(b, 2026, 10, keys[:5])["published"] == 5
    after = props.picks(b, 2026, 10)
    assert after["remaining"] == {"Starter": 5, "Backup": 0}
    assert sum(c["official"] for c in after["candidates"]) == 5
    assert all(p["picked"] == "hand" for p in after["official"])
    with pytest.raises(ValueError, match="already official"):
        props.publish_picks(b, 2026, 10, keys[:1])
    with pytest.raises(ValueError, match="capped at 10"):
        props.publish_picks(b, 2026, 10, keys[5:11])
    with pytest.raises(ValueError, match="no longer available"):
        props.publish_picks(b, 2026, 10, ["late|900|rushing_yards|over"])
    # Nothing partial was written by the refused requests.
    assert props.picks(b, 2026, 10)["remaining"] == {"Starter": 5, "Backup": 0}
    # The public game snapshot now exposes them through the frozen rows.
    assert len(props.frozen_rows(sandbox, dict(season=2026, week=10, game_id="a"))) == 5


def test_automatic_fill_only_uses_open_slots_and_skips_hand_picks(sandbox):
    rows = [prop("a", i, "Starter", .3-i/100) for i in range(6)] + [prop("a", 50+i, "Backup", .3-i/100) for i in range(6)]
    b = seed(sandbox, {"a": (5, rows)})
    hand = [props.prop_key(rows[0]), props.prop_key(rows[1])]
    props.publish_picks(b, 2026, 10, hand)
    official = props.official_rows(sandbox, 2026, 10)
    slate = dict(starter_slots=3, backup_slots=3, game_ids=["a"])
    slots = props.open_slots(slate, official)
    assert slots == dict(starter_slots=1, backup_slots=0)          # backups are no longer picked
    _, snapshots = props._week_snapshots(sandbox, b, 2026, 10)
    chosen, short = props.selection(snapshots, dict(slate, **slots), NOW, {props.prop_key(p) for p in official})
    assert [p["player_id"] for p in chosen if p["role"] == "Starter"] == [2]
    assert not [p for p in chosen if p["role"] == "Backup"] and short == {"Starter": 0, "Backup": 0}


def test_weekly_cap_limits_the_automatic_fill(sandbox):
    official = [dict(role="Starter", picked="hand", game_id="x") for _ in range(9)]
    assert props.open_slots(dict(starter_slots=8, backup_slots=8, game_ids=["a"]), official) == dict(starter_slots=1, backup_slots=0)


def test_remove_before_kickoff_frees_the_slot_and_keeps_an_audit_trail(sandbox):
    rows = [prop("a", i, "Starter", .2-i/100) for i in range(3)]
    b = seed(sandbox, {"a": (5, rows)})
    keys = [props.prop_key(p) for p in rows]
    props.publish_picks(b, 2026, 10, keys)
    assert props.picks(b, 2026, 10)["remaining"]["Starter"] == 7
    assert props.withdraw(b, 2026, 10, keys[:2])["removed"] == 2
    view = props.picks(b, 2026, 10)
    assert view["remaining"]["Starter"] == 9 and [p["key"] for p in view["official"]] == keys[2:]
    assert all(not p["started"] for p in view["official"])
    # Removed props are candidates again and stay on record as withdrawn, not official.
    assert sum(not c["official"] for c in view["candidates"]) == 2
    saved = sandbox.execute("SELECT payload FROM ledger_settings").fetchone()["payload"]
    assert len(saved["withdrawn"]) == 2 and all(p["withdrawn_at"] for p in saved["withdrawn"])
    assert len(props.frozen_rows(sandbox, dict(season=2026, week=10, game_id="a"))) == 1
    with pytest.raises(ValueError, match="no longer official"):
        props.withdraw(b, 2026, 10, keys[:1])


def test_a_prop_cannot_be_removed_after_kickoff(sandbox):
    row = prop("a", 1, "Starter", .2)
    b = seed(sandbox, {"a": (5, [row])})
    props.publish_picks(b, 2026, 10, [props.prop_key(row)])
    # Kickoff passes.
    sandbox.execute("UPDATE ledger_settings SET payload=jsonb_set(payload,'{rows,0,kickoff}',%s)",
                    (Jsonb((NOW-timedelta(minutes=1)).isoformat()),))
    with pytest.raises(ValueError, match="kicked off"):
        props.withdraw(b, 2026, 10, [props.prop_key(row)])
    assert len(props.frozen_rows(sandbox, dict(season=2026, week=10, game_id="a"))) == 1
    assert props.picks(b, 2026, 10)["official"][0]["started"] is True


def test_automatic_fill_skips_players_who_look_out_or_limited(sandbox):
    """A 50-point 'edge' on an Under is a hurt player, not an edge."""
    hurt = dict(prop("a", 1, "Starter", .597, "receptions", "under"), kickoff=(NOW+timedelta(hours=5)).isoformat())
    idle = prop("a", 2, "Starter", .12)   # normal edge, but projected for almost no snaps
    fine = prop("a", 3, "Starter", .11)
    b = seed(sandbox, {"a": (5, [hurt, idle, fine])})
    sandbox.execute("UPDATE ledger_public_versions SET payload=payload||%s",
                    (Jsonb(dict(players=[dict(player_id=2, projected_snap_share=.1), dict(player_id=3, projected_snap_share=.8)])),))
    _, snapshots = props._week_snapshots(sandbox, b, 2026, 10)
    chosen, short = props.selection(snapshots, dict(starter_slots=3, backup_slots=0), NOW)
    assert [p["player_id"] for p in chosen] == [3] and short["Starter"] == 2
    # Hand-picking still lists them, flagged, so the owner decides.
    flags = {c["player_id"]: c["suspect"] for c in props.picks(b, 2026, 10)["candidates"]}
    assert flags == {1: True, 2: True, 3: False}


def test_did_not_play_is_void_not_a_win(sandbox):
    from src.props_report import settle, summarize
    game = dict(home_score=24, away_score=17)
    under = dict(prop("a", "7", "Starter", .5, "receptions", "under"), team="NE", line=3.5)
    played = dict(prop("a", "8", "Starter", .1, "receptions", "over"), team="NE", line=3.5)
    finals = {"8": dict(receptions=5, team="NE")}
    out = settle([under, played], finals, game)
    assert [r["result"] for r in out] == ["V", "W"]
    assert out[0]["units"] == 0 and out[0]["risk"] == 0 and "Did not play" in out[0]["settlement_note"]
    record = summarize(out)
    assert (record["w"], record["l"], record["p"], record["pending"]) == (1, 0, 0, 0)
    # Until his team's stats have arrived, or before the game is final, it stays pending.
    assert settle([under], {}, game)[0]["result"] == ""
    assert settle([under], {"9": dict(receptions=2, team="DET")}, game)[0]["result"] == ""
    assert settle([under], finals, dict(home_score=None, away_score=None))[0]["result"] == ""
    # Stat rows saved before the team field existed never void anything.
    assert settle([under], {"8": dict(receptions=5)}, game)[0]["result"] == ""


def test_top_ten_ranks_by_expected_return_one_play_per_player(sandbox):
    """Nov 28 2026: the official plays are the week's best starter props by what a unit returns."""
    big_edge_bad_price = dict(prop("a", 1, "Starter", .12), price=-180, ev=.02)
    good_price = dict(prop("a", 2, "Starter", .08), price=+120, ev=.15)
    same_player = dict(prop("a", 2, "Starter", .07, "receptions"), price=-105, ev=.10)
    loses_money = dict(prop("a", 3, "Starter", .06), price=-250, ev=-.01)
    third = dict(prop("a", 4, "Starter", .06), price=-110, ev=.05)
    b = seed(sandbox, {"a": (5, [big_edge_bad_price, good_price, same_player, loses_money, third])})
    _, snapshots = props._week_snapshots(sandbox, b, 2026, 10)
    chosen, short = props.selection(snapshots, dict(starter_slots=5, backup_slots=0), NOW)
    assert [p["player_id"] for p in chosen] == [2, 4, 1] and short["Starter"] == 2
    assert chosen[0]["stat"] == "rushing_yards"                  # his better play, not both
    # A player with a hand-picked play this week is not picked again by the automatic fill.
    props.publish_picks(b, 2026, 10, [props.prop_key(same_player)])
    taken = {props.prop_key(p) for p in props.official_rows(sandbox, 2026, 10)}
    again, _ = props.selection(snapshots, dict(starter_slots=5, backup_slots=0), NOW, taken)
    assert [p["player_id"] for p in again] == [4, 1]
    week = [dict(game_id="a", kickoff=(NOW+timedelta(hours=5)).isoformat())]
    assert props.plan(week)[0]["starter_slots"] == 10 and props.plan(week)[0]["backup_slots"] == 0
