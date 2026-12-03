"""Development-only isolated SQL/API fixture. NEVER points test writes at public.

Run explicitly for Playwright, stop with SIGTERM; its own namespace is removed.
External paid sources, PBP and renders are fixture outputs; official team/player
inference and the durable SQL queue run for real inside the isolated namespace.
"""
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import threading
import uuid

import pandas as pd
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
import uvicorn

from src import simlab_store as db

ROOT = Path("generated-artifacts/phase13")


def original():
    return psycopg.connect(os.environ["DATABASE_URL"],row_factory=dict_row)


def create_schema():
    name = "admin_e2e_"+uuid.uuid4().hex[:12]
    with original() as conn:
        conn.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(name)))
        tables = conn.execute("SELECT tablename FROM pg_tables WHERE schemaname='public' "
                              "AND tablename LIKE 'ledger_%' ORDER BY tablename").fetchall()
        for table in tables:
            t = table["tablename"]
            conn.execute(sql.SQL("CREATE TABLE {}.{} (LIKE public.{} INCLUDING ALL)").format(
                sql.Identifier(name),sql.Identifier(t),sql.Identifier(t)))
            columns = conn.execute("SELECT column_name FROM information_schema.columns "
                "WHERE table_schema='public' AND table_name=%s AND column_default LIKE 'nextval%%'",(t,)).fetchall()
            for col in columns:
                c = col["column_name"]
                sequence = f"{t}_{c}_seq"
                conn.execute(sql.SQL("CREATE SEQUENCE {}.{}").format(sql.Identifier(name),sql.Identifier(sequence)))
                conn.execute(sql.SQL("ALTER TABLE {}.{} ALTER COLUMN {} SET DEFAULT nextval({})").format(
                    sql.Identifier(name),sql.Identifier(t),sql.Identifier(c),
                    sql.Literal(f"{name}.{sequence}")))
            conn.execute(sql.SQL("INSERT INTO {}.{} OVERRIDING SYSTEM VALUE SELECT * FROM public.{}").format(
                sql.Identifier(name),sql.Identifier(t),sql.Identifier(t)))
            for col in columns:
                c = col["column_name"]
                conn.execute(sql.SQL("SELECT setval({},coalesce((SELECT max({})+1 FROM {}.{}),1),false)").format(
                    sql.Literal(f"{name}.{t}_{c}_seq"),sql.Identifier(c),sql.Identifier(name),sql.Identifier(t)))
        # All changes below are fixture setup, before installing cloned guards.
        conn.execute(sql.SQL("DELETE FROM {}.ledger_picks WHERE game_id='2026_09_JAX_BAL'").format(sql.Identifier(name)))
        conn.execute(sql.SQL("UPDATE {}.ledger_workflow_jobs SET status='done',slot=slot||':fixture-baseline'").format(sql.Identifier(name)))
        conn.execute(sql.SQL("UPDATE {}.ledger_shadow_runs SET kickoff_at=now()+interval '2 days'").format(sql.Identifier(name)))
        conn.execute(sql.SQL("UPDATE {}.ledger_shadow_props SET kickoff_at=now()+interval '2 days'").format(sql.Identifier(name)))
        conn.execute(sql.SQL("INSERT INTO {}.ledger_settings(name,payload) VALUES('admin_lock_owner',%s) "
            "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload").format(sql.Identifier(name)),
            (Jsonb({"owner":"web","test_fixture":True}),))
        functions = conn.execute("SELECT pg_get_functiondef(p.oid) definition FROM pg_proc p "
            "JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' "
            "AND p.proname LIKE 'ledger_%' AND p.prorettype='trigger'::regtype").fetchall()
        for row in functions:
            definition = row["definition"].replace("public.",name+".").replace("'public'",f"'{name}'")
            conn.execute(definition)
        triggers = conn.execute("SELECT pg_get_triggerdef(t.oid) definition FROM pg_trigger t "
            "JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace "
            "WHERE n.nspname='public' AND c.relname LIKE 'ledger_%' AND NOT t.tgisinternal").fetchall()
        for row in triggers:
            conn.execute(row["definition"].replace("public.",name+"."))
    return name


def drop_schema(name):
    if not re.fullmatch(r"admin_e2e_[a-f0-9]{12}",name):
        raise ValueError("Refusing cleanup of a non-test namespace")
    with original() as conn:
        conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(name)))


def fingerprint():
    with original() as conn:
        return conn.execute("SELECT md5(coalesce(string_agg(game_id||payload::text,'' ORDER BY game_id),'')) "
                            "AS digest FROM public.ledger_picks").fetchone()["digest"]


def configure(name, models, worker=True):
    # Never fall through to public tables. Missing fixture tables fail closed.
    from psycopg_pool import ConnectionPool
    pool = ConnectionPool(os.environ["DATABASE_URL"],min_size=1,max_size=4,
        kwargs={"row_factory":dict_row,"options":f"-csearch_path={name},pg_catalog"})
    db.connect = pool.connection
    b = models.bundle
    old = b["bundle_id"]
    b["bundle_id"] = "e2e-"+old[:60]
    models.views[b["bundle_id"]] = models.views[old]
    day = (datetime.now(timezone.utc)+timedelta(days=1)).date().isoformat()
    for frame in (b["fixtures"],b["schedules"]):
        mask = frame.game_id.eq("2026_09_JAX_BAL")
        frame.loc[mask,"gameday"] = day
        frame.loc[mask,"gametime"] = "13:00"
    from src import publish_model, simlab_market, simlab_prop_market, simlab_scores
    from src import workflow_weekly, shadow_store, workflow_kit
    from src import workflow_worker, workflow_store as queue, workflow_run
    from src import workflow_assets
    from src import workflow_actions
    from src import public_lock_outbox
    public_lock_outbox.retry = lambda *a,**k:dict(fixture=True,published=False)
    from replit.object_storage import Client
    def blocked(*a,**k):
        raise RuntimeError("External storage writes are blocked in isolated testing")
    for method in ("upload_from_bytes","upload_from_text","upload_from_filename","delete","delete_many","copy"):
        if hasattr(Client,method):
            setattr(Client,method,blocked)
    os.environ.pop("ODDS_API_KEY",None)
    workflow_actions.publish_media = lambda *a,**k:dict(fixture=True,published=False)
    workflow_actions.publish_game = lambda *a,**k:dict(fixture=True,published=False)
    publish_model.load_model = lambda:b
    workflow_weekly.refresh_injuries = lambda *a,**k:b
    workflow_weekly.weekly = lambda *a,**k:dict(fixture=True,bundle_id=b["bundle_id"],published_at=b["published_at"])
    shadow_store.prepare = lambda *a,**k:None  # No PBP recalculation in UI tests.
    simlab_scores.refresh = lambda *a,**k:{"fixture":True,"refreshed":0}
    simlab_prop_market.refresh = lambda *a,**k:dict(fixture=True,credits_used=0,quotes=0,shadow_rows=0)
    simlab_prop_market.enabled = lambda:True
    def market(*a,**k):
        # Append fresh copies: cloned immutable guards remain fully enabled.
        now = datetime.now(timezone.utc)
        with db.connect() as conn:
            old = conn.execute("SELECT * FROM ledger_market_pulls WHERE status='success' AND reason<>'player_props' "
                               "ORDER BY pulled_at DESC LIMIT 1").fetchone()
            if not old:
                raise ValueError("No copied quote fixture is available")
            rows = conn.execute("SELECT * FROM ledger_market_quotes WHERE pull_id=%s",(old["id"],)).fetchall()
            pull = {**old,"id":uuid.uuid4(),"pulled_at":now}
            def insert(table,row):
                values = [Jsonb(v) if isinstance(v,(dict,list)) else v for v in row.values()]
                conn.execute(sql.SQL("INSERT INTO {}({}) VALUES({})").format(
                    sql.Identifier(table),sql.SQL(",").join(map(sql.Identifier,row)),
                    sql.SQL(",").join(sql.Placeholder() for _ in row)),values)
            insert("ledger_market_pulls",pull)
            for row in rows:
                row = {k:v for k,v in row.items() if k!="id"}
                row.update(pull_id=pull["id"],pulled_at=now,source_updated_at=now)
                insert("ledger_market_quotes",row)
        return dict(fixture=True,credits_used=0,pull_id=str(pull["id"]),pulled_at=now.isoformat())
    simlab_market.refresh = market
    media = ROOT/"fixture-media"
    media.mkdir(parents=True,exist_ok=True)
    from PIL import Image,ImageDraw
    image = Image.new("RGB",(640,360),"#123b2a")
    ImageDraw.Draw(image).text((30,170),"Isolated UI fixture — not an official pick",fill="white")
    image.save(media/"fixture.png")
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-loop","1","-i",
        str(media/"fixture.png"),"-t","1","-c:v","libx264","-pix_fmt","yuv420p",
        str(media/"fixture.mp4")],check=True,timeout=30)
    assets = [dict(name=p.name,mime="image/png" if p.suffix==".png" else "video/mp4",
                   object="fixture/"+p.name,sha256=hashlib.sha256(p.read_bytes()).hexdigest())
              for p in (media/"fixture.png",media/"fixture.mp4")]
    previous = workflow_assets.asset_bytes
    workflow_assets.asset_bytes = lambda asset: (
        (media/Path(asset["object"]).name).read_bytes() if asset.get("object","").startswith("fixture/") else previous(asset))
    # Recap browser tests persist metadata only in the isolated schema.
    # Never render/upload to real App Storage from this fixture.
    from src import recap
    def fixture_recap(bundle,season,week,scope):
        from uuid import uuid4
        from psycopg.types.json import Jsonb
        identifier=uuid4().hex
        pictures=[dict(assets[0],url=f"/api/admin/recaps/{identifier}/assets/0",width=1080,height=1350)]
        result=dict(id=identifier,season=season,week=week,scope=scope,
                    generated_at=datetime.now(timezone.utc).isoformat(),posted_at=None,assets=pictures)
        with db.connect() as conn:
            conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",("recap:"+identifier,Jsonb(result)))
        return result
    recap.generate=fixture_recap
    recap.after_grading=lambda bundle:None
    def kit(job,bundle):
        official = queue.latest_official(job["game_id"])
        return dict(fixture=True,official_job_id=official["id"],
                    posts=[{"section":"Fixture post","text":"Isolated UI test — not an official pick."}],
                    assets=assets,notes=["Synthetic UI-test media; no engine replay was rendered."])
    workflow_kit.generate = kit
    def execute(job):
        queue.update(job["id"],status="running",progress=.1,message="Isolated fixture job")
        workflow_run.main(job["id"])
    workflow_worker.execute = execute
    workflow_worker.LOCK = int(uuid.uuid4().hex[:7],16)
    stop = threading.Event()
    stop.pool = pool
    def loop():
        while not stop.wait(.3):
            try:
                workflow_worker.tick()
            except Exception as exc:
                print("Fixture worker:",type(exc).__name__,flush=True)
    thread = threading.Thread(target=loop,daemon=True)
    if worker:
        thread.start()
    return stop


def main():
    import signal
    if os.getenv("REPLIT_DEPLOYMENT") or os.getenv("NODE_ENV") == "production":
        raise SystemExit("Fixture server is forbidden in production")
    if not os.getenv("ADMIN_TEST_PASSWORD"):
        raise SystemExit("ADMIN_TEST_PASSWORD is required; no APP_PASSWORD fallback")
    ROOT.mkdir(parents=True,exist_ok=True)
    def terminate(*_):
        raise KeyboardInterrupt()
    signal.signal(signal.SIGTERM,terminate)
    before = fingerprint()
    from src.admin_models import ModelCache
    from src.admin_service import AdminService
    from src.admin_api import create_app
    from src import admin_auth
    models = ModelCache()
    models.reload()
    name = create_schema()
    stop = None
    try:
        stop = configure(name,models)
        # The override exists only inside this explicitly non-production process.
        admin_auth.test_mode = lambda:True
        service = AdminService(models)
        # Optional one-shot CPU profile: no request bodies, SQL values, cookies,
        # or credentials are written to the profiling artifact.
        import sys
        if "--profile-save" in sys.argv:
            import cProfile
            import pstats
            class ProfiledService(AdminService):
                profiled = False
                def command(self,command):
                    if command["action"] != "save_inputs" or self.profiled:
                        return super().command(command)
                    self.profiled = True
                    profiler = cProfile.Profile()
                    result = profiler.runcall(super().command,command)
                    stats = pstats.Stats(profiler).stats
                    rows = [dict(file=f,line=line,function=fn,calls=v[1],self_ms=v[2]*1000,total_ms=v[3]*1000)
                            for (f,line,fn),v in stats.items()]
                    (ROOT/"save-handler-profile.json").write_text(json.dumps(
                        sorted(rows,key=lambda r:r["total_ms"],reverse=True)[:40],indent=2))
                    return result
            service = ProfiledService(models)
        service.prewarm()
        app = create_app(service,warm=False)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port = sock.getsockname()[1]
        (ROOT/"e2e-runtime.json").write_text(json.dumps(dict(port=port,schema=name,pid=os.getpid())))
        print("Isolated fixture ready",name,flush=True)
        uvicorn.run(app,host="127.0.0.1",port=port,access_log=False)
    finally:
        if stop:
            stop.set()
            stop.pool.close()
        (ROOT/"e2e-runtime.json").unlink(missing_ok=True)
        drop_schema(name)
        after = fingerprint()
        (ROOT/"e2e-isolation.json").write_text(json.dumps(dict(public_picks_unchanged=before==after,
            before=before,after=after,test_schema_removed=True),indent=2))
        if before != after:
            raise RuntimeError("Public pick fingerprint changed during the test window; investigate")


if __name__ == "__main__":
    main()
