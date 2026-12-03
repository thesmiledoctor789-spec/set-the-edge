"""Explicit isolated PostgreSQL acceptance. No real picks, paid calls or publishing."""
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from pathlib import Path
import json
import pandas as pd
from psycopg import sql
from psycopg.types.json import Jsonb
from scripts.admin_e2e_fixture import create_schema, drop_schema, original, fingerprint
from src import simlab_store as store
from src.official_public import evaluate, refresh
from src.official_props import slates, publish, frozen_rows


def main():
    before=fingerprint();name=create_schema();saved=store.connect
    @contextmanager
    def connect():
        with original() as conn:
            conn.execute(sql.SQL("SET search_path TO {},pg_catalog").format(sql.Identifier(name)))
            yield conn
    store.connect=connect
    try:
        now=datetime.now(timezone.utc);ko=now+timedelta(minutes=45)
        gid="2026_10_JAX_BAL"
        g=dict(game_id=gid,season=2026,week=10,home_team="BAL",away_team="JAX",
               gameday=ko.date().isoformat(),gametime=ko.strftime("%H:%M"),kickoff=ko.isoformat())
        # kickoff_time uses Eastern schedule times.
        from zoneinfo import ZoneInfo
        local=ko.astimezone(ZoneInfo("America/New_York"))
        g.update(gameday=local.date().isoformat(),gametime=local.strftime("%H:%M"))
        props=[dict(game_id=gid,season=2026,week=10,player_id=f"{role}{i}",player_name=f"{role} {i}",
                    kickoff=ko.isoformat(),role=role,stat="rush_yards",side="over",line=20.5,price=100,
                    book="fixture",probability_edge=.30-i*.01,team="BAL",position="RB")
               for role in ("Starter","Backup") for i in range(14)]
        p=dict(g,published_at=now.isoformat(),tier="Unlocked",summary={"projected_margin":-7.2,"projected_total":42.8},
               published_line={"spread":10.5,"total":39.5},props=props)
        with connect() as conn:
            conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",(gid,Jsonb(p)))
        bundle=dict(season=2026,week=10,schedules=pd.DataFrame([g]))
        slate=slates(bundle,2026,10)["slates"][0]
        assert len(slate["rows"])==20 and slate["published_at"] is None,"Preview must show the actual selection"
        frozen=publish(bundle,2026,10,slate["id"],automatic=True)
        assert len(frozen["rows"])==20 and frozen["shortfall"]=={"Starter":0,"Backup":0}
        assert publish(bundle,2026,10,slate["id"])["rows"]==frozen["rows"]
        with connect() as conn:
            # Changed later candidates cannot change the frozen selection.
            q=dict(p,props=[])
            conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",(gid,Jsonb(q)))
            assert len(frozen_rows(conn,p))==20
        refresh()
        with connect() as conn:
            latest=conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id DESC LIMIT 1",(gid,)).fetchone()["payload"]
            assert latest["official"]["eligible"] and len(latest["official_props"])==20
            from src.simlab_scores import _ingest
            _ingest(conn,dict(game_id=gid,season=2026,home_score=10,away_score=33,source="odds_api",fetched_at=now))
        refresh()
        with connect() as conn:
            latest=conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id DESC LIMIT 1",(gid,)).fetchone()["payload"]
            assert latest["status"]["state"]=="Final" and latest["status"]["provisional"]
            assert latest["official"]["picks"]["spread"]["result"]=="L"
            # Conflicting confirmation is flagged, never silently selected.
            _ingest(conn,dict(game_id=gid,season=2026,home_score=14,away_score=33,source="nflverse",fetched_at=now))
        refresh()
        with connect() as conn:
            latest=conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id DESC LIMIT 1",(gid,)).fetchone()["payload"]
            assert latest["status"]["discrepancy"] and latest["status"]["home_score"]==10
            from src.official_public import enrich
            late=dict(p,game_id="late-publication",kickoff=(now-timedelta(minutes=5)).isoformat(),
                      published_at=(now-timedelta(hours=1)).isoformat())
            conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",
                         (late["game_id"],Jsonb(late)))
            assert not enrich(late,conn)["official"]["eligible"],"Client timestamp backdated a publication"
        past=g|{"game_id":"past","week":11,"kickoff":(now-timedelta(minutes=1)).isoformat()}
        lp=(now-timedelta(minutes=1)).astimezone(ZoneInfo("America/New_York"))
        past.update(gameday=lp.date().isoformat(),gametime=lp.strftime("%H:%M"))
        pastbundle=dict(bundle,week=11,schedules=pd.DataFrame([past]))
        try:
            publish(pastbundle,2026,11,slate["id"])
        except ValueError: pass
        else: raise AssertionError("Started/unknown slate accepted")
        root=Path("generated-artifacts/phase16");root.mkdir(parents=True,exist_ok=True)
        (root/"acceptance.json").write_text(json.dumps(dict(passed=True,frozen=20,automatic=True,discrepancy=True)))
        (root/"public-ledger.json").write_text(json.dumps({"games":[latest]}))
        print("PASS: automatic selection, 20 slots, idempotence, frozen lines, published grading, provisional final, conflict flag")
    finally:
        store.connect=saved;drop_schema(name)
        assert fingerprint()==before,"Real picks changed"
        print("PASS: isolated schema removed; real picks unchanged")


if __name__=="__main__": main()
