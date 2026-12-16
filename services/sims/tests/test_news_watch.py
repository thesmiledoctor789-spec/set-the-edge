"""The automatic injury and status watch: what it reads, what it changes, when it publishes."""
from datetime import datetime, timedelta, timezone

from src import news_watch as nw
from src.publication_policy import freeze_at, news_cutoff_at
from src.workflow_settings import defaults, validate


def item(name, status, kind, team="WAS", pos="RB", note=""):
    first, last = name.split(" ", 1)
    return dict(status=status, shortComment=note, date="2026-12-14T22:10Z", type=dict(name=kind),
                athlete=dict(displayName=name, firstName=first, lastName=last, position=dict(abbreviation=pos),
                             team=dict(abbreviation=team)))


def person(name, pos="RB", share=.5, out=False, report="", status="ACT", team="WAS"):
    return dict(player_name=name, position=pos, unit=pos, expected_snap_share=share, is_out=out,
                injury_status=report, status=status, team=team)


def test_statuses_are_read_as_out_in_or_unsure():
    assert nw.status_of(dict(status="Out", type=dict(name="INJURY_STATUS_OUT"))) == "out"
    assert nw.status_of(dict(status="Doubtful", type=dict(name="INJURY_STATUS_DOUBTFUL"))) == "out"
    assert nw.status_of(dict(status="Injured Reserve", type=dict(name="INJURY_STATUS_INJURY_RESERVE"))) == "out"
    assert nw.status_of(dict(status="Active", type=dict(name="INJURY_STATUS_ACTIVE"))) == "in"
    assert nw.status_of(dict(status="Questionable", type=dict(name="INJURY_STATUS_QUESTIONABLE"))) == "unsure"
    assert nw.status_of(dict(status="Something new")) is None


def test_parse_uses_the_site_team_codes_and_skips_unknown_statuses():
    data = dict(injuries=[dict(displayName="Washington Commanders", injuries=[
        item("Chris Rodriguez Jr.", "Out", "INJURY_STATUS_OUT", team="WSH", note="Ruled out Monday"),
        item("Odd Status", "Mystery", "INJURY_STATUS_MYSTERY", team="WSH")])])
    rows = nw.parse(data)
    assert [(r["team"], r["player_name"], r["status"]) for r in rows] == [("WAS", "Chris Rodriguez Jr.", "out")]
    assert rows[0]["name_key"] == "chrisrodriguez" and rows[0]["note"] == "Ruled out Monday"


def test_a_short_response_is_not_trusted():
    data = dict(injuries=[dict(injuries=[item("A B", "Out", "INJURY_STATUS_OUT")])])
    assert not nw.complete(data, nw.parse(data))


def test_a_player_ruled_out_gets_an_automatic_out_and_a_resim():
    roster = [person("Chris Rodriguez Jr."), person("Deep Reserve", "LB", share=.05)]
    listed = nw.parse(dict(injuries=[dict(injuries=[
        item("Chris Rodriguez Jr.", "Out", "INJURY_STATUS_OUT"), item("Deep Reserve", "Out", "INJURY_STATUS_OUT", pos="LB")])]))
    changes, alerts = nw.decide(roster, listed, [])
    by = {c["player"]: c for c in changes}
    assert by["Chris Rodriguez Jr."]["row"]["status"] == "out" and by["Chris Rodriguez Jr."]["row"]["source"] == "espn"
    assert by["Chris Rodriguez Jr."]["material"] is True
    assert by["Deep Reserve"]["material"] is False        # saved for the next sim, no re-sim of its own
    assert not alerts


def test_a_player_cleared_overrules_the_weekly_report_but_not_a_reserve_list():
    roster = [person("Bhayshul Tuten", out=True, report="Doubtful", team="JAX"),
              person("On Reserve", out=True, status="RES", team="JAX")]
    listed = nw.parse(dict(injuries=[dict(injuries=[
        item("Bhayshul Tuten", "Active", "INJURY_STATUS_ACTIVE", team="JAX"),
        item("On Reserve", "Active", "INJURY_STATUS_ACTIVE", team="JAX")])]))
    changes, _ = nw.decide(roster, listed, [])
    assert [(c["player"], c["status"]) for c in changes] == [("Bhayshul Tuten", "in")]


def test_nothing_changes_when_the_model_already_agrees():
    roster = [person("Already Out", out=True, report="Out"), person("Healthy Guy")]
    listed = nw.parse(dict(injuries=[dict(injuries=[
        item("Already Out", "Out", "INJURY_STATUS_OUT"), item("Healthy Guy", "Questionable", "INJURY_STATUS_QUESTIONABLE")])]))
    assert nw.decide(roster, listed, []) == ([], [])


def test_a_hand_saved_row_is_never_touched():
    roster = [person("Chris Rodriguez Jr.")]
    listed = nw.parse(dict(injuries=[dict(injuries=[item("Chris Rodriguez Jr.", "Out", "INJURY_STATUS_OUT")])]))
    saved = [dict(team="WAS", player_name="Chris Rodriguez Jr.", status="in", tier="", share_multiplier=1.2)]
    assert nw.decide(roster, listed, saved) == ([], [])


def test_an_automatic_out_is_removed_when_the_feed_no_longer_says_out():
    roster = [person("Chris Rodriguez Jr.")]
    saved = [dict(team="WAS", player_name="Chris Rodriguez Jr.", status="out", source="espn")]
    for listed in ([], nw.parse(dict(injuries=[dict(injuries=[item("Chris Rodriguez Jr.", "Active", "INJURY_STATUS_ACTIVE")])]))):
        changes, _ = nw.decide(roster, listed, saved)
        assert [(c["action"], c["player"], c["material"]) for c in changes] == [("delete", "Chris Rodriguez Jr.", True)]
    # Still out: nothing to do.
    still = nw.parse(dict(injuries=[dict(injuries=[item("Chris Rodriguez Jr.", "Out", "INJURY_STATUS_OUT")])]))
    assert nw.decide(roster, still, saved) == ([], [])


def test_an_automatic_clearance_stays_until_the_feed_says_out():
    roster = [person("Bhayshul Tuten", out=True, report="Doubtful")]
    saved = [dict(team="WAS", player_name="Bhayshul Tuten", status="in", source="espn")]
    assert nw.decide(roster, [], saved) == ([], [])       # dropped off the list: still cleared
    out = nw.parse(dict(injuries=[dict(injuries=[item("Bhayshul Tuten", "Out", "INJURY_STATUS_OUT")])]))
    changes, _ = nw.decide(roster, out, saved)
    assert [(c["action"], c["status"]) for c in changes] == [("delete", None)]


def test_two_players_with_one_name_are_left_alone():
    roster = [person("Josh Allen", "QB"), person("Josh Allen", "EDGE")]
    listed = nw.parse(dict(injuries=[dict(injuries=[item("Josh Allen", "Out", "INJURY_STATUS_OUT", pos="QB")])]))
    assert nw.decide(roster, listed, []) == ([], [])


def test_a_starting_quarterback_ruled_out_is_a_warning_not_a_change():
    roster = [person("Jayden Daniels", "QB", share=1.)]
    listed = nw.parse(dict(injuries=[dict(injuries=[item("Jayden Daniels", "Out", "INJURY_STATUS_OUT", pos="QB")])]))
    changes, alerts = nw.decide(roster, listed, [], starters={"jaydendaniels"})
    assert not changes and len(alerts) == 1 and "quarterback" in alerts[0]["text"]


def test_news_and_owner_reruns_publish_inside_the_freeze_until_the_news_cutoff():
    kickoff = datetime(2026, 12, 15, 1, 15, tzinfo=timezone.utc)
    cfg = defaults()
    assert freeze_at(dict(kickoff=kickoff.isoformat()), cfg) == kickoff - timedelta(hours=2)
    for stage in ("news", "admin"):
        assert freeze_at(dict(kickoff=kickoff.isoformat(), source_stage=stage), cfg) == kickoff - timedelta(minutes=20)
    for stage in ("initial", "final"):
        assert freeze_at(dict(kickoff=kickoff.isoformat(), source_stage=stage), cfg) == kickoff - timedelta(hours=2)
    assert news_cutoff_at(kickoff, cfg) == kickoff - timedelta(minutes=20)
    # A freeze shorter than the news cutoff is never made earlier by it.
    assert news_cutoff_at(kickoff, {**cfg, "freeze_hours": .1}) == kickoff - timedelta(minutes=6)


def test_settings_saved_before_the_news_cutoff_existed_still_load():
    old = {k: v for k, v in defaults().items() if k not in ("news_cutoff_minutes", "news_watch")}
    loaded = validate(old)
    assert loaded["news_cutoff_minutes"] == 20 and loaded["news_watch"] is True


def test_check_interval_tightens_on_game_day():
    import pandas as pd
    now = datetime(2026, 12, 14, 18, tzinfo=timezone.utc)

    def bundle(hours):
        from zoneinfo import ZoneInfo
        ko = (now + timedelta(hours=hours)).astimezone(ZoneInfo("America/New_York"))
        return dict(fixtures=pd.DataFrame([dict(game_id="g", gameday=ko.strftime("%Y-%m-%d"),
                                                gametime=ko.strftime("%H:%M"))]))
    from src.prediction_log import kickoff_time
    assert kickoff_time(next(bundle(3)["fixtures"].itertuples())) is not None
    assert nw.interval(bundle(3), now) == 5
    assert nw.interval(bundle(30), now) == 15
    assert nw.interval(bundle(100), now) == 60


# ---- the whole check against a real database (session-local tables, rolled back) ----
import os
from contextlib import contextmanager

import pandas as pd
import pytest


class Layer:
    def __init__(self, rosters):
        self.rosters = rosters

    def snapshot(self, season, week, team, *, historical=True, overrides=None):
        return pd.DataFrame(self.rosters[team])


@pytest.fixture
def league(monkeypatch):
    if not os.getenv("DATABASE_URL") or os.getenv("REPLIT_DEPLOYMENT") == "1":
        pytest.skip("Development-only session-local database test")
    import psycopg
    from psycopg.rows import dict_row
    from zoneinfo import ZoneInfo
    from src import simlab, simlab_store as db, workflow_store as queue
    conn = psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
    try:
        conn.execute("CREATE TEMP TABLE ledger_settings(name text PRIMARY KEY,payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_overrides(kind text,season int,week int,team text,subject text DEFAULT '',"
                     "payload jsonb,updated_at timestamptz DEFAULT now(),PRIMARY KEY(kind,season,week,team,subject))")
        conn.execute("CREATE TEMP TABLE ledger_workflow_jobs(id bigserial PRIMARY KEY,slot text UNIQUE,kind text,game_id text,"
                     "season int,week int,status text DEFAULT 'queued',payload jsonb,result jsonb,planned_at timestamptz,"
                     "finished_at timestamptz)")

        @contextmanager
        def connect():
            with conn.transaction():
                yield conn
        monkeypatch.setattr(db, "connect", connect)
        monkeypatch.setattr("src.workflow_settings.load", defaults)
        monkeypatch.setattr(simlab, "default_inputs", lambda *a, **k: dict(qbs={"JAX": "Trevor Lawrence", "WAS": "Jayden Daniels"}))
        now = datetime.now(timezone.utc)
        ko = (now + timedelta(minutes=80)).astimezone(ZoneInfo("America/New_York"))   # inside the 2-hour freeze
        fixtures = pd.DataFrame([dict(game_id="2026_15_WAS_JAX", home_team="JAX", away_team="WAS",
                                      gameday=ko.strftime("%Y-%m-%d"), gametime=ko.strftime("%H:%M"))])
        rosters = dict(WAS=[person("Chris Rodriguez Jr."), person("Jayden Daniels", "QB", share=1.)],
                       JAX=[person("Bhayshul Tuten", out=True, report="Doubtful", team="JAX"),
                            person("Trevor Lawrence", "QB", share=1., team="JAX")])
        bundle = dict(season=2026, week=15, fixtures=fixtures, effects=type("E", (), dict(layer=Layer(rosters)))())
        # The game already has a published sim.
        conn.execute("INSERT INTO ledger_workflow_jobs(slot,kind,game_id,season,week,status,finished_at,result) "
                     "VALUES('first','final','2026_15_WAS_JAX',2026,15,'done',now(),'{}')")
        yield bundle, conn, now, queue
    finally:
        conn.rollback()
        conn.close()


def feed(*items):
    """A full-size league response: the real items plus enough filler to pass the completeness check."""
    filler = [dict(injuries=[item(f"Filler{t} Player{i}", "Out", "INJURY_STATUS_OUT", team="ARI") for i in range(6)])
              for t in range(30)]
    return dict(injuries=[dict(injuries=list(items))] + filler)


def test_inactives_inside_the_freeze_save_rows_and_queue_one_resim(league):
    bundle, conn, now, queue = league
    data = feed(item("Chris Rodriguez Jr.", "Out", "INJURY_STATUS_OUT", note="Inactive Monday"),
                item("Bhayshul Tuten", "Active", "INJURY_STATUS_ACTIVE", team="JAX"))
    result = nw.check(bundle, data, now)
    saved = {r["payload"]["player_name"]: r["payload"] for r in conn.execute("SELECT payload FROM ledger_overrides").fetchall()}
    assert saved["Chris Rodriguez Jr."]["status"] == "out" and saved["Bhayshul Tuten"]["status"] == "in"
    assert all(r["source"] == "espn" for r in saved.values())
    jobs = conn.execute("SELECT kind,payload FROM ledger_workflow_jobs WHERE kind='news'").fetchall()
    assert len(jobs) == 1 and len(jobs[0]["payload"]["triggers"]) == 2 and jobs[0]["payload"]["confirmed"] is True
    assert result["changes"] == 2 and len(result["resims"]) == 1
    # The same news again changes nothing and queues nothing.
    again = nw.check(bundle, data, now + timedelta(minutes=5))
    assert again["changes"] == 0 and not again["resims"]
    assert len(nw.view(2026, 15)["events"]) == 2


def test_nothing_happens_after_the_news_cutoff_or_on_a_partial_feed(league):
    bundle, conn, now, queue = league
    data = feed(item("Chris Rodriguez Jr.", "Out", "INJURY_STATUS_OUT"))
    late = nw.check(bundle, data, now + timedelta(minutes=65))     # 15 minutes before kickoff
    assert late["changes"] == 0 and conn.execute("SELECT count(*) AS n FROM ledger_overrides").fetchone()["n"] == 0
    with pytest.raises(ValueError, match="incomplete"):
        nw.check(bundle, dict(injuries=[dict(injuries=[item("Chris Rodriguez Jr.", "Out", "INJURY_STATUS_OUT")])]), now)


def test_a_starting_quarterback_out_warns_once_and_does_not_resim(league):
    bundle, conn, now, queue = league
    data = feed(item("Jayden Daniels", "Out", "INJURY_STATUS_OUT", pos="QB"))
    first = nw.check(bundle, data, now)
    second = nw.check(bundle, data, now + timedelta(minutes=5))
    assert len(first["alerts"]) == 1 and not second["alerts"] and not first["resims"]
    assert conn.execute("SELECT count(*) AS n FROM ledger_overrides").fetchone()["n"] == 0
