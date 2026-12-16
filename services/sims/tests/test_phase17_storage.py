"""Real PostgreSQL session-local tables only; always rolled back, never locks picks."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import copy
import os
import pandas as pd
import pytest
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from src import publication_runtime as runtime, public_publish, official_public
from src.workflow_settings import defaults


@pytest.fixture
def sandbox(monkeypatch):
    if not os.getenv("DATABASE_URL") or os.getenv("REPLIT_DEPLOYMENT")=="1":
        pytest.skip("Development-only session-local database test")
    conn=psycopg.connect(os.environ["DATABASE_URL"],row_factory=dict_row)
    try:
        conn.execute("CREATE TEMP TABLE ledger_public_versions(id bigserial PRIMARY KEY,game_id text,published_at timestamptz DEFAULT clock_timestamp(),payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_settings(name text PRIMARY KEY,payload jsonb)")
        conn.execute("CREATE TEMP TABLE ledger_workflow_jobs(id bigint,game_id text,kind text,season int,week int,status text,finished_at timestamptz,result jsonb,payload jsonb)")
        @contextmanager
        def connect():
            with conn.transaction():
                yield conn
        monkeypatch.setattr(runtime.db,"connect",connect)
        monkeypatch.setattr("src.workflow_settings.load",defaults)
        monkeypatch.setattr(runtime,"retain_probability",lambda p,*a,**k:p)
        monkeypatch.setattr("src.props_records.public_entry",lambda *a:[])
        monkeypatch.setattr(official_public,"enrich",lambda p,*a,**k:dict(p,official=official_public.evaluate(p)))
        yield conn
    finally:
        conn.rollback()
        conn.close()


def candidate(gid,now):
    return dict(game_id=gid,season=2026,week=10,home_team="H",away_team="A",
                kickoff=(now+timedelta(hours=4)).isoformat(),published_at=now.isoformat(),tier="Unlocked",
                summary=dict(projected_margin=3,projected_total=42,win_probability_home=.6),
                published_line=dict(timestamp=now.isoformat(),spread=1,total=40,home_moneyline=-110,away_moneyline=-110),conditions={})


def test_append_only_first_line_and_freeze(sandbox):
    now=datetime.now(timezone.utc);p=candidate("test",now)
    public_publish.insert(p,sandbox,publication=True)
    first=sandbox.execute("SELECT * FROM ledger_public_versions ORDER BY id").fetchone()
    new=copy.deepcopy(p);new["published_line"]["spread"]=5
    public_publish.insert(new,sandbox,publication=True)
    rows=sandbox.execute("SELECT * FROM ledger_public_versions ORDER BY id").fetchall()
    assert len(rows)==2 and rows[0]==first
    # Picks follow the model: margin 3 against a line of 5 is now the away side.
    assert rows[1]["payload"]["published_pick"]["ats_pick"]=="A +5"
    assert rows[1]["payload"]["official"]["picks"]["spread"]["value"]==2
    new["kickoff"]=(now+timedelta(hours=1)).isoformat()
    with pytest.raises(ValueError,match="frozen"):
        public_publish.insert(new,sandbox,publication=True)
    assert sandbox.execute("SELECT count(*) n FROM ledger_public_versions").fetchone()["n"]==2


def test_release_retry_is_idempotent_and_bad_game_isolated(sandbox,monkeypatch):
    now=datetime.now(timezone.utc)
    monkeypatch.setattr(runtime,"release_at",lambda _:now-timedelta(hours=1))
    games=pd.DataFrame([dict(game_id=g,season=2026,week=10,gameday=(now+timedelta(hours=4)).date().isoformat(),gametime="23:59") for g in ("good","bad")])
    def make(bundle,job):
        p=candidate(job["game_id"],now)
        p["source_job_id"]=job["id"]
        p["simulated_at"]=job["result"]["official"]["simmed_at"]
        if job["game_id"]=="bad":p["summary"]["projected_margin"]=None
        return p
    monkeypatch.setattr(runtime,"candidate",make)
    for i,gid in enumerate(("good","bad"),1):
        sandbox.execute("INSERT INTO ledger_workflow_jobs VALUES(%s,%s,'initial',2026,10,'done',%s,%s,'{}')",
                        (i,gid,now,Jsonb(dict(official=dict(simmed_at=(now-timedelta(hours=1)).isoformat())))))
    b=dict(season=2026,week=10,bundle_id="test",fixtures=games)
    runtime.due(b,now)
    runtime.due(b,now)
    assert sandbox.execute("SELECT count(*) n FROM ledger_public_versions").fetchone()["n"]==1
    error=sandbox.execute("SELECT payload FROM ledger_settings WHERE name='publication-error:bad'").fetchone()
    assert "captured" in error["payload"]["message"]


def test_first_publication_needs_no_initial_stage_or_approval(sandbox,monkeypatch):
    """Core flow: the earliest completed sim of any kind publishes; later ones update."""
    now=datetime.now(timezone.utc)
    sandbox.execute("INSERT INTO ledger_workflow_jobs VALUES(7,'g','news',2026,10,'done',%s,%s,'{}')",(now,Jsonb(dict(official=dict(simmed_at=now.isoformat())))))
    monkeypatch.setattr(runtime,"candidate",lambda b,j:dict(candidate("g",now),source_job_id=j["id"],simulated_at=j["result"]["official"]["simmed_at"]))
    game=pd.Series(dict(game_id="g"));config={**defaults(),"first_manual_approval":True}
    runtime._publish_game(dict(season=2026,week=10),game,sandbox,config)
    runtime._publish_game(dict(season=2026,week=10),game,sandbox,config)
    assert sandbox.execute("SELECT count(*) n FROM ledger_public_versions").fetchone()["n"]==1
    later=(now+timedelta(seconds=5)).isoformat()
    sandbox.execute("INSERT INTO ledger_workflow_jobs VALUES(8,'g','final',2026,10,'done',%s,%s,'{}')",(now,Jsonb(dict(official=dict(simmed_at=later)))))
    runtime._publish_game(dict(season=2026,week=10),game,sandbox,config)
    rows=sandbox.execute("SELECT payload FROM ledger_public_versions ORDER BY id").fetchall()
    assert [r["payload"]["source_job_id"] for r in rows]==[7,8]
    # Same picks, graded at the first-published line.
    assert rows[1]["payload"]["pick_contract"]["spread"]["first"]==rows[0]["payload"]["pick_contract"]["spread"]["first"]


def test_first_publication_uses_newest_sim_not_the_early_week_one(sandbox,monkeypatch):
    now=datetime.now(timezone.utc)
    for i,(kind,ago) in enumerate((("initial",72),("final",1)),1):
        at=now-timedelta(hours=ago)
        sandbox.execute("INSERT INTO ledger_workflow_jobs VALUES(%s,'g',%s,2026,10,'done',%s,%s,'{}')",(i,kind,at,Jsonb(dict(official=dict(simmed_at=at.isoformat())))))
    monkeypatch.setattr(runtime,"candidate",lambda b,j:dict(candidate("g",now),source_job_id=j["id"],simulated_at=j["result"]["official"]["simmed_at"]))
    runtime._publish_game(dict(season=2026,week=10),pd.Series(dict(game_id="g")),sandbox,defaults())
    rows=sandbox.execute("SELECT payload FROM ledger_public_versions ORDER BY id").fetchall()
    assert [r["payload"]["source_job_id"] for r in rows]==[2]


def test_first_publication_refuses_stale_lines(sandbox,monkeypatch):
    now=datetime.now(timezone.utc)
    sandbox.execute("INSERT INTO ledger_workflow_jobs VALUES(7,'g','final',2026,10,'done',%s,%s,'{}')",(now,Jsonb(dict(official=dict(simmed_at=now.isoformat())))))
    def stale(b,j):
        p=dict(candidate("g",now),source_job_id=j["id"],simulated_at=now.isoformat())
        p["published_line"]["timestamp"]=(now-timedelta(hours=30)).isoformat()
        return p
    monkeypatch.setattr(runtime,"candidate",stale)
    with pytest.raises(ValueError,match="hours old"):
        runtime._publish_game(dict(season=2026,week=10),pd.Series(dict(game_id="g")),sandbox,defaults())
    assert sandbox.execute("SELECT count(*) n FROM ledger_public_versions").fetchone()["n"]==0


def test_publish_now_reports_outcome_and_never_raises(sandbox,monkeypatch):
    now=datetime.now(timezone.utc)
    monkeypatch.setattr("src.simlab.fixture",lambda b,g:pd.Series(dict(game_id=g)))
    bundle=dict(season=2026,week=10)
    assert runtime.publish_now(bundle,"g")["message"]=="Simulated; nothing new to publish"
    sandbox.execute("INSERT INTO ledger_workflow_jobs VALUES(7,'g','news',2026,10,'done',%s,%s,'{}')",(now,Jsonb(dict(official=dict(simmed_at=now.isoformat())))))
    monkeypatch.setattr(runtime,"candidate",lambda b,j:dict(candidate("g",now),source_job_id=j["id"],simulated_at=j["result"]["official"]["simmed_at"]))
    first=runtime.publish_now(bundle,"g")
    assert first["published"] and first["message"].startswith("Published: H -1")
    assert runtime.publish_now(bundle,"g")["published"] is False
    def broken(b,j): raise ValueError("Captured market timestamp missing")
    sandbox.execute("INSERT INTO ledger_workflow_jobs VALUES(9,'g','news',2026,10,'done',%s,%s,'{}')",(now,Jsonb(dict(official=dict(simmed_at=(now+timedelta(seconds=9)).isoformat())))))
    monkeypatch.setattr(runtime,"candidate",broken)
    failed=runtime.publish_now(bundle,"g")
    assert failed["published"] is False and "not published" in failed["message"]
    assert sandbox.execute("SELECT count(*) n FROM ledger_public_versions").fetchone()["n"]==1


def test_private_availability_evidence_survives_quote_only_version(sandbox):
    now=datetime.now(timezone.utc);p=candidate("private-evidence",now)
    p["conditions"]={"unit_indices":{"H:RB":.1}}
    public_publish.insert(p,sandbox,publication=True)
    before=sandbox.execute("SELECT payload FROM ledger_public_versions ORDER BY id DESC LIMIT 1").fetchone()["payload"]
    assert "unit_indices" not in before["conditions"]
    line_only=copy.deepcopy(before);line_only["quote_only"]=True;line_only["published_line"]["spread"]=5
    public_publish.insert(line_only,sandbox,publication=True)
    new=copy.deepcopy(p);new["conditions"]["unit_indices"]["H:RB"]=.5;new["summary"]["projected_margin"]=-3
    public_publish.insert(new,sandbox,publication=True)
    after=sandbox.execute("SELECT payload FROM ledger_public_versions ORDER BY id DESC LIMIT 1").fetchone()["payload"]
    # The line-only version already moved the pick to A +5; same side keeps that entry.
    assert after["published_pick"]["ats_pick"]=="A +5"
    assert after["change_triggers"]==["Material starter availability change"]
    assert "unit_indices" not in after["conditions"]
    assert after["pick_contract"]["spread"]["first"]["side"]=="H"
