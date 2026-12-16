"""Market side effects use temp Postgres tables; no fake quotes escape tests."""
import copy
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from psycopg.types.json import Jsonb

from src import simlab_market as market, simlab_market_data as data, simlab_store as store
from src import simlab_market_clv as clv, simlab_market_schedule as scheduler
from src import simlab_prop_market as props


def prop_setup(bundle, db, monkeypatch):
    monkeypatch.setenv("MARKET_PLAYER_PROPS_ENABLED", "true")
    db.execute("CREATE TEMP TABLE ledger_prop_quotes(id serial,game_id text,captured_at timestamptz DEFAULT now(),"
               "source text,payload jsonb)")
    db.execute("CREATE TEMP TABLE ledger_shadow_runs(id bigint,game_id text,kickoff_at timestamptz,"
               "recorded_at timestamptz,payload jsonb)")
    db.execute("INSERT INTO ledger_market_quotes(pull_id,pulled_at,game_id,event_id,book,market,side,number,price) "
               "SELECT id,now()-interval '1 day',%s,'e','book','spreads','home',-3,-110 "
               "FROM ledger_market_pulls LIMIT 0", (bundle["fixtures"].iloc[0].game_id,))
    # Existing event identity, with a genuine past captured timestamp.
    db.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,payload) "
               "VALUES('event',now()-interval '1 day','test','success','[]')")
    db.execute("INSERT INTO ledger_market_quotes(pull_id,pulled_at,game_id,event_id,book,market,side,number,price) "
               "VALUES('event',now()-interval '1 day',%s,'e','book','spreads','home',-3,-110)",
               (bundle["fixtures"].iloc[0].game_id,))
    db.commit()
    people = [dict(player_id="p", player_name="Player Name", team="DAL")]
    payload = dict(id="e", bookmakers=[dict(key="draftkings", title="Sportsbook", markets=[
        dict(key="player_reception_yds", outcomes=[
            dict(description="Player Name", name="Over", point=49.5, price=-115),
            dict(description="Player Name", name="Under", point=49.5, price=-105)])])])
    return people, payload


def test_prop_api_quota_and_one_event_pull(bundle, db, monkeypatch):
    people, payload = prop_setup(bundle, db, monkeypatch)
    request = Mock(side_effect=[([], {"x-requests-remaining": "100"}, None),
                               (payload, {"x-requests-remaining": "96", "x-requests-last": "4"}, None)])
    monkeypatch.setattr(market, "_request", request)
    result = props.refresh(bundle["fixtures"].iloc[0], people, stage="final")
    assert result == dict(quotes=1, credits_used=4, remaining=96,
                         markets_returned=["player_reception_yds"])
    assert request.call_count == 2
    assert request.call_args_list[1].args[0].endswith("/events/e/odds/")
    asked = request.call_args_list[1].args[1]["markets"].split(",")
    assert len(asked) == 13 and "player_1st_td" not in asked and "player_last_td" not in asked  # never drawn or graded
    stored = db.execute("SELECT payload FROM ledger_prop_quotes").fetchone()["payload"]
    assert stored["player_id"] == "p" and stored["over_price"] == -115
    with pytest.raises(ValueError, match="five minutes"):
        props.refresh(bundle["fixtures"].iloc[0], people, stage="final")
    assert request.call_count == 2


def test_prop_api_low_quota_refuses_paid_request(bundle, db, monkeypatch):
    people, _ = prop_setup(bundle, db, monkeypatch)
    request = Mock(return_value=([], {"x-requests-remaining": "39"}, None))
    monkeypatch.setattr(market, "_request", request)
    with pytest.raises(ValueError, match="reserve"):
        props.refresh(bundle["fixtures"].iloc[0], people, stage="game_day")
    request.assert_called_once_with("sports/", {})
    assert db.execute("SELECT count(*) n FROM ledger_prop_quotes").fetchone()["n"] == 0


def test_prop_api_failed_import_retains_billed_quota(bundle, db, monkeypatch):
    people, payload = prop_setup(bundle, db, monkeypatch)
    payload["bookmakers"][0]["markets"][0]["outcomes"][0]["price"] = 50
    request = Mock(side_effect=[([], {"x-requests-remaining": "100"}, None),
                               (payload, {"x-requests-remaining": "96", "x-requests-last": "4"}, None)])
    monkeypatch.setattr(market, "_request", request)
    with pytest.raises(ValueError, match="American"):
        props.refresh(bundle["fixtures"].iloc[0], people, stage="final")
    assert db.execute("SELECT remaining FROM ledger_market_state").fetchone()["remaining"] == 96
    assert db.execute("SELECT count(*) n FROM ledger_prop_quotes").fetchone()["n"] == 0


def test_prop_roster_match_is_exact_and_ambiguous_names_ignored():
    payload = dict(bookmakers=[dict(key="draftkings", markets=[dict(key="player_receptions", outcomes=[
        dict(name="Over", description="Same Name", point=3.5, price=-110),
        dict(name="Under", description="Same Name", point=3.5, price=-110)])])])
    people = [dict(player_id=p, player_name="Same Name", team="DAL") for p in ("a", "b")]
    assert props.normalize(payload, people) == []


def test_prop_pull_cannot_replace_game_lines_used_for_new_lock(bundle, db, monkeypatch):
    provider(monkeypatch)
    market.refresh(bundle)
    db.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,payload) "
               "VALUES('props_later',now()+interval '1 second','player_props','success','{}')")
    db.commit()
    metadata, result = market.lock_quotes(bundle, bundle["fixtures"])
    assert metadata["pull_id"] != "props_later"
    assert not result.empty
    assert result.iloc[0].consensus_spread == 3.


@pytest.fixture
def db(monkeypatch):
    conn = store.connect()
    ddl = Path("migrations/004_market_tracking.sql").read_text().split("CREATE OR REPLACE FUNCTION")[0]
    conn.execute(ddl.replace("CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE"))
    conn.execute("CREATE TEMP TABLE ledger_picks(game_id text,payload jsonb,created_at timestamptz DEFAULT now())")
    conn.execute("""CREATE TEMP TABLE ledger_simulation_history(
        id serial,game_id text,season int,week int,tier text,model_version text,
        saved_at timestamptz,as_of timestamptz,results jsonb,market jsonb)""")
    conn.execute("""CREATE FUNCTION pg_temp.reject_market() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'append-only'; END; $$""")
    for name in ("pulls", "quotes", "milestones"):
        conn.execute(f"CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_market_{name} "
                     "FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.reject_market()")
    conn.commit()
    @contextmanager
    def connect():
        try:
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
    monkeypatch.setattr(store, "connect", connect)
    yield conn
    conn.close()


@pytest.fixture
def bundle(db):
    games = pd.DataFrame([dict(game_id="2099_08_ARI_DAL", season=2099, week=8, home_team="DAL",
        away_team="ARI", gameday="2099-11-01", gametime="13:00", game_type="REG")])
    return dict(season=2099, week=8, fixtures=games, schedules=games,
                odds=pd.DataFrame(columns=data.ODDS_COLUMNS))


def event(home=-3.5, total=45.5):
    return dict(id="e", home_team="Dallas Cowboys", away_team="Arizona Cardinals",
        commence_time="2099-11-01T17:00:00Z", bookmakers=[
            dict(key="draftkings", markets=[
                dict(key="spreads", last_update=datetime.now(timezone.utc).isoformat(), outcomes=[dict(name="Dallas Cowboys",point=home,price=-110),
                                             dict(name="Arizona Cardinals",point=-home,price=-105)]),
                dict(key="totals", last_update=datetime.now(timezone.utc).isoformat(), outcomes=[dict(name="Over",point=total,price=-110),
                                            dict(name="Under",point=total,price=-110)]),
                dict(key="h2h", outcomes=[dict(name="Dallas Cowboys",price=-175),
                                         dict(name="Arizona Cardinals",price=155)])]),
            dict(key="fanduel", markets=[
                dict(key="spreads", last_update=datetime.now(timezone.utc).isoformat(), outcomes=[dict(name="Dallas Cowboys",point=home+1,price=-105),
                                             dict(name="Arizona Cardinals",point=-home-1,price=-115)]),
                dict(key="totals", last_update=datetime.now(timezone.utc).isoformat(), outcomes=[dict(name="Over",point=total+1,price=-105),
                                            dict(name="Under",point=total+1,price=-115)]),
                dict(key="h2h", outcomes=[dict(name="Dallas Cowboys",price=-165),
                                         dict(name="Arizona Cardinals",price=150)])])])


def provider(monkeypatch, payload=None, remaining=100):
    probe = Mock(return_value=([], {"x-requests-remaining": str(remaining)}, None))
    fetch = Mock(return_value=([event()] if payload is None else payload,
        {"x-requests-remaining": str(remaining-3), "x-requests-last": "3"}, None))
    monkeypatch.setattr(market, "_request", probe)
    monkeypatch.setattr(market, "_fetch", fetch)
    return probe, fetch


def test_one_paid_pull_all_markets_consensus_and_best(bundle, monkeypatch, db):
    probe, fetch = provider(monkeypatch)
    before = copy.deepcopy(bundle)
    result = market.refresh(bundle)
    assert result["quote_count"] == 12 and result["remaining"] == 97
    assert fetch.call_count == 1 and probe.call_count == 1
    q = market.quotes(bundle).iloc[0]
    assert q.consensus_spread == 3 and q.consensus_total == 46
    assert q.best_home_number == -2.5 and q.best_away_number == 3.5
    assert q.best_over_number == 45.5 and q.best_under_number == 46.5
    assert q.consensus_home_moneyline == -170 and q.best_away_moneyline == 155
    pd.testing.assert_frame_equal(before["odds"], bundle["odds"])
    assert db.execute("SELECT count(*) n FROM ledger_picks").fetchone()["n"] == 0
    assert db.execute("SELECT count(*) n FROM ledger_simulation_history").fetchone()["n"] == 0
    assert db.execute("SELECT pulled_at >= %s AS ok FROM ledger_market_quotes LIMIT 1",
                      (db.execute("SELECT last_attempt_at FROM ledger_market_state").fetchone()["last_attempt_at"],)).fetchone()["ok"]


def test_rate_limit_shared_between_click_and_scheduler(bundle, monkeypatch):
    _, fetch = provider(monkeypatch)
    market.refresh(bundle)
    with pytest.raises(RuntimeError, match="5 minutes"):
        market.refresh(bundle, reason="scheduled")
    assert fetch.call_count == 1


def test_quota_unknown_or_below_reserve_makes_no_paid_call(bundle, monkeypatch):
    _, fetch = provider(monkeypatch, remaining=39)
    with pytest.raises(RuntimeError, match="39 credits"):
        market.refresh(bundle)
    fetch.assert_not_called()


def test_unknown_quota_fail_closed(bundle, monkeypatch):
    probe, fetch = provider(monkeypatch)
    probe.return_value = ([], {}, None)
    with pytest.raises(RuntimeError, match="verify remaining"):
        market.refresh(bundle)
    fetch.assert_not_called()


def test_other_clients_spending_cannot_bypass_reserve(bundle, monkeypatch, db):
    db.execute("INSERT INTO ledger_market_state(singleton,remaining,quota_checked_at) VALUES(1,1000,now())")
    db.commit()
    _, fetch = provider(monkeypatch, remaining=39)
    with pytest.raises(RuntimeError, match="39 credits"):
        market.refresh(bundle)
    fetch.assert_not_called()


def test_quota_reset_rechecked_free(bundle, monkeypatch, db):
    now = datetime.now(timezone.utc)
    db.execute("INSERT INTO ledger_market_state(singleton,remaining,quota_checked_at) VALUES(1,0,%s)", (now,))
    db.commit()
    probe, fetch = provider(monkeypatch)
    assert market.refresh(bundle)["remaining"] == 97
    assert probe.call_count == fetch.call_count == 1


def test_bad_payload_atomic_but_billed_quota_retained(bundle, monkeypatch, db):
    broken = event()
    broken["bookmakers"][1]["markets"][1]["outcomes"][0]["price"] = "broken"
    provider(monkeypatch, [broken])
    with pytest.raises(RuntimeError, match="invalid American price"):
        market.refresh(bundle)
    assert db.execute("SELECT count(*) n FROM ledger_market_quotes").fetchone()["n"] == 0
    assert db.execute("SELECT remaining FROM ledger_market_state").fetchone()["remaining"] == 97
    assert db.execute("SELECT status FROM ledger_market_pulls").fetchone()["status"] == "error"


def test_failed_network_is_rate_limited(bundle, monkeypatch):
    _, fetch = provider(monkeypatch)
    fetch.side_effect = RuntimeError("Network unavailable; URL omitted.")
    with pytest.raises(RuntimeError, match="Network unavailable"):
        market.refresh(bundle)
    with pytest.raises(RuntimeError, match="5 minutes"):
        market.refresh(bundle)
    assert fetch.call_count == 1
    assert market.status()["remaining"] == 97


@pytest.mark.parametrize("table", ["pulls", "quotes", "milestones"])
def test_market_evidence_cannot_be_changed(bundle, monkeypatch, db, table):
    provider(monkeypatch)
    market.refresh(bundle)
    with pytest.raises(Exception, match="append-only"):
        db.execute(f"DELETE FROM ledger_market_{table}")
    db.rollback()


@pytest.mark.parametrize("market_name,side,home,entry,close,expected", [
    ("Spread","GB","GB",2.5,3.5,1),
    ("Spread","GB","GB",-2.5,-1.5,1),
    ("Spread","GB","CAR",-2.5,-3.5,1),
    ("Spread","GB","GB",3.5,2.5,-1),
    ("Total","Over","GB",44.5,46.5,2),
    ("Total","Under","GB",44.5,43.5,1),
    ("Total","Under","GB",44.5,45.5,-1),
    ("Spread","","GB",2.5,3.5,None),
])
def test_signed_clv(market_name, side, home, entry, close, expected):
    assert clv.signed_clv(market_name, side, home, entry, close) == expected


def test_key_numbers():
    assert clv.crossings(2.5, 3.5) == "3"
    assert clv.crossings(-7.5, -2.5) == "3, 7"
    assert clv.crossings(3.5, 6.5) == ""
    assert clv.crossings(None, 7.5) == ""


def test_scheduler_deduplicates_windows_and_handles_dst(bundle, monkeypatch):
    games = bundle["schedules"].copy()
    games["gameday"] = "2026-11-01"  # DST fall-back Sunday.
    games["gametime"] = "13:00"
    games = pd.concat([games, games], ignore_index=True)
    slots = scheduler.plan(games, 2026, 11)
    sunday = [r for r in slots if r["at"].astimezone(scheduler.CT).date().isoformat() == "2026-11-01"]
    assert len(sunday) == 2
    assert [r["at"].hour for r in sunday] == [16, 17]  # 10:00/11:45 CST.
    assert [r["at"].minute for r in sunday] == [0, 45]
    assert len(slots) == 25*3+2  # 30 days minus 5 Sundays.
    info = scheduler.info(bundle)
    assert info["monthly_credits"] == 3*info["monthly_calls"]


def test_scheduled_slot_only_runs_once(bundle, db, monkeypatch):
    now = datetime.now(timezone.utc)
    monkeypatch.setattr(scheduler, "plan", lambda *a: [dict(at=now, reason="test")])
    fetch = Mock(return_value={})
    monkeypatch.setattr(market, "refresh", fetch)
    scheduler.run_due(bundle, now)
    scheduler.run_due(bundle, now)
    assert fetch.call_count == 1
    assert db.execute("SELECT status FROM ledger_market_jobs").fetchone()["status"] == "success"


def test_lock_reuses_recent_pull_without_bypass(bundle, monkeypatch, db):
    _, fetch = provider(monkeypatch)
    result = market.refresh(bundle)
    pull, quotes = market.lock_quotes(bundle, bundle["fixtures"])
    assert pull["pull_id"] == result["pull_id"]
    assert quotes.iloc[0].consensus_spread == 3
    assert fetch.call_count == 1


def test_first_sim_lock_and_close_are_separate_immutable_evidence(bundle, db):
    from src.prediction_log import kickoff_time
    game = bundle["schedules"].iloc[0].copy()
    game["gameday"] = (datetime.now(timezone.utc)-timedelta(days=5)).date().isoformat()
    games = pd.DataFrame([game])
    bundle.update(schedules=games, fixtures=games)
    ko = kickoff_time(game)
    old, late = ko-timedelta(days=2), ko-timedelta(minutes=15)
    bundle["odds"] = pd.DataFrame([dict(game_id=game.game_id, book="a", pull_timestamp=at,
        home_spread=s, total=t) for at,s,t in [(old,-2.5,44.5),(late,-3.5,45.5),(ko, -9,99)]])
    sim_at = ko-timedelta(days=1)
    db.execute("""INSERT INTO ledger_simulation_history(game_id,season,week,tier,model_version,saved_at,as_of,results,market)
        VALUES(%s,2099,8,'Unlocked','frozen',%s,%s,%s,%s)""",
        (game.game_id,sim_at,sim_at,Jsonb(dict(summary=dict(projected_margin=5,projected_total=50))),
         Jsonb(dict(spread=2.5,total=44.5))))
    pick = dict(game_id=game.game_id,locked_at=sim_at.isoformat(),consensus_spread=2.5,
                consensus_total=46.5,ats_pick_team="DAL",ou_direction="Under")
    db.execute("INSERT INTO ledger_picks(game_id,payload) VALUES(%s,%s)", (game.game_id,Jsonb(pick)))
    db.commit()
    original = db.execute("SELECT payload FROM ledger_picks").fetchone()["payload"]
    rows = market.clv_records(bundle)
    assert len(rows) == 4
    assert set(rows.clv) == {1}
    assert set(rows.loc[rows.market.eq("Spread"),"crossed"]) == {"3"}
    assert db.execute("SELECT payload FROM ledger_picks").fetchone()["payload"] == original
    assert db.execute("SELECT count(*) n FROM ledger_market_milestones").fetchone()["n"] == 4
    market.clv_records(bundle)
    assert db.execute("SELECT count(*) n FROM ledger_market_milestones").fetchone()["n"] == 4
    detail = market.game_data(bundle, game.game_id)
    assert len(detail["history"]) == 2  # Kickoff-inclusive quote excluded.






def test_scheduler_disabled_without_deployment_flag(monkeypatch):
    monkeypatch.delenv("MARKET_SCHEDULER_ENABLED", raising=False)
    assert scheduler.start() is None


def test_provider_errors_never_expose_key_or_url(monkeypatch):
    from urllib.error import URLError
    monkeypatch.setenv("ODDS_API_KEY", "fake-sensitive-test-key")
    monkeypatch.setattr(market, "urlopen", Mock(side_effect=URLError("https://host/?apiKey=fake-sensitive-test-key")))
    with pytest.raises(RuntimeError) as exc:
        market._request("sports/", {})
    assert "fake-sensitive-test-key" not in str(exc.value) and "https://" not in str(exc.value)


def test_all_markets_us_in_one_request(monkeypatch):
    capture = Mock(return_value=([], {}, None))
    monkeypatch.setattr(market, "_request", capture)
    market._fetch()
    assert capture.call_count == 1
    assert capture.call_args.args[1]["markets"] == "spreads,totals,h2h"
    assert capture.call_args.args[1]["regions"] == "us"


def test_scheduler_recovers_crash_without_duplicate_paid_pull(bundle, db, monkeypatch):
    now = datetime.now(timezone.utc)
    key = now.isoformat()
    db.execute("INSERT INTO ledger_market_jobs(slot,planned_at,status,started_at) VALUES(%s,%s,'running',%s)",
               (key,now,now-timedelta(minutes=3)))
    db.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,payload) VALUES('already',%s,'scheduled','success','[]')",
               (now-timedelta(seconds=10),))
    db.commit()
    monkeypatch.setattr(scheduler, "plan", lambda *a: [dict(at=now,reason="test")])
    fetch = Mock()
    monkeypatch.setattr(market, "refresh", fetch)
    scheduler.run_due(bundle, now)
    fetch.assert_not_called()
    assert db.execute("SELECT status FROM ledger_market_jobs").fetchone()["status"] == "success"


def test_flexed_game_matches_and_records_kickoff_correction(bundle, monkeypatch, db):
    """The NFL moved the game 3h25m after the schedule was built (Week 11, 2026)."""
    from src import kickoff_corrections
    from src.prediction_log import kickoff_time
    moved = dict(event(), commence_time="2099-11-01T21:25:00Z")
    probe, fetch = provider(monkeypatch, payload=[moved])
    result = market.refresh(bundle)
    assert result["game_count"] == 1 and result["unmatched"] == []
    assert result["kickoff_corrections"] == {"2099_08_ARI_DAL": "2099-11-01T21:25:00+00:00"}
    game = bundle["fixtures"].iloc[0]
    assert (game.gameday, game.gametime) == ("2099-11-01", "16:25")
    assert kickoff_time(game).isoformat() == "2099-11-01T21:25:00+00:00"
    assert kickoff_corrections.load(2099)["2099_08_ARI_DAL"] == pd.Timestamp("2099-11-01T21:25:00Z")
    q = market.quotes(bundle).iloc[0]
    assert q.consensus_spread == 3 and q.consensus_total == 46
    db.execute("DELETE FROM ledger_settings WHERE name='kickoff-corrections:2099'")
    db.commit()


def test_same_teams_weeks_apart_never_match(bundle, monkeypatch, db):
    far = dict(event(), commence_time="2099-11-15T18:00:00Z")
    provider(monkeypatch, payload=[far])
    result = market.refresh(bundle)
    assert result["game_count"] == 0 and result["unmatched"] == ["e"]


def test_stage_props_are_not_held_by_another_games_request(bundle, db, monkeypatch):
    people, payload = prop_setup(bundle, db, monkeypatch)
    db.execute("INSERT INTO ledger_market_state(singleton,last_attempt_at) VALUES(1,now()) "
               "ON CONFLICT(singleton) DO UPDATE SET last_attempt_at=now()")
    db.commit()
    request = Mock(side_effect=[([], {"x-requests-remaining": "100"}, None),
                               (payload, {"x-requests-remaining": "96", "x-requests-last": "4"}, None)])
    monkeypatch.setattr(market, "_request", request)
    with pytest.raises(ValueError, match="five minutes"):
        props.refresh(bundle["fixtures"].iloc[0], people, stage="manual", confirmed=True)
    for stage in ("initial", "news"):
        assert stage in props.STAGES
    result = props.refresh(bundle["fixtures"].iloc[0], people, stage="initial")
    assert result["quotes"] == 1
    with pytest.raises(ValueError, match="five minutes"):
        props.refresh(bundle["fixtures"].iloc[0], people, stage="news")


def test_stage_lines_reuse_a_fresh_pull_during_the_cooldown(bundle, db, monkeypatch):
    from src import workflow_actions
    monkeypatch.setattr(workflow_actions.db, "connect", store.connect)
    db.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,payload) "
               "VALUES('fresh',now()-interval '12 minutes','workflow initial','success','[]')")
    db.commit()
    busy = Mock(side_effect=RuntimeError("Market updates run at most once per 5 minutes. Try again in 40 seconds."))
    monkeypatch.setattr(market, "refresh", busy)
    assert workflow_actions.market(bundle, "workflow initial")["shared_recent_pull"]
    with pytest.raises(RuntimeError, match="at most once"):
        workflow_actions.market(bundle, "workflow final")
