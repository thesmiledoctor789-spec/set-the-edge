"""Stage actions use the unchanged official inference and publication functions."""
import copy
import os
from pathlib import Path
import shutil
from datetime import datetime, timezone, timedelta

import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab, simlab_store as db, workflow_store as queue
from src.workflow_assets import asset_bytes


def runtime_status():
    limit = None
    for path in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
        try:
            value = Path(path).read_text().strip()
            if value != "max":
                limit = round(int(value)/1024**2)
                break
        except (OSError, ValueError):
            pass
    return dict(runtime="Deployment" if os.getenv("REPLIT_DEPLOYMENT") == "1" else "Workspace",
                scheduler_enabled=os.getenv("WORKFLOW_ENABLED", "false").lower() == "true",
                node=bool(shutil.which("node")), ffmpeg=bool(shutil.which("ffmpeg")),
                chromium=bool(shutil.which("chromium") or shutil.which("chromium-browser")),
                memory_limit_mb=limit, serial_jobs=False,
                worker_lanes=["compute", "media", "operations"])


def market(bundle, reason):
    from src.simlab_market import refresh
    # A successful recent pull covers simultaneous games; failed attempts never do.
    with db.connect() as conn:
        recent = conn.execute("SELECT 1 FROM ledger_market_pulls WHERE status='success' "
                              "AND pulled_at>=now()-interval '5 minutes' LIMIT 1").fetchone()
    if recent:
        return {"shared_recent_pull": True}
    return refresh(bundle, reason=reason)


def stage_props(job, bundle, game):
    """Paid props only at Final/game-day, never Initial/News or kit generation."""
    from src import simlab_prop_market
    if job["kind"] not in ("final", "game_day") or not simlab_prop_market.enabled():
        return None
    players = []
    for team in (game.home_team, game.away_team):
        players.extend(simlab.roster(bundle, team).assign(team=team).to_dict("records"))
    try:
        result = simlab_prop_market.refresh(game, players, stage=job["kind"])
        queue.log(job["id"], f"Private API props: {result}")
        return result
    except ValueError as exc:
        if "within five minutes" in str(exc):
            # Honor (never bypass) the existing quota/cooldown guard. A long
            # Final simulation can outlive the team-pull batch window.
            from src.prediction_log import kickoff_time
            at = datetime.now(timezone.utc) + timedelta(minutes=5, seconds=2)
            if kickoff_time(game) and at < kickoff_time(game):
                with db.connect() as conn:
                    shadow = conn.execute("SELECT id FROM ledger_shadow_runs WHERE game_id=%s "
                        "ORDER BY recorded_at DESC LIMIT 1", (game.game_id,)).fetchone()
                deferred = queue.enqueue("admin", bundle["season"], bundle["week"], game.game_id,
                    slot=f"stage-props:{job['id']}", planned_at=at,
                    payload=dict(admin_action="props", confirmed=True, source_stage=job["kind"],
                                 bundle_id=bundle["bundle_id"],
                                 shadow_run_id=shadow["id"] if shadow else None))
                queue.log(job["id"], "Player props scheduled after the five-minute quota cooldown.")
                return dict(deferred_job_id=deferred, scheduled_at=at.isoformat(),
                            message="Props scheduled after quota cooldown")
        # The stage remains saved, with a visible, retryable market failure.
        warning = f"Player prop pull failed: {exc}"
        queue.log(job["id"], warning)
        return {"warning": warning}


def run_stage(job, bundle, *, sources_refreshed=False):
    gid, kind = job["game_id"], job["kind"]
    if kind == "final" and not sources_refreshed:
        from src.sim_day import prepare
        bundle = prepare(bundle["season"], bundle["week"])
    game = simlab.fixture(bundle, gid)
    simlab.assert_ready(bundle, game)
    if kind != "game_day":
        from src.trade_adjustments import require_qb_check
        require_qb_check(bundle, game)
    if kind == "news" and not job["payload"].get("confirmed"):
        raise ValueError("News re-sim requires confirmation")
    queue.update(job["id"], progress=.15, message="Pulling quota-guarded market lines")
    market_warning = None
    try:
        market(bundle, "workflow "+kind)
    except RuntimeError as exc:
        if kind == "final":
            raise ValueError("Final needs fresh lines first. "+str(exc)) from None
        if "credits remain" not in str(exc) and "remaining Odds API credits" not in str(exc):
            raise
        market_warning = "Market pull skipped: insufficient or unverifiable quota. Saved lines retain their original timestamp."
        queue.log(job["id"], market_warning)
    if kind == "game_day":
        prop_result = stage_props(job, bundle, game)
        # Market only. The kit consumes Final/News, not this new line as a new sim.
        if queue.latest_official(gid) is None:
            return dict(kit_job_id=None, kit_status="blocked", market_warning=market_warning,
                        player_props=prop_result,
                        message="Market pull checked. Blocked: run Final first")
        kit_id = queue.enqueue("kit", bundle["season"], bundle["week"], gid,
                               slot=f"game-day-kit:{job['id']}")
        return dict(kit_job_id=kit_id, market_warning=market_warning, player_props=prop_result,
                    message="Market pull checked; post kit queued")
    from src.simlab_market import quotes as market_quotes
    quotes = market_quotes(bundle, pd.DataFrame([game]))
    inputs = simlab.default_inputs(bundle, gid)
    # Compare against the actual captured market, not the bundle's older quote.
    q = quotes.iloc[0].to_dict() if len(quotes) else {}
    if kind == "final":
        from src.market_freshness import require as require_fresh
        require_fresh(q, hours=5/60)
    inputs["manual_spread"] = q.get("consensus_spread")
    inputs["manual_total"] = q.get("consensus_total")
    queue.update(job["id"], progress=.35, message="Running official team and player simulation")
    run_key = f"workflow:{job['id']}"
    with db.connect() as conn:
        prior = conn.execute("SELECT * FROM ledger_simulation_history WHERE run_key=%s", (run_key,)).fetchone()
    result = prior["results"] if prior else simlab.simulate(bundle, gid, copy.deepcopy(inputs))
    if not prior:
        result["market"].update(spread=q.get("consensus_spread"), total=q.get("consensus_total"),
                                quoted_at=q.get("odds_pull_timestamp"),
                                consensus_home_moneyline=q.get("consensus_home_moneyline"),
                                consensus_away_moneyline=q.get("consensus_away_moneyline"))
    from src.simlab_leans import current
    leans = current(game, result)
    snapshot = dict(simmed_at=result["simmed_at"], summary=result["summary"],
                    inputs=result["inputs"], market=result.get("market", {}), leans=leans,
                    official=result, bundle_id=bundle["bundle_id"], market_warning=market_warning)
    from src.final_identity import fingerprint
    snapshot["input_fingerprint"] = fingerprint(result["inputs"])
    queue.log(job["id"], f"Final provenance: bundle={bundle['bundle_id']}; "
              f"input_fingerprint={snapshot['input_fingerprint']}")
    # Keep the complete input status snapshot for Initial-to-Final review, not
    # just skill players who happened to receive a projected stat line.
    from src.simlab_availability import parsed_overrides
    overrides = parsed_overrides(bundle, result["inputs"])
    availability = []
    for team in (game.home_team, game.away_team):
        people = bundle["effects"].layer.snapshot(bundle["season"], bundle["week"], team,
                                                  historical=False, overrides=overrides)
        availability.extend(people[[c for c in ("player_id", "player_name", "team", "unit",
                                               "is_out", "injury_status") if c in people]].to_dict("records"))
    snapshot["availability"] = availability
    # Private, independently stored shadow evidence. Never attach these values
    # to the stage result consumed by publishing, post kits or threads.
    from src import shadow_store
    shadow = shadow_store.prepare(job, bundle, game, result, q)
    if shadow and not prior and shadow["payload"].get("td_scorers"):
        result["td_scorers"] = shadow["payload"]["td_scorers"]
        snapshot["leans"] = current(game, result)
    with db.connect() as conn:
        shadow_store.append(shadow, conn)
        if not prior:
            db.append_simulation(gid, bundle["bundle_id"], result["inputs"], result,
                                 provenance={"workflow_stage": kind, "workflow_job_id": job["id"]},
                                 run_key=run_key, conn=conn)
            conn.execute("INSERT INTO ledger_simulations(game_id,bundle_id,inputs,baseline,results) "
                         "VALUES(%s,%s,%s,%s,%s) ON CONFLICT(game_id) DO UPDATE SET "
                         "bundle_id=EXCLUDED.bundle_id,inputs=EXCLUDED.inputs,results=EXCLUDED.results,"
                         "simmed_at=now()",
                         (gid, bundle["bundle_id"], Jsonb(result["inputs"]), Jsonb(result), Jsonb(result)))
        # Stage snapshot and history commit atomically; a retry cannot relabel Initial.
        conn.execute("UPDATE ledger_workflow_jobs SET result=%s,status=%s,finished_at=now(),"
                     "progress=1,message=%s WHERE id=%s",
                     (Jsonb(db.safe_json(snapshot)), "needs_review" if kind in {"final", "news"} else "done",
                      "Review overrides and lock manually" if kind in {"final", "news"} else "Initial saved privately",
                      job["id"]))
    # Sync existing first-sim evidence without overwriting a lock.
    from src.simlab_market_clv import sync
    try:
        sync(bundle, [gid])
    except Exception:
        queue.log(job["id"], "Simulation saved; CLV evidence sync needs a retry from Market Data.")
    prop_result = stage_props(job, bundle, game)
    snapshot["player_props"] = prop_result
    queue.update(job["id"], result=snapshot)
    # Private pull accounting belongs to the job log, never the public kit.
    if prop_result and prop_result.get("warning"):
        queue.update(job["id"], message="Stage saved; player props need attention. See job log.")
    return snapshot


def changes(game_id):
    initial = queue.latest_stage(game_id, "initial")
    final = queue.latest_official(game_id)
    if not initial or not final:
        return []
    a, b = initial["result"], final["result"]
    rows = []
    for field in ("projected_margin", "projected_total", "home_cover_probability", "over_probability"):
        rows.append(dict(Field=field.replace("_", " ").title(), Initial=a["summary"].get(field),
                         Final=b["summary"].get(field)))
    for field in ("qbs", "players"):
        rows.append(dict(Field=field.title(), Initial=a["inputs"].get(field), Final=b["inputs"].get(field)))
    rows.append(dict(Field="Leans", Initial=a.get("leans"), Final=b.get("leans")))
    old = {(p.get("team"), p.get("player_id")): p for p in a.get("availability", [])}
    for player in b.get("availability", []):
        before = old.get((player.get("team"), player.get("player_id")), {})
        if before.get("is_out") != player.get("is_out") or before.get("injury_status") != player.get("injury_status"):
            rows.append(dict(Field=f"{player.get('team')} · {player.get('player_name')}",
                             Initial=before.get("injury_status") or ("Out" if before.get("is_out") else "In"),
                             Final=player.get("injury_status") or ("Out" if player.get("is_out") else "In")))
    return rows


def publish_game(bundle, game_id):
    """Explicit Publish, or an existing lock, authorizes replay assets only."""
    from src.public_publish import publish
    count = publish(bundle, [game_id])
    approve_media(game_id, explicit=True)
    publish_media(game_id)
    return count


def approve_media(game_id, *, explicit=False):
    stage = queue.latest_official(game_id)
    if stage:
        with db.connect() as conn:
            conn.execute("INSERT INTO ledger_workflow_media_approval(game_id,official_job_id) VALUES(%s,%s) "
                         "ON CONFLICT(game_id) DO UPDATE SET "
                         "official_job_id=CASE WHEN %s THEN EXCLUDED.official_job_id "
                         "ELSE ledger_workflow_media_approval.official_job_id END,"
                         "approved_at=CASE WHEN %s THEN now() ELSE ledger_workflow_media_approval.approved_at END",
                         (game_id, stage["id"], explicit, explicit))


def after_lock(game_id):
    approve_media(game_id)
    publish_media(game_id)


def publish_media(game_id):
    kit = queue.latest_kit(game_id)
    if not kit:
        return False
    official = queue.latest_official(game_id)
    if not official or kit["result"].get("official_job_id") != official["id"]:
        return False
    with db.connect() as conn:
        approved = conn.execute("SELECT 1 FROM ledger_workflow_media_approval WHERE game_id=%s "
                                "AND official_job_id=%s", (game_id, kit["result"]["official_job_id"])).fetchone()
        prior = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s "
                             "ORDER BY id DESC LIMIT 1", (game_id,)).fetchone()
        # A newer private News sim must not replace a publicly reviewed forecast/replay.
        if not prior or not approved:
            return False
        payload = copy.deepcopy(prior["payload"])
        if payload.get("simulated_at") != kit["result"]["simmed_at"]:
            # Lock confirmation performs fresh deterministic inference. Its exact
            # timestamp differs from Final, so require identical official headline
            # values AND a pinned approval, not merely a game-id match.
            saved = official["result"]["summary"]
            for field in ("projected_margin", "projected_total", "win_probability_home",
                          "home_points_median", "away_points_median"):
                a, b = payload.get("summary", {}).get(field), saved.get(field)
                if a is None or b is None or abs(float(a)-float(b)) > 1e-9:
                    return False
        allowed = [a for a in kit["result"]["assets"] if
                   "_highlight_" in a["name"] or a["name"].endswith("link_preview.png")]
        payload["system_update"] = True  # Media cannot reopen the pick policy/freeze.
        payload["replay"] = dict(simmed_at=kit["result"]["simmed_at"], label="One representative simulated game",
                                 assets=allowed)
        from src.public_publish import insert
        insert(payload, conn)
    return True
