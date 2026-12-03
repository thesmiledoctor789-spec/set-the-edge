"""Display/action adapters. All inference, grading and locking stay in Python."""
import copy
from datetime import datetime, timezone
import threading
import time

import pandas as pd
from src import simlab, simlab_store as db, workflow_store as queue

ACTIONS = {"save_schedule", "save_inputs", "simulate", "simulate_week", "market", "props", "scores",
           "reload_bundle", "weekly", "injuries", "stage", "retry", "dismiss",
           "review_lock", "lock", "manual_prop", "shadow_prop", "kit", "posted", "publish",
           "maintenance", "cutover_check", "approve_cutover", "preview_publish_all", "publish_all_ready"}
LONG = {"simulate", "simulate_week", "market", "props", "scores", "reload_bundle", "lock", "publish"}
GAME_ACTIONS = {"save_inputs", "simulate", "props", "stage", "review_lock", "lock",
                "manual_prop", "shadow_prop", "kit", "posted", "publish"}


def clean(value):
    if isinstance(value, pd.DataFrame):
        value = value.to_dict("records")
    if isinstance(value, dict):
        return {str(k): clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    return db.safe_json(value)


def job_view(job, *, brief=False):
    result = job.get("result") or {}
    # Older actions returned scalar counts. Preserve that evidence without
    # allowing one historical job to take down every board/job-list request.
    if not isinstance(result, dict):
        result = {"value": result}
    # Never ship full simulation distributions for every row in the dashboard.
    result = {k: v for k, v in result.items() if k not in {"official", "official_by_game", "baseline", "availability"}}
    view = {**job, "result": result}
    if job.get("status") == "failed":
        from src.workflow_failure import reason
        from src.workflow_worker import redact
        view["failure_reason"] = reason(redact(str(job.get("error") or "")))
        logs = job.get("logs") or []
        if not isinstance(logs, list):
            logs = str(logs).splitlines()
        view["log_tail"] = [redact(str(line))[-2000:] for line in logs[-12:]]
    if brief:
        view.pop("logs", None)
        view["result"] = {k:v for k,v in result.items() if k in
                          {"simmed_at", "bundle_id", "message", "kit_status", "player_props", "version"}}
        if (job.get("payload") or {}).get("admin_action") == "publish_all_ready":
            view["result"].update({k: result[k] for k in ("published", "failed") if k in result})
            view["result"]["games"] = [
                {k: row.get(k) for k in ("game_id", "status", "message")}
                for row in result.get("games", [])]
    if job.get("kind") == "kit" and job.get("status") == "failed" and "Final" in str(job.get("error")):
        view.update(status="blocked", message="Blocked: run Final first")
    return view


def shadow_view(row):
    """Draws stay server-side for probability calculation, not in every page payload."""
    keep = {"forecasts","engine_version","engine_code_sha256","player_version",
            "sims","bundle_id","input_sha","home","away","as_of"}
    return {**row,"payload":{k:v for k,v in row.get("payload",{}).items() if k in keep}}


class AdminService:
    def __init__(self, models):
        self.models = models
        from src.bounded_cache import DisplayCache
        self.cache = DisplayCache()
        self.cache_lock = threading.Lock()
        self.refreshing = set()
        self.generation = 0
        # Bound expensive display builders, not just their database checkouts.
        # Polling several cold/stale pages must not spawn unbounded work.
        self.display_slots = threading.BoundedSemaphore(2)
        self.inflight = {}

    def memo(self, key, fn, ttl=1):
        with self.cache_lock:
            previous = self.cache.get(key)
            generation = self.generation
        if previous and time.monotonic()-previous[0] < ttl:
            return copy.deepcopy(previous[1])
        if previous:
            # Serve the last complete display view; refresh stale reads off the
            # request thread. Mutations still evict their views synchronously.
            with self.cache_lock:
                launch = key not in self.refreshing
                if launch:
                    launch = self.display_slots.acquire(blocking=False)
                if launch:
                    self.refreshing.add(key)
                generation = self.generation
            if launch:
                def refresh():
                    try:
                        value = clean(fn())
                        with self.cache_lock:
                            if generation == self.generation:
                                self.cache[key] = (time.monotonic(), value)
                    except Exception as exc:
                        import logging
                        logging.getLogger(__name__).warning("Display refresh failed (%s)",type(exc).__name__)
                    finally:
                        with self.cache_lock:
                            self.refreshing.discard(key)
                        self.display_slots.release()
                threading.Thread(target=refresh,daemon=True).start()
            return copy.deepcopy(previous[1])
        with self.cache_lock:
            flight_key = (generation, key)
            pending = self.inflight.get(flight_key)
            leader = pending is None
            if leader:
                pending = self.inflight[flight_key] = threading.Event()
        if not leader:
            if not pending.wait(5):
                raise RuntimeError("Display is loading; retry shortly.")
            with self.cache_lock:
                completed = self.cache.get(key)
                if generation != self.generation or completed is None:
                    raise RuntimeError("Display refresh unavailable; retry shortly.")
            return copy.deepcopy(completed[1])
        acquired = self.display_slots.acquire(blocking=False)
        try:
            if not acquired:
                raise RuntimeError("Display capacity reached; retry shortly.")
            result = clean(fn())
            with self.cache_lock:
                if generation == self.generation:
                    self.cache[key] = (time.monotonic(), result)
            return copy.deepcopy(result)
        finally:
            if acquired:
                self.display_slots.release()
            with self.cache_lock:
                self.inflight.pop(flight_key, None)
                pending.set()

    def clear(self, *, inputs_game=None):
        with self.cache_lock:
            if inputs_game:
                # Inputs don't change any saved simulation, record or lock.
                # Evict only this game's input snapshot; other sessions still
                # pick it up on their normal finite polling interval.
                for k in list(self.cache):
                    if k[0] == "inputs" and k[2] == inputs_game:
                        del self.cache[k]
            else:
                self.cache.clear()
            self.generation += 1

    def prewarm(self):
        """Materialize read-only views before accepting page traffic."""
        calls = [self.state,self.record,self.shadow,self.market,self.diagnostics]
        calls.extend(lambda gid=gid:self.game(gid) for gid in self.models.get()["fixtures"].game_id)
        for fn in calls:
            try:
                fn()
            except Exception as exc:
                import logging
                logging.getLogger(__name__).warning("Display prewarm failed (%s)",type(exc).__name__)

    def saved(self, game_ids):
        with db.connect() as conn:
            return {r["game_id"]: r for r in conn.execute(
                "SELECT * FROM ledger_simulations WHERE game_id=ANY(%s)", (list(game_ids),))}

    @staticmethod
    def comparison(preference, saved):
        """A new completed sim owns displayed comparison lines until edited again."""
        stamp = (saved or {}).get("results",{}).get("simmed_at")
        source = preference if preference and preference.get("base_simmed_at") == stamp else (
            (saved or {}).get("inputs") or preference or {})
        return {k:source.get(k) for k in ("manual_spread","manual_total")}

    def defaults(self, b, gid):
        # Start with startup-cached weather; read live saved overrides, no source I/O.
        game = simlab.fixture(b, gid)
        inputs = copy.deepcopy(self.models.inputs(b, gid))
        saved = self.saved([gid]).get(gid)
        # The automatic forecast used by the completed sim is its input, not
        # the API process's independently fetched startup forecast. Explicit
        # saved weather below still takes precedence.
        if saved and saved["bundle_id"] == b["bundle_id"]:
            captured = saved.get("inputs", {}).get("weather")
            if captured:
                inputs["weather"] = copy.deepcopy(captured)
        qbs = db.overrides("qb", b["season"], b["week"])
        for row in qbs.to_dict("records"):
            if row["team"] in inputs["qbs"]:
                inputs["qbs"][row["team"]] = row["qb_name"]
        players = db.overrides("player", b["season"], b["week"])
        inputs["players"] = clean(players.loc[players.team.isin([game.home_team, game.away_team])])
        weather = db.weather(gid)
        if weather and "manual" in weather.get("source", "manual").lower():
            inputs["weather"].update(weather)
        with db.connect() as conn:
            row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                               ("admin_comparison:"+gid,)).fetchone()
        inputs.update(self.comparison(row["payload"] if row else None,saved))
        return inputs

    @staticmethod
    def save_comparison(gid, inputs):
        from psycopg.types.json import Jsonb
        value = {k:inputs.get(k) for k in ("manual_spread","manual_total")}
        with db.connect() as conn:
            conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,"
                         "%s::jsonb || jsonb_build_object('base_simmed_at',"
                         "(SELECT results->>'simmed_at' FROM ledger_simulations WHERE game_id=%s))) "
                         "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload",
                         ("admin_comparison:"+gid,Jsonb(value),gid))

    def canonical_inputs(self,b,gid,inputs):
        """Rehydrate server-owned metadata lost by HTML forms, not lock guards."""
        current = self.defaults(b,gid)
        result = copy.deepcopy(inputs)
        result["weather"] = {**current["weather"],
            **{k:inputs["weather"][k] for k in ("temperature","wind","precipitation","roof")}}
        requested = {(r["team"],r["player_name"]):r for r in inputs.get("players",[])}
        people = []
        for known in current["players"]:
            key = (known["team"],known["player_name"])
            if key in requested:
                people.append({**known,**requested.pop(key)})
        people.extend(requested[k] for k in sorted(requested))
        result["players"] = people
        return result

    @staticmethod
    def stages(game, jobs, config=None):
        from src.workflow_plan import game_stages
        times = game_stages(game, config)
        result = {kind: dict(scheduled_at=at, status=next(
            (j["status"] for j in jobs if j["kind"] == kind and j["game_id"] == game.game_id), "scheduled"))
                for kind, at in times.items()}
        first=next((j for j in jobs if j["game_id"]==game.game_id and j["kind"]=="initial"),None)
        result["initial"]["scheduled_at"]=(first or {}).get("finished_at") or (first or {}).get("planned_at")
        result["initial"]["note"]="After prior-week finals and complete nflverse data"
        return result

    def state(self, season=None, week=None):
        b = self.models.get()
        season, week = int(season or b["season"]), int(week or b["week"])
        if not 2017 <= season <= 2100 or not 1 <= week <= 22:
            raise ValueError("Invalid season/week")
        def load():
            from src.admin_lock_authority import owner
            from src.simlab_market import status, quotes
            from src.simlab_scores import display_schedule
            from src.prediction_log import kickoff_time
            schedule = display_schedule(b)
            fixtures = schedule.loc[schedule.season.eq(season) & schedule.week.eq(week)]
            market_rows = quotes(b, fixtures) if len(fixtures) else pd.DataFrame()
            markets = {r["game_id"]: r for r in market_rows.to_dict("records")}
            jobs = queue.jobs(season, week)
            from src.workflow_settings import load as schedule_settings
            config = schedule_settings()
            saved = self.saved(fixtures.game_id)
            picks = {r["game_id"] for r in db.picks()}
            with db.connect() as conn:
                published = {r["game_id"]: r["published_at"] for r in conn.execute(
                    "SELECT game_id,max(published_at) AS published_at FROM ledger_public_versions "
                    "WHERE game_id=ANY(%s) GROUP BY game_id", (list(fixtures.game_id),)).fetchall()}
            now = datetime.now(timezone.utc)
            from src.admin_checklist import review_flags, qb_failure_fixes
            from src.simlab_leans import current as current_leans
            games = []
            for _, game in fixtures.iterrows():
                record = saved.get(game.game_id)
                result = record["results"] if record else None
                stages = self.stages(game, jobs, config)
                final = stages.get("final", {})
                due = final.get("scheduled_at")
                ko = kickoff_time(game)
                from src.official_public import status_for
                with db.connect() as score_conn:
                    shared_status=status_for(dict(game_id=game.game_id,grade=game.to_dict()),score_conn)
                complete = shared_status["state"] == "Final"
                locked = game.game_id in picks
                initial = next((j.get("result") for j in jobs if j["game_id"] == game.game_id
                                and j["kind"] == "initial" and j["status"] == "done"), None)
                leans = current_leans(game, result) if result else []
                latest = {**result, "leans": leans} if result else {}
                stage_snapshot = next((j.get("result") for j in jobs if j["game_id"] == game.game_id
                    and j["kind"] in ("final", "news") and
                    (j.get("result") or {}).get("simmed_at") == (result or {}).get("simmed_at")), None)
                if stage_snapshot:
                    latest["availability"] = stage_snapshot.get("availability", [])
                current_market = markets.get(game.game_id, {})
                latest["market"] = {"spread": current_market.get("consensus_spread"),
                                    "total": current_market.get("consensus_total")}
                flags = [] if locked or complete else review_flags(initial, latest)
                stale = bool(record and record["bundle_id"] != b["bundle_id"])
                final_reasons = ["No completed Final/News exists"]
                if not locked and not complete and result:
                    from src.final_identity import reasons
                    completed_job = max((j for j in jobs
                        if j["game_id"] == game.game_id and j["kind"] in ("final", "news")
                        and j["status"] in ("done", "needs_review")),
                        key=lambda j: (j.get("finished_at") or datetime.min.replace(tzinfo=timezone.utc), j["id"]),
                        default=None)
                    completed = (completed_job or {}).get("result") or {}
                    final_reasons = reasons(b["bundle_id"], completed,
                                            self.defaults(b, game.game_id), record)
                    for reason in final_reasons:
                        flags.append("Re-run Final: "+reason)
                from src.market_freshness import reason as market_reason
                publish_blockers = list(final_reasons)
                if not record:
                    publish_blockers.append("No saved simulation exists")
                if locked:
                    publish_blockers.append("Already published")
                if ko is None or ko <= now:
                    publish_blockers.append("Game has started or kickoff is unavailable")
                market_block = market_reason(current_market, now=now)
                if market_block:
                    publish_blockers.append(market_block)
                for value in stages.values():
                    if locked or complete or (value["status"] == "needs_review" and not flags):
                        value["status"] = "done"
                active = any(j["status"] in ("queued","running") and j["game_id"] == game.game_id for j in jobs)
                stage_job = next((j for j in jobs if j["game_id"] == game.game_id
                                  and j["kind"] in ("final","news")), None)
                failed = bool(stage_job and stage_job["status"] == "failed")
                blockers = [] if locked or complete else qb_failure_fixes(
                    stage_job, {game.home_team, game.away_team})
                publish_blockers.extend(blockers)
                publish_blockers.extend(b.get("errors") or [])
                display_status = ("Final" if complete else "Locked" if locked else "Running" if active
                                  else "Failed" if failed else "Needs your review" if flags
                                  else "Ready to lock" if result else "Scheduled")
                market = latest["market"]
                workflow_status = display_status
                display_status = shared_status["state"]
                games.append({**game.to_dict(), "kickoff": ko, "locked": game.game_id in picks,
                    "score_status": shared_status, "workflow_status": workflow_status,
                    "published_at": published.get(game.game_id),
                    "display_status": display_status, "review_flags": flags,
                    "publish_ready": not publish_blockers,
                    "publish_blockers": publish_blockers,
                    "final_current": not final_reasons and bool(record),
                    "lock_blockers": blockers,
                    "market_spread": market.get("spread"), "market_total": market.get("total"),
                    "top_lean": next((r for r in leans if r.get("market") in ("Spread","Total")
                                      and r.get("strength") != "No lean"), None),
                    "summary": result["summary"] if result else None,
                    "simmed_at": result["simmed_at"] if result else None,
                    "bundle_id": record["bundle_id"] if record else None,
                    "stale_bundle": stale,
                    "stages": stages, "final_due": bool(due and due <= now and ko and ko > now
                        and final.get("status") not in ("done", "needs_review", "queued", "running"))})
            from src.stale_overrides import flagged
            from src.simlab_market_schedule import info as market_info
            from src.market_freshness import max_hours
            market_state = status() or {}
            market_schedule = market_info(b)
            market_schedule.update(last_success_at=market_state.get("last_pulled_at"),
                last_error=market_state.get("last_error"), max_publish_age_hours=max_hours(),
                stale=not market_state.get("last_pulled_at") or
                (now-market_state["last_pulled_at"]).total_seconds() > max_hours()*3600)
            stale_overrides = flagged(b) if (season, week) == (b["season"], b["week"]) else []
            return dict(stale_overrides=stale_overrides, market_schedule=market_schedule,
                        bundle={k: b.get(k) for k in ("bundle_id", "season", "week", "published_at", "model_version", "errors")},
                        games=games, jobs=[job_view(j, brief=True) for j in jobs], credits=status() or {},
                        lock_owner=owner(), seasons=sorted(map(int,schedule.season.unique()), reverse=True),
                        weeks=sorted(map(int,schedule.loc[schedule.season.eq(season)].week.unique())),
                        selected_season=season, selected_week=week, schedule=config,
                        worker=self.worker_status())
        return self.memo(("state", b["bundle_id"], season, week), load)

    def game(self, gid):
        b = self.models.get()
        if gid not in set(b["fixtures"].game_id):
            return self.historical_game(b,gid)
        game = simlab.fixture(b, gid)
        def load():
            from src import simlab_leans, simlab_availability, simlab_market_data
            from src.simlab_prop_market import ESTIMATED_CREDITS
            from src.simlab_market import quote_rows
            from src.workflow_actions import changes
            from src import shadow_store
            from src.td_scorers import rank as td_rank
            saved = self.saved([gid]).get(gid)
            with db.connect() as conn:
                locked = bool(conn.execute("SELECT 1 FROM ledger_picks WHERE game_id=%s",(gid,)).fetchone())
            result = saved["results"] if saved else None
            baseline = saved["baseline"] if saved else None
            people = []
            for team in (game.away_team, game.home_team):
                roster = self.models.roster(b, team).copy()
                roster["team"] = team
                people.extend(clean(roster))
            jobs = [j for j in queue.jobs(b["season"], b["week"]) if j["game_id"] == gid or gid in (j.get("result") or {}).get("official_by_game",{})]
            kit = next((job_view(j) for j in jobs if j["kind"] == "kit" and j["status"] == "done"), None)
            if kit:
                with db.connect() as conn:
                    posted = conn.execute("SELECT kit_id,posted_at FROM ledger_workflow_posted WHERE game_id=%s",(gid,)).fetchone()
                kit["result"] = {**kit["result"],"posted_at":
                    posted["posted_at"] if posted and posted["kit_id"] == kit["id"] else None}
            lines = simlab_market_data.history(b, quote_rows([gid]))
            timeline = simlab_market_data.timeline(lines, game)
            from src.publication_runtime import timeline as publication_timeline
            from src.workflow_settings import load as publication_settings
            with db.connect() as conn:
                public_timeline = publication_timeline(game,jobs,conn,publication_settings())
                from src.official_public import status_for
                game_score_status=status_for(dict(game_id=gid,grade=game.to_dict()),conn)
            result_display = {k:v for k,v in result.items() if k != "lean_distributions"} if result else None
            baseline_display = {k:v for k,v in baseline.items() if k != "lean_distributions"} if baseline else None
            return dict(game={**game.to_dict(), "score_status":game_score_status,"display_status":game_score_status["state"], "locked":locked,"stale_bundle": bool(saved and saved["bundle_id"] != b["bundle_id"])},
                        roster=people, result=result_display, baseline=baseline_display,
                        publication_timeline=public_timeline,
                        jobs=[job_view(j) for j in jobs], stages=self.stages(game, jobs),
                        leans=simlab_leans.current(game, result) if result else [],
                        td_leans=td_rank(result,simlab_leans.prop_quotes(gid)) if result else [],
                        line_history=timeline, props=simlab_leans.prop_quotes(gid),prop_credits_per_game=ESTIMATED_CREDITS,
                        shadow=[shadow_view(r) for r in shadow_store.runs(b["season"]) if r["game_id"] == gid],
                        changes=changes(gid), kit=kit,
                        carry_split=[p for p in (result or {}).get("players", []) if p["position"] in ("QB", "RB")],
                        availability=simlab_availability.comparison(result, baseline) if result else {})
        view = self.memo(("game", b["bundle_id"], gid), load)
        # A save changes only inputs, not saved results, charts or provenance.
        # Reloads read fresh committed overrides without rebuilding those views.
        view["inputs"] = self.memo(("inputs", b["bundle_id"], gid), lambda: self.defaults(b, gid))
        return view

    def historical_game(self,b,gid):
        schedule = b["schedules"]
        rows = schedule.loc[schedule.game_id.eq(gid)]
        if rows.empty:
            raise ValueError("Unknown game")
        game = rows.iloc[0]
        def load():
            from src import simlab_market_data,simlab_leans,simlab_availability
            from src.simlab_market import quote_rows
            saved = self.saved([gid]).get(gid)
            result = saved["results"] if saved else None
            baseline = saved["baseline"] if saved else None
            jobs = [job_view(j) for j in queue.jobs(int(game.season),int(game.week)) if j["game_id"]==gid]
            return dict(game={**game.to_dict(),"historical":True},inputs=saved["inputs"] if saved else {},
                result=result,baseline=baseline,roster=[],jobs=jobs,stages=self.stages(game,jobs),
                leans=simlab_leans.current(game,result) if result else [],
                line_history=simlab_market_data.timeline(simlab_market_data.history(b,quote_rows([gid])),game),
                props=simlab_leans.prop_quotes(gid),shadow=[],changes={},
                kit=next((j for j in jobs if j["kind"]=="kit" and j["status"]=="done"),None),
                carry_split=[p for p in (result or {}).get("players",[]) if p["position"] in ("QB","RB")],
                availability=simlab_availability.comparison(result,baseline) if result else {})
        return self.memo(("history",b["bundle_id"],gid),load,5)

    def record(self):
        b = self.models.get()
        def load():
            from src import simlab_record as rec, simlab_market_data as data
            from src.simlab_market import quote_rows
            from src.simlab_market_clv import records
            from src.simlab_scores import display_schedule
            schedule = display_schedule(b)
            history = data.history(b, quote_rows())
            graded = rec.grade_record(schedule, db.picks(), db.observations(b["season"]), history)
            with db.connect() as conn:
                milestones = conn.execute("SELECT * FROM ledger_market_milestones WHERE game_id=ANY(%s)",
                                          (list(schedule.game_id),)).fetchall()
                td_rows = [r["payload"] for r in conn.execute(
                    "SELECT payload FROM ledger_lean_grades WHERE market='TD scorers' AND game_id=ANY(%s)",
                    (list(schedule.game_id),))]
            from src.td_scorers import record_summary as td_summary
            from src.props_records import collect
            from src.recap import listed
            prop_data=collect(b)
            from src.publication_schedule import clv_rows
            with db.connect() as conn:
                publication_clv=clv_rows(conn)
            from src.official_record import published, rows as official_rows, totals as official_totals
            public_games = published()
            public_rows = official_rows(public_games)
            return dict(rows=public_rows, summary=official_totals(public_games, []),
                        tiers=[dict(tier="Published", games=len(public_rows))],
                        weeks=[dict(season=s, week=w, **official_totals(
                            [g for g in public_games if g["season"] == s and g["week"] == w], []))
                            for s,w in sorted({(r["season"],r["week"]) for r in public_rows})],
                        private_research=dict(label="Private research — not official totals",
                            tiers=rec.record_summary(graded, "tier") if len(graded) else [],
                            versions=rec.record_summary(graded, "model_version") if len(graded) else [],
                            edges=rec.edge_summary(graded)),
                        clv=records(b, milestones), publication_clv=publication_clv,
                        td_record=td_summary(td_rows),recaps=listed(),**prop_data)
        return self.memo(("record", b["bundle_id"]), load, 5)

    def shadow(self):
        b = self.models.get()
        def load():
            from src import shadow_store, shadow_report as report
            from src.simlab_scores import display_schedule
            from src.simlab_market import quote_rows
            schedule = display_schedule(b)
            runs = shadow_store.runs(b["season"])
            selected = report.select_runs(runs)
            quotes = quote_rows()
            closings = {g.game_id: report.closing_market(b, g, quotes) for _, g in schedule.iterrows()
                        if g.game_id in {r["game_id"] for r in selected}}
            bets, errors = report.game_grades(selected, schedule, closings)
            finals = set(schedule.loc[schedule.home_score.notna() & schedule.away_score.notna(),"game_id"])
            props = shadow_store.props(b["season"])
            graded_props = report.prop_grades(props, shadow_store.actuals(b["season"]), finals)
            return dict(runs=[shadow_view(r) for r in runs], bets=bets, errors=errors, summary=report.summary(bets),
                        calibration=report.calibration(bets), props=props, prop_results=graded_props,
                        prop_summary=report.summary(graded_props,("track",)),
                        prop_by_week=report.summary(graded_props,("week","track")),
                        prop_by_stat=report.summary(graded_props,("track","stat")),
                        prop_by_edge=report.summary(graded_props,("track","edge_band")),
                        prop_calibration=report.calibration(graded_props),
                        private=True, backfill=False)
        return self.memo(("shadow", b["bundle_id"]), load, 5)

    def diagnostics(self):
        # Display only. Lock entry points still perform their own live safety
        # checks; this short cache cannot authorize a lock.
        return self.memo(("diagnostics",), self._diagnostics, ttl=3)

    @staticmethod
    def worker_status():
        from src.workflow_health import status
        return clean(status())

    def _diagnostics(self):
        from src.database_security import report
        from src.workflow_actions import runtime_status
        from src.admin_lock_authority import owner
        checks = clean(report())
        from src.admin_queue_schema import check as queue_schema_check
        try:
            queue_schema = queue_schema_check()
        except Exception:
            queue_schema = dict(ok=False, details="Queue compatibility check unavailable; job kinds are unknown.")
        checks.append(dict(Category="Schema", Requirement="Admin durable queue kind",
                           Status="PASS" if queue_schema["ok"] else "FAIL",
                           Details=queue_schema["details"]))
        from src.process_monitor import snapshot
        resources = snapshot()
        return clean(dict(checks=checks, checked_at=datetime.now(timezone.utc),
                          resources=resources,
                          worker=self.worker_status(),
                          runtime=runtime_status(), lock_owner=owner(),
                          bundle_error=self.models.error, loaded_at=self.models.loaded_at,
                          cutover_approved=owner() == "web"))

    def market(self):
        b = self.models.get()
        from src.simlab_market import status, schedule_info
        from src.workflow_plan import credit_plan
        from src.simlab_prop_market import ESTIMATED_CREDITS, enabled
        return clean(dict(status=status(), schedule=schedule_info(b), plan=credit_plan(b),
                          prop_credits_per_game=ESTIMATED_CREDITS, props_enabled=enabled(),
                          jobs=[job_view(j) for j in queue.jobs()]))

    def command(self, command):
        action = command["action"]
        if action not in ACTIONS:
            raise ValueError("Unknown action")
        if action in {"preview_publish_all", "publish_all_ready"}:
            from src.admin_batch_publish import preview, enqueue
            b = self.models.get()
            result = (preview(self, b, int(command.get("season", b["season"])),
                              int(command.get("week", b["week"])))
                      if action == "preview_publish_all" else enqueue(command))
            self.clear()
            return clean(result)
        if action in {"maintenance","cutover_check","approve_cutover"}:
            if not isinstance(command.get("maintenance"), dict):
                raise ValueError("Operation details are required")
            if action == "maintenance":
                from src.admin_maintenance import execute
            else:
                from src.admin_readiness import execute
            result = execute(self, command)
            self.clear()
            return clean(result)
        if action in ("simulate","review_lock","lock") and isinstance(command.get("inputs"),dict):
            command = {**command,"inputs":self.canonical_inputs(self.models.get(),command["game_id"],command["inputs"])}
        fields = {"save_inputs": ("inputs",), "simulate": ("inputs",), "review_lock": ("inputs",),
                  "lock": ("inputs", "review"), "retry": ("job_id",), "dismiss": ("job_id",),
                  "posted": ("job_id",), "manual_prop": ("prop",), "shadow_prop": ("prop",)}
        for field in fields.get(action, ()):
            if field not in command:
                raise ValueError(f"{field.replace('_', ' ').title()} is required")
        b = self.models.get()
        gid = command.get("game_id")
        if action in GAME_ACTIONS:
            simlab.fixture(b, gid)
        if action in {"save_inputs", "simulate", "review_lock", "lock"}:
            # These two legacy entry points validate themselves. Avoid repeating
            # the same roster work in the HTTP request.
            if action not in ("save_inputs","review_lock"):
                simlab.validate_inputs(b, gid, command["inputs"])
        if action in {"props", "weekly", "injuries", "lock", "publish", "posted"} and command.get("confirmed") is not True:
            raise ValueError("Explicit confirmation is required")
        if action == "save_schedule":
            from src.workflow_settings import save
            if command.get("confirmed") is not True:
                raise ValueError("Confirm the new schedule before saving")
            result = dict(schedule=save(command.get("schedule"), b["fixtures"]))
        elif action == "save_inputs":
            simlab.save_inputs(b, gid, command["inputs"],
                               roster_lookup=lambda team: self.models.roster(b, team))
            self.save_comparison(gid, command["inputs"])
            result = dict(saved=True)
        elif action == "review_lock":
            from src.admin_lock_authority import require_current_final
            require_current_final(b, gid, command["inputs"])
            review = simlab.lock_review(b, gid, command["inputs"], publication=True)
            # Confirmation binds server-side identity/token; never echo large draws
            # only to have the client POST them back.
            review["result"] = {k:v for k,v in review["result"].items()
                                if k in ("summary","simmed_at","bundle_id","model_version")}
            result = dict(review=review)
        elif action in {"retry", "dismiss"}:
            result = dict(job_id=getattr(queue, action)(int(command["job_id"])))
        elif action == "posted":
            queue.mark_posted(gid, int(command["job_id"]))
            result = dict(posted=True)
        elif action == "manual_prop":
            from src.simlab_leans import save_prop
            game = simlab.fixture(b, gid)
            people = [p for team in (game.home_team, game.away_team) for p in clean(self.models.roster(b, team).assign(team=team))]
            result = dict(prop=save_prop(game, people, command["prop"]))
        elif action == "shadow_prop":
            from src.shadow_store import save_prop, runs
            prop = dict(command["prop"])
            run_id = int(prop.pop("run_id"))
            if not any(r["id"] == run_id and r["game_id"] == gid for r in runs(b["season"])):
                raise ValueError("Shadow run belongs to a different game")
            result = dict(prop=save_prop(run_id, prop))
        elif action in LONG:
            if action == "simulate_week":
                from src.admin_jobs import selected_period
                season, week = selected_period(command)
                if (season, week) != (b["season"], b["week"]):
                    raise ValueError(f"No loaded bundle for {season} Week {week}; loaded bundle is "
                                     f"{b['season']} Week {b['week']}. Run weekly refresh for the selected period first.")
            if action == "lock":
                from src.admin_lock_authority import require, require_current_final
                require("web")
                require_current_final(b, gid, command["inputs"])
                # Review is checked again inside the worker transaction.
                if not command.get("review"):
                    raise ValueError("Review the exact simulation and quarterbacks first")
            if action in {"simulate", "props"}:
                simlab.assert_ready(b, simlab.fixture(b, gid))
            job_season, job_week = selected_period(command) if action == "simulate_week" else (b["season"], b["week"])
            result = dict(job_id=queue.enqueue("admin", job_season, job_week, gid,
                payload={**command, "admin_action": action, "bundle_id": b["bundle_id"]}))
        elif action == "stage":
            stage = command.get("stage")
            if stage not in {"initial", "final", "news", "game_day"}:
                raise ValueError("Unknown stage")
            if stage == "news" and command.get("confirmed") is not True:
                raise ValueError("News re-sim confirmation is required")
            simlab.assert_ready(b, simlab.fixture(b, gid))
            if stage == "final":
                result = dict(job_id=queue.request_final(b["season"], b["week"], gid,
                                                       bundle_id=b["bundle_id"], inputs=self.defaults(b,gid)))
            else:
                result = dict(job_id=queue.enqueue(stage, b["season"], b["week"], gid,
                                                   payload={"confirmed": command.get("confirmed", False)}))
        elif action == "kit":
            result = dict(job_id=queue.enqueue("kit", b["season"], b["week"], gid))
        elif action in {"weekly", "injuries"}:
            result = dict(job_id=queue.enqueue(action, command.get("season", b["season"]),
                                                command.get("week", b["week"])))
        else:
            raise ValueError("Unsupported action")
        self.clear(inputs_game=gid if action == "save_inputs" else None)
        return clean(result)
