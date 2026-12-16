"""Allowlisted operations on the EXISTING durable worker; no shell from clients."""
from src import simlab, simlab_store as db, workflow_store as queue


LAST_BUNDLE = None  # The model this job process loaded, reused to publish its sims.


def selected_period(payload):
    values = (payload.get("season"), payload.get("week"))
    if any(type(v) is not int for v in values) or not 1 <= values[1] <= 22:
        raise ValueError("Sim week requires an explicit integer season and week.")
    return values


def execute(job):
    from src.publish_model import load_model
    global LAST_BUNDLE
    b = LAST_BUNDLE = load_model()
    payload = job["payload"]
    action, gid = payload["admin_action"], job.get("game_id")
    if action == "simulate_week" and selected_period(payload) != (job["season"], job["week"]):
        raise ValueError("Selected season/week differs from queued job; no games simulated.")
    if action == "reload_bundle":
        return {k: b[k] for k in ("bundle_id", "season", "week", "published_at")}
    if (b["season"], b["week"]) != (job["season"], job["week"]):
        raise ValueError(f"No loaded bundle for {job['season']} Week {job['week']}; "
                         f"loaded {b['season']} Week {b['week']}. Run weekly refresh first.")
    if action == "simulate" and payload["bundle_id"] != b["bundle_id"]:
        raise ValueError("The model data was refreshed after this was queued; run it again.")
    if action == "simulate":
        result, baseline = simlab.run_and_save(b, gid, payload["inputs"])
        return dict(game_id=gid, simmed_at=result["simmed_at"], summary=result["summary"],
                    official=result,inputs=result["inputs"],bundle_id=b["bundle_id"],publish_games=[gid])
    if action == "simulate_week":
        done, failed = [], []
        publications = {}
        from src.prediction_log import kickoff_time
        from datetime import datetime, timezone
        fixtures = b["fixtures"]
        fixtures = fixtures.loc[fixtures.season.eq(job["season"]) & fixtures.week.eq(job["week"])]
        if fixtures.empty:
            raise ValueError(f"No fixtures in bundle for {job['season']} Week {job['week']}; run weekly refresh.")
        if b.get("errors"):
            raise ValueError("Bundle is not ready: " + "; ".join(b["errors"]))
        from src.trade_adjustments import require_reconciled_bundle
        require_reconciled_bundle(b)
        for game in fixtures.itertuples():
            ko = kickoff_time(game)
            if ko is None or ko <= datetime.now(timezone.utc):
                continue
            message = f"Simulating {game.game_id}, {job['season']} Week {job['week']}"
            queue.log(job["id"], message)
            queue.update(job["id"], progress=len(done)/len(fixtures), message=message)
            try:
                from src.trade_adjustments import require_qb_check
                require_qb_check(b, game)
                result, _ = simlab.run_and_save(b, game.game_id, simlab.default_inputs(b, game.game_id))
                done.append(game.game_id)
                publications[game.game_id] = dict(official=result,inputs=result["inputs"],summary=result["summary"],bundle_id=b["bundle_id"])
            except ValueError as exc:
                failed.append(dict(game_id=game.game_id, message=str(exc)))
        if not done and not failed:
            raise ValueError(f"No eligible unstarted games for {job['season']} Week {job['week']}; "
                             "no games simulated and no official publications or grades changed.")
        if not done:
            raise ValueError("No game could be simmed: " + "; ".join(f["message"] for f in failed))
        # A game that needs attention never blocks the rest of the slate.
        message = f"Simmed {len(done)} games, {job['season']} Week {job['week']}"
        if failed:
            message += f"; {len(failed)} need attention: " + "; ".join(
                f"{f['game_id'].split('_', 2)[2].replace('_', ' @ ')}: {f['message']}" for f in failed)
        queue.log(job["id"], message)
        return dict(completed=done,failed=failed,official_by_game=publications,season=job["season"],
                    week=job["week"],count=len(done),message=message,publish_games=done)
    if action == "market":
        from src.simlab_market import refresh
        return refresh(b, reason="manual")
    if action == "props":
        from src.simlab_prop_market import refresh
        game = simlab.fixture(b, gid)
        people = []
        for team in (game.home_team, game.away_team):
            people.extend(simlab.roster(b, team).assign(team=team).to_dict("records"))
        return refresh(game, people, stage="manual", confirmed=payload.get("confirmed", False))
    if action == "scores":
        from src.simlab_scores import refresh
        return refresh(b)
    raise ValueError("Unsupported admin background action")
