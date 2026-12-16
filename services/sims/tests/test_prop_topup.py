"""Midweek player-line top-up: games the books had not priced at the first sim get their props later."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
from zoneinfo import ZoneInfo
import pandas as pd
import pytest
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from src import official_props, official_public, prop_topup as topup, simlab, simlab_prop_market, workflow_settings

NOW = datetime.now(timezone.utc)


@pytest.fixture
def sandbox(monkeypatch):
    if not os.getenv("DATABASE_URL") or os.getenv("REPLIT_DEPLOYMENT") == "1":
        pytest.skip("Development-only session-local database test")
    conn = psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
    try:
        conn.execute("CREATE TEMP TABLE ledger_public_versions(id bigserial PRIMARY KEY,game_id text,"
                     "published_at timestamptz DEFAULT clock_timestamp(),payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_settings(name text PRIMARY KEY,payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_prop_quotes(id bigserial PRIMARY KEY,game_id text,"
                     "captured_at timestamptz DEFAULT clock_timestamp(),source text,payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_workflow_jobs(id bigserial PRIMARY KEY,result jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_market_quotes(id bigserial PRIMARY KEY,game_id text,event_id text,"
                     "pulled_at timestamptz DEFAULT now(),book text,side text,price numeric,pull_id text,"
                     "market text,number numeric,source_updated_at timestamptz)")
        conn.execute("CREATE TEMP TABLE ledger_market_pulls(id text PRIMARY KEY,pulled_at timestamptz,reason text,"
                     "status text,payload jsonb)")
        @contextmanager
        def connect():
            with conn.transaction():
                yield conn
        monkeypatch.setattr(topup.store, "connect", connect)
        monkeypatch.setattr(official_public, "enrich", lambda p, *a, **k: dict(p))
        monkeypatch.setattr(workflow_settings, "load", lambda: workflow_settings.defaults())
        monkeypatch.setattr(simlab, "roster", lambda bundle, team: pd.DataFrame([dict(player_id="p-"+team, player_name=team)]))
        monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "true")
        yield conn
    finally:
        conn.rollback()
        conn.close()


def game(gid, days):
    local = (NOW+timedelta(days=days)).astimezone(ZoneInfo("America/New_York"))
    home, away = gid.split("_")[1], gid.split("_")[0]
    return dict(game_id=gid, season=2026, week=14, home_team=home, away_team=away,
                gameday=local.date().isoformat(), gametime=local.strftime("%H:%M"))


def bundle(*games):
    frame = pd.DataFrame(list(games))
    return dict(fixtures=frame, schedules=frame, season=2026, week=14)


def quote(conn, gid, stat, player="p1", line=50.5, over=-110, under=-110, book="DraftKings"):
    conn.execute("INSERT INTO ledger_prop_quotes(game_id,source,payload) VALUES(%s,'odds_api',%s)",
                 (gid, Jsonb(dict(player_id=player, player_name="Runner", stat=stat, line=line, book=book,
                                  over_price=over, under_price=under))))


def published(conn, g, props=()):
    """A first publication of a saved sim whose runner clears 50.5 rushing yards 70% of the time."""
    from src.prediction_log import kickoff_time
    result = dict(simmed_at="2026-12-08T18:00:00+00:00",
                  players=[dict(player_id="p1", player_name="Runner", team=g["home_team"], position="RB",
                                depth_rank=1, projected_snap_share=.7)],
                  lean_distributions=dict(players={"p1": {"rushing_yards": dict(values=[30, 70], counts=[30, 70])}}))
    job = conn.execute("INSERT INTO ledger_workflow_jobs(result) VALUES(%s) RETURNING id",
                       (Jsonb(dict(official=result)),)).fetchone()["id"]
    ko = kickoff_time(pd.Series(g)).isoformat()
    line = dict(spread=-3.0, total=44.5, timestamp=NOW.isoformat())
    conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)", (g["game_id"], Jsonb(dict(
        game_id=g["game_id"], season=2026, week=14, home_team=g["home_team"], away_team=g["away_team"], kickoff=ko,
        simulated_at=result["simmed_at"], published_at=NOW.isoformat(), source_job_id=job, props=list(props),
        summary=dict(projected_margin=4.0, projected_total=46.0, win_probability_home=.6),
        published_line=line, first_line=line, conditions={},
        pick_contract={k: dict(side=s, line=l, price=-110, entered_at=NOW.isoformat(),
                               first=dict(side=s, line=l, price=-110, entered_at=NOW.isoformat()))
                       for k, s, l in (("spread", g["home_team"], -3.0), ("total", "Over", 44.5), ("winner", g["home_team"], None))}))))
    conn.execute("INSERT INTO ledger_market_quotes(game_id,event_id) VALUES(%s,%s)", (g["game_id"], "ev"+g["game_id"]))
    return job


def test_waiting_lists_only_games_without_core_lines(sandbox):
    a, b, started = game("ATL_CLE", 4), game("KC_CIN", 4), game("MIN_NE", -1)
    quote(sandbox, "ATL_CLE", "anytime_td")          # TD prices alone do not make a game pickable
    for stat in topup.CORE:
        quote(sandbox, "KC_CIN", stat)
    quote(sandbox, "ATL_CLE", "receptions", book="Bovada")  # not an allowed book
    rows = topup.waiting(bundle(a, b, started), 2026, 14)
    assert [r["game_id"] for r in rows] == ["ATL_CLE"] and set(rows[0]["missing"]) == set(topup.CORE)
    # The picker carries the list so the page can say why a game is not offered.
    assert [r["game_id"] for r in official_props.picks(bundle(a, b, started), 2026, 14)["waiting"]] == ["ATL_CLE"]


def test_republish_adds_props_and_keeps_the_picks(sandbox):
    g = game("ATL_CLE", 4)
    published(sandbox, g)
    b = bundle(g)
    assert topup.republish(b, "ATL_CLE") is False     # nothing new saved: no new version
    quote(sandbox, "ATL_CLE", "rushing_yards")
    assert topup.republish(b, "ATL_CLE") is True
    rows = sandbox.execute("SELECT payload FROM ledger_public_versions ORDER BY id").fetchall()
    first, last = rows[0]["payload"], rows[-1]["payload"]
    assert len(rows) == 2 and last["props_only"] and last["quote_only"]
    over = next(p for p in last["props"] if p["side"] == "over")
    assert over["stat"] == "rushing_yards" and over["role"] == "Starter" and over["probability"] == pytest.approx(.7)
    assert last["simulated_at"] == first["simulated_at"] and last["source_job_id"] == first["source_job_id"]
    assert {k: (v["side"], v["line"]) for k, v in last["pick_contract"].items()} == \
           {k: (v["side"], v["line"]) for k, v in first["pick_contract"].items()}
    # The new play is now offered in the picker, and a second pass writes nothing.
    assert [c["stat"] for c in official_props.picks(b, 2026, 14)["candidates"]] == ["rushing_yards"]
    assert topup.republish(b, "ATL_CLE") is False


def test_run_pulls_missing_games_on_a_gap_and_publishes_new_core_lines(sandbox, monkeypatch):
    a, done = game("ATL_CLE", 4), game("KC_CIN", 4)
    published(sandbox, a); published(sandbox, done)
    for stat in topup.CORE:
        quote(sandbox, "KC_CIN", stat)
    calls = []
    def refresh(g, players, *, stage, markets=None):
        calls.append((g.game_id, stage))
        if len(calls) == 2:   # the books post the game on the second look
            quote(sandbox, g.game_id, "rushing_yards")
            return dict(quotes=1)
        return dict(quotes=0)
    monkeypatch.setattr(simlab_prop_market, "refresh", refresh)
    b = bundle(a, done)
    first = topup.run(b, NOW, force=True)
    assert calls == [("ATL_CLE", "topup")] and "published" not in first   # the covered game is never pulled
    assert topup.run(b, NOW+timedelta(hours=1), force=True) is None        # inside the gap: no paid request
    second = topup.run(b, NOW+timedelta(hours=7), force=True)
    assert len(calls) == 2 and second["published"] is True and second["markets_added"] == ["rushing_yards"]
    assert sandbox.execute("SELECT payload->'attempts' AS n FROM ledger_settings WHERE name='prop-topup:ATL_CLE'").fetchone()["n"] == 2


def test_run_waits_when_a_sim_just_pulled_the_game_and_stops_before_the_update_run(sandbox, monkeypatch):
    a, soon = game("ATL_CLE", 4), game("TB_BAL", .9)
    published(sandbox, a); published(sandbox, soon)
    sandbox.execute("INSERT INTO ledger_market_pulls VALUES('x',%s,'player_props','success',%s)",
                    (NOW-timedelta(hours=2), Jsonb(dict(id="evATL_CLE"))))
    monkeypatch.setattr(simlab_prop_market, "refresh", lambda *a, **k: pytest.fail("no pull expected"))
    # ATL @ CLE was pulled two hours ago; TB @ BAL is inside its evening-before update window.
    assert topup.run(bundle(a, soon), NOW, force=True) is None
