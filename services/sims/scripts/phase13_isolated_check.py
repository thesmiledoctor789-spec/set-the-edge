"""Real private-API/queue/SQL checks in a disposable development namespace."""
import copy
import json
import os
from pathlib import Path
import time
from fastapi.testclient import TestClient
from scripts.admin_e2e_fixture import create_schema,drop_schema,fingerprint,configure
from src.admin_models import ModelCache
from src.admin_service import AdminService
from src.admin_api import create_app
from src import admin_auth,workflow_store as jobs,workflow_run,simlab_store as db


def form(inputs):
    value = copy.deepcopy(inputs)
    value["weather"] = {k:value["weather"][k] for k in ("temperature","wind","precipitation","roof")}
    value["players"] = [{k:p[k] for k in ("team","player_name","status","tier","share_multiplier")} for p in value["players"]]
    return value


def main():
    if os.getenv("REPLIT_DEPLOYMENT") or os.getenv("NODE_ENV")=="production":
        raise SystemExit("Development-only verification")
    report, timings = {}, {}
    before = fingerprint()
    models = ModelCache()
    models.reload()
    name = create_schema()
    stop = None
    try:
        stop = configure(name,models,worker=False)
        admin_auth.test_mode = lambda:True
        service = AdminService(models)
        sessions = admin_auth.Sessions()
        with TestClient(create_app(service,sessions,warm=False),base_url="https://testserver") as client:
            login = client.post("/api/admin/login",json={"password":os.environ["ADMIN_TEST_PASSWORD"]})
            assert login.status_code==200, "Test login failed"
            headers = {"X-CSRF-Token":login.json()["csrf"]}
            def command(action,**fields):
                start = time.perf_counter()
                response = client.post("/api/admin/commands",headers=headers,json=dict(action=action,**fields))
                timings[action] = round((time.perf_counter()-start)*1000,1)
                if response.status_code!=200:
                    raise AssertionError(action+": "+response.text)
                return response.json()
            def execute(result):
                jid = result["job_id"]
                jobs.update(jid,status="running")
                workflow_run.main(jid)
                job = jobs.get(jid)
                if job["status"] not in ("done","needs_review"):
                    raise AssertionError(str(job.get("error")))
                service.clear()
                return job
            gid = "2026_09_BUF_MIN"
            inputs = form(service.defaults(models.get(),gid))
            inputs["weather"].update(temperature=68,wind=4,precipitation=0,roof="closed")
            inputs.update(manual_spread=-3.5,manual_total=46.5)
            command("save_inputs",game_id=gid,inputs=inputs)
            execute(command("market",game_id=gid))
            execute(command("simulate",game_id=gid,inputs=inputs))
            assert form(service.game(gid)["inputs"])["manual_spread"]==-3.5
            report["save_sim_persist"] = True
            command("review_lock",game_id=gid,inputs=form(service.game(gid)["inputs"]))
            report["review_after_manual_sim"] = True
            execute(command("stage",game_id=gid,stage="final"))
            latest = form(service.game(gid)["inputs"])
            saved = service.saved([gid])[gid]
            assert latest["manual_spread"] == saved["inputs"].get("manual_spread")
            assert latest["manual_total"] == saved["inputs"].get("manual_total")
            review = command("review_lock",game_id=gid,inputs=latest)["review"]
            report["review_after_final"] = True
            execute(command("lock",game_id=gid,inputs=latest,review=review,confirmed=True))
            report["isolated_lock"] = True
            rejected = False
            try:
                with db.connect() as conn:
                    assert conn.execute("SELECT 1 FROM ledger_picks WHERE game_id=%s",(gid,)).fetchone()
                    conn.execute("UPDATE ledger_picks SET payload=payload||'{\"illegal_test_change\":true}'::jsonb "
                                 "WHERE game_id=%s",(gid,))
            except Exception as exc:
                rejected = getattr(exc,"sqlstate",None) == "P0001"
                report["immutable_refusal"] = str(exc)[:120]
            assert rejected,"Cloned immutable trigger did not reject mutation"
            report["immutable_trigger_refusal"] = True
            game = service.game(gid)
            player = next(p for p in game["roster"] if p["player_name"]==latest["qbs"][p["team"]])
            command("manual_prop",game_id=gid,prop=dict(player_id=player["player_id"],
                player_name=player["player_name"],team=player["team"],stat="passing_yards",line=220.5,
                over_price=-110,under_price=-110,book="Fixture Book"))
            report["manual_prop"] = True
            execute(command("props",game_id=gid,confirmed=True))
            report["props_fixture_job"] = True
            kit = execute(command("kit",game_id=gid))
            command("posted",game_id=gid,job_id=kit["id"],confirmed=True)
            assert service.game(gid)["kit"]["result"]["posted_at"]
            report["kit_posted_persistence"] = True
            for path in ("state","record","shadow","diagnostics","market","games/"+gid):
                assert client.get("/api/admin/"+path).status_code==200
            report["all_read_routes"] = True
            assert client.post("/api/admin/commands",json={"action":"scores"}).status_code==403
            client.delete("/api/admin/session",headers=headers)
            assert client.get("/api/admin/shadow").status_code==401
            report["csrf_logout_private_gate"] = True
    except Exception as exc:
        report["failure"] = type(exc).__name__+": "+str(exc)
        raise
    finally:
        if stop:
            stop.set()
            stop.pool.close()
        drop_schema(name)
        report["original_picks_unchanged"] = before==fingerprint()
        report["test_schema_removed"] = True
        report["handler_ms"] = timings
        report["scope"] = "Isolated real API/queue/SQL; external providers, publication, PBP and renders are fixtures."
        Path("generated-artifacts/phase13").mkdir(parents=True,exist_ok=True)
        Path("generated-artifacts/phase13/isolated-api-report.json").write_text(json.dumps(report,indent=2))
        print(json.dumps(report,indent=2))


if __name__=="__main__":
    main()
