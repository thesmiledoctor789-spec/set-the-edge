"""Display/action adapters. All inference, grading and locking stay in Python."""
import copy
from datetime import datetime, timedelta, timezone
import logging
import threading
import time

import pandas as pd
from src import simlab, simlab_store as db, workflow_store as queue

LOG = logging.getLogger(__name__)

ACTIONS = {"save_schedule", "save_inputs", "simulate", "simulate_week", "market", "props", "scores",
           "reload_bundle", "weekly", "injuries", "stage", "retry", "dismiss", "dismiss_failed",
           "manual_prop", "kit", "posted", "maintenance"}
LONG = {"simulate", "simulate_week", "market", "props", "scores", "reload_bundle"}
GAME_ACTIONS = {"save_inputs", "simulate", "props", "stage", "manual_prop", "kit", "posted"}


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
        # The error trace is saved on the job itself: the last 12 log lines can be
        # all printed output, with the trace further up and never loaded.
        trace = (job.get("payload") or {}).get("error_trace") if isinstance(job.get("payload"), dict) else None
        if isinstance(trace, list) and trace:
            view["log_tail"] = (["Error trace (where it failed):"] + [redact(str(line))[-2000:] for line in trace] +
                                ["", "Last output:"] + view["log_tail"])
    if brief:
        view.pop("logs", None)
        view["result"] = {k:v for k,v in result.items() if k in
                          {"simmed_at", "bundle_id", "message", "kit_status", "player_props", "version"}}
    if job.get("kind") == "kit" and job.get("status") == "failed" and "Final" in str(job.get("error")):
        view.update(status="blocked", message="Sim this game first")
    return view


def safe_jobs(jobs):
    """A malformed job row is shown as such; it never breaks the page."""
    out = []
    for j in jobs:
        try:
            out.append(job_view(j, brief=True))
        except Exception as exc:
            out.append(dict(id=j.get("id"), kind=j.get("kind"), game_id=j.get("game_id"), status=j.get("status"),
                            message=f"Unreadable job row ({type(exc).__name__})"))
    return out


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
        # A cold view waits its turn for a builder slot. It never fails just
        # because two other views are loading (that was the error right after
        # every click, when the cache had just been emptied).
        self.cold_wait = 45.0
        self.inflight = {}
        self.bodies = {}

    def _out(self, key, entry, raw):
        """A private copy of a cached view, or (raw) its JSON text.

        The text is made once per cached view. A poll used to deep-copy the whole
        view and have the web framework re-encode it on every request.
        """
        if not raw:
            return copy.deepcopy(entry[1])
        with self.cache_lock:
            kept = self.bodies.get(key)
        if kept and kept[0] == entry[0]:
            return kept[1]
        import json
        body = json.dumps(entry[1], ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
        with self.cache_lock:
            if len(self.bodies) > 96:
                for k in [k for k in self.bodies if k not in self.cache]:
                    del self.bodies[k]
            self.bodies[key] = (entry[0], body)
        return body

    def memo(self, key, fn, ttl=1, raw=False):
        with self.cache_lock:
            previous = self.cache.get(key)
            generation = self.generation
        if previous and time.monotonic()-previous[0] < ttl:
            return self._out(key, previous, raw)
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
            return self._out(key, previous, raw)
        with self.cache_lock:
            flight_key = (generation, key)
            pending = self.inflight.get(flight_key)
            leader = pending is None
            if leader:
                pending = self.inflight[flight_key] = threading.Event()
        if not leader:
            if not pending.wait(self.cold_wait + 5):
                raise RuntimeError("The server is still loading this page; it will retry on its own.")
            with self.cache_lock:
                completed = self.cache.get(key)
                if generation != self.generation or completed is None:
                    raise RuntimeError("Display refresh unavailable; retry shortly.")
            return self._out(key, completed, raw)
        acquired = (self.display_slots.acquire(timeout=self.cold_wait) if self.cold_wait > 0
                    else self.display_slots.acquire(blocking=False))
        try:
            if not acquired:
                raise RuntimeError("The server is busy loading other pages; it will retry on its own.")
            result = clean(fn())
            entry = (time.monotonic(), result)
            with self.cache_lock:
                if generation == self.generation:
                    self.cache[key] = entry
            return self._out(key, entry, raw)
        finally:
            if acquired:
                self.display_slots.release()
            with self.cache_lock:
                self.inflight.pop(flight_key, None)
                pending.set()

    def clear(self, *, inputs_game=None, queue_only=False, picks=False):
        with self.cache_lock:
            if picks:
                # Official props or TD plays changed: the week, game and record views
                # show them. Rosters, inputs and markets are untouched and stay warm.
                for k in list(self.cache):
                    if isinstance(k, tuple) and k and k[0] in ("state", "game", "history", "record"):
                        del self.cache[k]
            elif queue_only:
                # Queueing, retrying or dismissing a job changes job lists only.
                # Keep records, markets and other games' views warm.
                for k in list(self.cache):
                    if isinstance(k, tuple) and k and k[0] in ("state", "game", "history"):
                        del self.cache[k]
            elif inputs_game:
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
        calls = [self.state,self.record,self.market]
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

    def state(self, season=None, week=None, raw=False):
        b = self.models.get()
        season, week = int(season or b["season"]), int(week or b["week"])
        if not 2017 <= season <= 2100 or not 1 <= week <= 22:
            raise ValueError("Invalid season/week")
        def load():
            from src.simlab_market import status, quotes
            from src.simlab_scores import display_schedule
            from src.prediction_log import kickoff_time
            schedule = display_schedule(b)
            fixtures = schedule.loc[schedule.season.eq(season) & schedule.week.eq(week)]
            market_rows = quotes(b, fixtures) if len(fixtures) else pd.DataFrame()
            markets = {r["game_id"]: r for r in market_rows.to_dict("records")}
            jobs = queue.jobs_brief(season, week)
            from src.workflow_settings import load as schedule_settings
            config = schedule_settings()
            ids = list(fixtures.game_id)
            with db.connect() as conn:
                # Only the summary of each saved sim; a full sim is hundreds of KB.
                saved = {r["game_id"]: dict(bundle_id=r["bundle_id"], results=dict(
                    summary=r["summary"], simmed_at=r["simmed_at"])) for r in conn.execute(
                    "SELECT game_id,bundle_id,results->'summary' AS summary,results->>'simmed_at' AS simmed_at "
                    "FROM ledger_simulations WHERE game_id=ANY(%s)", (ids,)).fetchall()}
                # Narrow JSON projections only: never ship full public payloads to a poll.
                public = {r["game_id"]: r for r in conn.execute(
                    "SELECT DISTINCT ON(game_id) game_id,published_at,payload->'official'->'picks' AS picks,"
                    "payload->'summary' AS summary,payload->>'simulated_at' AS simulated_at,"
                    "payload->'change_triggers' AS triggers,payload->'conditions'->'qbs' AS qbs "
                    "FROM ledger_public_versions WHERE game_id=ANY(%s) "
                    "AND coalesce(payload->>'system_update','false')<>'true' "
                    "AND coalesce(payload->>'quote_only','false')<>'true' ORDER BY game_id,id DESC",
                    (ids,)).fetchall()}
                first_public = {r["game_id"]: r["at"] for r in conn.execute(
                    "SELECT game_id,min(published_at) AS at FROM ledger_public_versions "
                    "WHERE game_id=ANY(%s) GROUP BY game_id", (ids,)).fetchall()}
                errors = {r["name"].split(":", 1)[1]: r["payload"] for r in conn.execute(
                    "SELECT name,payload FROM ledger_settings WHERE name=ANY(%s)",
                    (["publication-error:"+g for g in ids],)).fetchall()}
            now = datetime.now(timezone.utc)
            from src.official_public import status_for
            # Teams whose quarterback must be confirmed after a trade before any sim runs.
            try:
                qb_review = set(b.get("trade_qb_review") or {}) if (season, week) == (b["season"], b["week"]) else set()
                if qb_review:
                    qb_review -= set(db.overrides("qb", season, week).team)
            except Exception:
                qb_review = set()
            freeze = timedelta(hours=float(config.get("freeze_hours", 2)))
            sim_kinds = ("initial", "final", "news")
            games = []
            # One database connection for every game's score, not one per game.
            scores = {}
            with db.connect() as score_conn:
                for _, game in fixtures.iterrows():
                    try:
                        scores[game.game_id] = status_for(dict(game_id=game.game_id, grade=game.to_dict()), score_conn)
                    except Exception as exc:
                        score_conn.rollback()  # one unreadable game must not fail the rest
                        scores[game.game_id] = exc
            for _, game in fixtures.iterrows():
                gid = game.game_id
                row = {**game.to_dict(), "kickoff": None, "published": None, "last_run": None}
                # One bad row must never take the whole page down.
                try:
                    ko = kickoff_time(game)
                    record = saved.get(gid)
                    result = record["results"] if record else None
                    score = scores[gid]
                    if isinstance(score, Exception):
                        raise score
                    runs = [j for j in jobs if (j["game_id"] == gid and (j["kind"] in sim_kinds or
                            (j["kind"] == "admin" and j["payload"].get("admin_action") == "simulate")))
                            or (j["kind"] == "admin" and j["payload"].get("admin_action") == "simulate_week"
                                and (gid in ((j.get("result") or {}).get("completed") or [])
                                     or j["status"] in ("queued", "running")))]
                    # A failed run the owner dismissed no longer marks its game as Failed.
                    runs = [j for j in runs if not (j["status"] == "failed" and (j.get("payload") or {}).get("dismissed"))]
                    last = runs[0] if runs else None  # queue.jobs is newest first
                    active = any(j["status"] in ("queued", "running") for j in runs)
                    pub = public.get(gid)
                    current_market = markets.get(gid, {})
                    # Re-run now is a news re-sim: it works inside the ordinary freeze, up to the news cutoff.
                    from src.publication_policy import news_cutoff_at
                    frozen = bool(ko and now >= news_cutoff_at(ko, config))
                    state = (score["state"] if score["state"] in ("Final", "Live") else
                             "Running" if active else
                             "Failed" if last and last["status"] == "failed" else
                             "Published" if pub else "Not published")
                    try:
                        stages = self.stages(game, jobs, config)
                    except Exception:
                        stages = {}
                    row.update(
                        kickoff=ko, score_status=score, display_status=state, workflow_status=state,
                        locked=bool(pub), published_at=first_public.get(gid),
                        published=dict(updated_at=pub["published_at"], picks=pub["picks"], summary=pub["summary"],
                                       simulated_at=pub["simulated_at"], triggers=pub["triggers"] or [],
                                       qbs=pub["qbs"] or {}) if pub else None,
                        publication_error=(errors.get(gid) or {}).get("message"),
                        last_run=dict(id=last["id"], kind=last["kind"], status=last["status"],
                                      message=("Simmed with the whole week" if last["kind"] == "admin" and
                                               last["payload"].get("admin_action") == "simulate_week"
                                               and last["status"] == "done" else last.get("message")),
                                      finished_at=last.get("finished_at"),
                                      error=last.get("error")) if last else None,
                        frozen=frozen, can_rerun=bool(ko and not frozen and not active),
                        needs_qb=sorted(qb_review & {game.home_team, game.away_team}),
                        market_spread=current_market.get("consensus_spread"),
                        market_total=current_market.get("consensus_total"),
                        market_at=current_market.get("odds_pull_timestamp"),
                        summary=result["summary"] if result else None,
                        simmed_at=result["simmed_at"] if result else None,
                        bundle_id=record["bundle_id"] if record else None,
                        review_flags=[], publish_blockers=[], lock_blockers=[], publish_ready=False,
                        final_current=True, stale_bundle=False, final_due=False, stages=stages)
                except Exception as exc:
                    LOG.exception("Game row unavailable for %s", gid)
                    row.update(display_status="Failed", workflow_status="Failed",
                               row_error=f"{type(exc).__name__}: {str(exc)[:200]}")
                games.append(row)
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
            # The rebuild that loads next week belongs to next week, so it is not in
            # this week's job list. Read both weekly rebuilds directly.
            def weekly_view(s, w):
                try:
                    job = queue.weekly_latest(s, w)
                    return safe_jobs([job])[0] if job else None
                except Exception:
                    LOG.exception("Weekly rebuild status unavailable for %s week %s", s, w)
                    return None
            rollover = None
            regular = schedule.loc[schedule.season.eq(season)]
            if "game_type" in regular:
                regular = regular.loc[regular.game_type.eq("REG")]
            if (season, week) == (b["season"], b["week"]) and (week+1) in set(map(int, regular.week)):
                rollover = dict(season=season, week=week+1, job=weekly_view(season, week+1),
                                ready=bool(games) and all(g.get("display_status") == "Final" for g in games))
            try:
                from src.news_watch import view as news_view
                news_watch = news_view(season, week)
            except Exception:
                LOG.exception("News watch status unavailable")
                news_watch = None
            return dict(stale_overrides=stale_overrides, market_schedule=market_schedule, news_watch=news_watch,
                        bundle={k: b.get(k) for k in ("bundle_id", "season", "week", "published_at", "model_version", "errors")},
                        games=games, jobs=safe_jobs(jobs), credits=status() or {},
                        weekly_job=weekly_view(season, week), rollover=rollover,
                        lock_owner="web", seasons=sorted(map(int,schedule.season.unique()), reverse=True),
                        weeks=sorted(map(int,schedule.loc[schedule.season.eq(season)].week.unique())),
                        selected_season=season, selected_week=week, schedule=config,
                        worker=self.worker_status())
        return self.memo(("state", b["bundle_id"], season, week), load, raw=raw)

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
            jobs = queue.jobs_brief(b["season"], b["week"], game_id=gid)
            # Only the kit needs its full result (thread text and files).
            kit_row = queue.latest_kit(gid)
            kit = job_view(kit_row) if kit_row else None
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
                        shadow=[],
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
            jobs = [job_view(j) for j in queue.jobs_brief(int(game.season),int(game.week),game_id=gid)]
            return dict(game={**game.to_dict(),"historical":True},inputs=saved["inputs"] if saved else {},
                result=result,baseline=baseline,roster=[],jobs=jobs,stages=self.stages(game,jobs),
                leans=simlab_leans.current(game,result) if result else [],
                line_history=simlab_market_data.timeline(simlab_market_data.history(b,quote_rows([gid])),game),
                props=simlab_leans.prop_quotes(gid),shadow=[],changes={},
                kit=next((j for j in jobs if j["kind"]=="kit" and j["status"]=="done"),None),
                carry_split=[p for p in (result or {}).get("players",[]) if p["position"] in ("QB","RB")],
                availability=simlab_availability.comparison(result,baseline) if result else {})
        return self.memo(("history",b["bundle_id"],gid),load,5)

    def record(self, raw=False):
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
        return self.memo(("record", b["bundle_id"]), load, 5, raw=raw)

    @staticmethod
    def worker_status():
        from src.workflow_health import status
        return clean(status())

    def market(self):
        b = self.models.get()
        from src.simlab_market import status, schedule_info
        from src.workflow_plan import credit_plan
        from src.simlab_prop_market import ESTIMATED_CREDITS, enabled
        return clean(dict(status=status(), schedule=schedule_info(b), plan=credit_plan(b),
                          prop_credits_per_game=ESTIMATED_CREDITS, props_enabled=enabled(),
                          jobs=safe_jobs(queue.jobs_brief(limit=60))))

    def command(self, command):
        action = command["action"]
        if action not in ACTIONS:
            raise ValueError("Unknown action")
        if action == "maintenance":
            if not isinstance(command.get("maintenance"), dict):
                raise ValueError("Operation details are required")
            from src.admin_maintenance import execute
            result = execute(self, command)
            if command["maintenance"].get("operation") != "workload_preview":
                self.clear()
            return clean(result)
        if action == "simulate" and isinstance(command.get("inputs"),dict):
            command = {**command,"inputs":self.canonical_inputs(self.models.get(),command["game_id"],command["inputs"])}
        fields = {"save_inputs": ("inputs",), "simulate": ("inputs",), "retry": ("job_id",),
                  "dismiss": ("job_id",), "posted": ("job_id",), "manual_prop": ("prop",)}
        for field in fields.get(action, ()):
            if field not in command:
                raise ValueError(f"{field.replace('_', ' ').title()} is required")
        b = self.models.get()
        gid = command.get("game_id")
        if action in GAME_ACTIONS:
            simlab.fixture(b, gid)
        if action == "simulate":
            # save_inputs validates itself; avoid repeating the roster work here.
            simlab.validate_inputs(b, gid, command["inputs"])
        if action in {"props", "weekly", "injuries", "posted"} and command.get("confirmed") is not True:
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
        elif action in {"retry", "dismiss"}:
            result = dict(job_id=getattr(queue, action)(int(command["job_id"])))
        elif action == "dismiss_failed":
            ids = queue.dismiss_failed(int(command.get("season", b["season"])), int(command.get("week", b["week"])))
            result = dict(dismissed=len(ids), job_ids=ids)
        elif action == "posted":
            queue.mark_posted(gid, int(command["job_id"]))
            # The prop sheet's lines as of this click are what its recap grades.
            try:
                from src.prop_sheet_recap import freeze
                kept = freeze(gid)
            except Exception:
                LOG.exception("Kit marked posted but the prop sheet lines were not saved")
                kept = None
            result = dict(posted=True, prop_sheet_saved=bool(kept))
        elif action == "manual_prop":
            from src.simlab_leans import save_prop
            game = simlab.fixture(b, gid)
            people = [p for team in (game.home_team, game.away_team) for p in clean(self.models.roster(b, team).assign(team=team))]
            result = dict(prop=save_prop(game, people, command["prop"]))
        elif action in LONG:
            if action == "simulate_week":
                from src.admin_jobs import selected_period
                season, week = selected_period(command)
                if (season, week) != (b["season"], b["week"]):
                    raise ValueError(f"No loaded bundle for {season} Week {week}; loaded bundle is "
                                     f"{b['season']} Week {b['week']}. Run weekly refresh for the selected period first.")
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
            job_season, job_week = int(command.get("season", b["season"])), int(command.get("week", b["week"]))
            # Same slot family as the scheduled rebuild: the scheduler then sees a
            # hand-started rebuild as the week's rebuild instead of queueing its own.
            from uuid import uuid4
            slot = f"weekly-first:{job_season}:{job_week}:manual:{uuid4()}" if action == "weekly" else None
            result = dict(job_id=queue.enqueue(action, job_season, job_week, slot=slot))
        else:
            raise ValueError("Unsupported action")
        self.clear(inputs_game=gid if action == "save_inputs" else None,
                   queue_only=action in {"stage", "kit", "retry", "dismiss", "dismiss_failed", "market", "scores",
                                         "props", "weekly", "injuries", "simulate", "simulate_week",
                                         "reload_bundle"})
        return clean(result)
