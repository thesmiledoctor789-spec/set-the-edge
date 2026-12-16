"""Online inference and durable actions using workspace-fitted, frozen models."""
from __future__ import annotations

import copy
import csv
import hashlib
import io
import json
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from src import config, simlab_store as store
from src.data_loader import DataUnavailableError
from src.prediction_log import kickoff_time
from src.player_usage import name_key

INFERENCE_LOCK = threading.RLock()


def fixture(bundle, game_id):
    selected = bundle["fixtures"].loc[bundle["fixtures"].game_id.eq(game_id)]
    if len(selected) != 1:
        raise ValueError("Game is not in the published bundle")
    return selected.iloc[0]


def roster(bundle, team):
    from src.simlab_availability import availability_roster
    return availability_roster(bundle, team)


def default_inputs(bundle, game_id, *, weather_snapshot=None):
    game = fixture(bundle, game_id)
    overrides = store.overrides("qb", bundle["season"], bundle["week"])
    f = bundle["qb_defaults"].loc[game_id]
    mapped = overrides.set_index("team").qb_name.to_dict()
    players = store.overrides("player", bundle["season"], bundle["week"])
    players = players.loc[players.team.isin([game.home_team, game.away_team])]
    from src.weather import kickoff_weather
    saved_weather = store.weather(game_id)
    weather = (copy.deepcopy(weather_snapshot) if weather_snapshot is not None
               else kickoff_weather(game, bundle["schedules"]))
    if saved_weather and ("manual" in saved_weather.get("source", "manual").lower()):
        weather.update(saved_weather)
    return dict(qbs={game.home_team: mapped.get(game.home_team, f.home_starter_qb_name),
                     game.away_team: mapped.get(game.away_team, f.away_starter_qb_name)},
                players=store.safe_json(players.to_dict("records")), weather=weather,
                manual_spread=None, manual_total=None)


def validate_inputs(bundle, game_id, inputs, *, roster_lookup=None):
    game = fixture(bundle, game_id)
    teams = {game.home_team, game.away_team}
    people_by_team = {}
    def people_for(team):
        if team not in people_by_team:
            people_by_team[team] = roster_lookup(team) if roster_lookup else roster(bundle, team)
        return people_by_team[team]
    if set(inputs["qbs"]) != teams:
        raise ValueError("Choose a starting quarterback for both teams")
    for team, qb in inputs["qbs"].items():
        if bundle.get("retro"):
            side = "home" if team == game.home_team else "away"
            if qb != bundle["qb_defaults"].loc[game_id, side+"_starter_qb_name"]:
                raise ValueError("Retro forecasts must use the last-game QB rule")
            continue
        people = people_for(team)
        if len(people.loc[people.position.eq("QB") & people.player_name.map(name_key).eq(name_key(qb))]) != 1:
            raise ValueError(f"qbs[{team}]: {qb} is not a unique QB on {team}'s published roster")
    for index, row in enumerate(inputs.get("players", [])):
        team = row.get("team")
        if team not in teams or row.get("status") not in ("in", "out"):
            raise ValueError("Invalid player override team/status")
        if row.get("tier", "") not in ("", "elite", "starter", "backup"):
            raise ValueError("Invalid player tier")
        people = people_for(team)
        if not people.player_name.map(name_key).eq(name_key(row.get("player_name", ""))).any():
            from src.stale_overrides import describe
            detail = describe(bundle, {**row, "kind": "player"})
            raise ValueError(f"players[{index}]: {row.get('player_name', '(unnamed)')} "
                             f"is not on {team}'s published roster. {detail['message']}. "
                             "Fix or clear the saved override on Today.")
        multiplier = float(row.get("share_multiplier", 1))
        if not np.isfinite(multiplier) or multiplier < 0:
            raise ValueError("Share multiplier must be finite and nonnegative")
        from src.situational_usage import COUNTS
        for key, value in row.get("situational_shares",{}).items():
            if key not in {c+"_share" for c in COUNTS} or not np.isfinite(float(value)) or not 0<=float(value)<=1:
                raise ValueError("Situational shares must be named player role shares between 0 and 1")
    weather = inputs["weather"]
    for field, minimum, maximum in (("temperature", -80, 140), ("wind", 0, 150), ("precipitation", 0, 1000)):
        number = float(weather[field])
        if not np.isfinite(number) or not minimum <= number <= maximum:
            raise ValueError(f"Invalid weather {field}")
    if weather["roof"] not in ("outdoors", "open", "closed", "dome"):
        raise ValueError("Invalid roof setting")
    for key in ("manual_spread", "manual_total"):
        value = inputs.get(key)
        if value is not None and not np.isfinite(float(value)):
            raise ValueError("Comparison line must be finite")


def save_inputs(bundle, game_id, inputs, *, roster_lookup=None):
    if roster_lookup is None:
        validate_inputs(bundle, game_id, inputs)
    else:
        # The HTTP adapter supplies the identical published, bundle-keyed roster.
        # Legacy callers retain their existing lookup and every validation rule.
        validate_inputs(bundle, game_id, inputs, roster_lookup=roster_lookup)
    game = fixture(bundle, game_id)
    from src.stale_overrides import flagged
    stale = flagged(bundle)
    with store.connect() as conn:
        for team, qb in inputs["qbs"].items():
            store.save_override("qb", dict(season=bundle["season"], week=bundle["week"], team=team, qb_name=qb), conn=conn)
        # Replace this game's player overrides atomically, not other games.
        # Missing grid rows can be stale trades. Keep them until the owner uses
        # the explicit Today resolution; an unrelated Save must not delete them.
        for team in (game.home_team, game.away_team):
            keep = [r["player_name"].strip().casefold() for r in stale
                    if r["kind"] == "player" and r["team"] == team]
            conn.execute("DELETE FROM ledger_overrides WHERE kind='player' AND season=%s "
                         "AND week=%s AND team=%s AND NOT(subject=ANY(%s::text[]))",
                         (bundle["season"], bundle["week"], team, keep))
        for player in inputs.get("players", []):
            row = {**player, "season": bundle["season"], "week": bundle["week"]}
            store.save_override("player", row, conn=conn)
        store.save_override("weather", {**inputs["weather"], "source": "Manual admin inputs", "season": bundle["season"],
                            "week": bundle["week"], "team": game.home_team, "game_id": game_id}, conn=conn)


def assert_ready(bundle, game):
    if bundle.get("errors"):
        raise DataUnavailableError("Workspace bundle is not ready: " + "; ".join(bundle["errors"]))
    from src.picks import check_before_kickoff
    check_before_kickoff(pd.DataFrame([game]))


def simulate(bundle, game_id, inputs, *, check_kickoff=True, joint_sink=None, shadow_sink=None):
    """10,000 draws; only existing inference functions. Never fit on the server."""
    started = time.perf_counter()
    game = fixture(bundle, game_id).copy()
    if check_kickoff:
        assert_ready(bundle, game)
        from src.trade_adjustments import require_qb_check, require_reconciled_bundle
        require_reconciled_bundle(bundle)
        require_qb_check(bundle, game)
    elif bundle.get("errors"):
        raise DataUnavailableError("; ".join(bundle["errors"]))
    validate_inputs(bundle, game_id, inputs)
    season, week = bundle["season"], bundle["week"]
    weather = inputs["weather"]
    indoor = weather["roof"] in ("dome", "closed")
    game["temp"], game["wind"], game["roof"] = (
        70. if indoor else weather["temperature"], 0. if indoor else weather["wind"], weather["roof"])
    games = pd.DataFrame([game])
    qb_overrides = pd.DataFrame([dict(season=season, week=week, team=t, qb_name=q)
                                  for t, q in inputs["qbs"].items()])
    qb_ids = {} if bundle.get("retro") else {
        team: str(roster(bundle, team).loc[
            lambda people: people.position.eq("QB") & people.player_name.map(name_key).eq(name_key(qb)),
            "player_id"].iloc[0])
        for team, qb in inputs["qbs"].items()
    }
    from src.player_availability import load_player_overrides
    override_rows = [{**r, "season": season, "week": week} for r in inputs.get("players", [])]
    raw = pd.DataFrame(override_rows, columns=store.OVERRIDE_COLUMNS["player"])
    overrides = load_player_overrides(io.StringIO(raw.to_csv(index=False)))
    if override_rows:
        overrides["situational_shares"] = [r.get("situational_shares",{}) for r in override_rows]
    from src.availability_weekly import apply_game_availability, adjust_live_stats
    from src.features import build_features
    from src.game_model import predict_games
    from src.team_stats import STATS, fit_stat_heads, team_rows
    from src.simulation import simulate_game, summarize
    from src.player_project import project_team
    from src.odds_history import summarize_odds
    from src.odds import utc_now
    # Protect mutable per-model memoization caches across concurrent API sessions.
    with INFERENCE_LOCK:
        effects = bundle["effects"]
        base = predict_games(bundle["game_models"], build_features(games, bundle["ratings"], bundle["qbs"],
            overrides=qb_overrides.iloc[:0] if bundle.get("retro") else qb_overrides,
            qb_mode="pre_week" if bundle.get("retro") else "actual_starter", override_ids=qb_ids))
        base["projection_method"] = "prior_season_ridge"
        # predict_games is the same existing fitted-score function called by
        # project_games; using its full feature output also feeds team_rows.
        stat_rows = team_rows(base, pd.DataFrame(columns=["game_id", "team", *STATS]))
        stat_rows = fit_stat_heads(None, stat_rows, fitted=bundle["stat_models"])
        stat_rows = adjust_live_stats(stat_rows, games, effects, overrides=overrides)
        prediction = apply_game_availability(base, games, effects, overrides=overrides)
        # Rain, snow and wind the game model cannot see (src/weather_effects.py).
        from src import weather_effects
        weather_shift = weather_effects.current(weather)
        prediction = weather_effects.adjust_projection(prediction, weather_shift)
        stat_rows = weather_effects.adjust_stats(stat_rows, weather_shift)
        for side in ("home", "away"):
            stat_rows.loc[stat_rows.side.eq(side), "projected_points"] = prediction.iloc[0]["projected_"+side+"_score"]
        quote = (pd.Series(bundle["retro_quotes"][game_id]) if bundle.get("retro") else
                 summarize_odds(bundle["odds"], games, as_of=utc_now()).iloc[0])
        spread = inputs.get("manual_spread")
        total = inputs.get("manual_total")
        game_dict = dict(game_id=game_id, season=season, week=week, home_team=game.home_team,
                         away_team=game.away_team,
                         consensus_spread=quote.consensus_spread if spread is None else float(spread),
                         consensus_total=quote.consensus_total if total is None else float(total))
        draws = simulate_game(game_dict, stat_rows, bundle["residual_pool"],
                              draws=config.SIMULATION_DRAWS, seed=config.SIMULATION_SEED)
        summary = summarize(game_dict, stat_rows, draws)
        # Picks and the projected score come from `draws`. Player numbers come from the same simulated
        # games re-drawn toward the market's team scoring (src/prop_anchor.py).
        from src import prop_anchor
        from src.simulation import game_seed
        player_draws, anchor = prop_anchor.apply(draws, game_dict["consensus_spread"], game_dict["consensus_total"],
                                                 game_seed(str(game_id), config.SIMULATION_SEED),
                                                 weather=weather_shift)
        catch_token = weather_effects.CATCH_RATE.set((weather_shift or {}).get("catch_rate", 1.))
        players = []
        player_distributions = {}
        td_draws = {} if shadow_sink is None else shadow_sink
        try:
            for side, other in ([] if bundle.get("retro") else (("home", "away"), ("away", "home"))):
                team, opponent = game[side+"_team"], game[other+"_team"]
                team_draws = player_draws[[side+"_"+s for s in STATS]].rename(columns=lambda c: c.removeprefix(side+"_"))
                result, _, _ = project_team(bundle["players"], bundle["efficiency"], team_draws,
                    season=season, week=week, team=team, opponent=opponent,
                    qb_name=summary[side+"_qb_name"], cutoff=min(kickoff_time(game), utc_now()),
                    overrides=overrides, concentrations=bundle["concentrations"], phase8=True,
                    calibration=bundle["calibration"], distribution_sink=player_distributions,
                    joint_sink=None if joint_sink is None else joint_sink.setdefault("players", {}),
                    shadow_sink=td_draws)
                result["team"] = team
                players.extend(result.to_dict("records"))
        finally:
            weather_effects.CATCH_RATE.reset(catch_token)
        bins = []
        for side in ("home", "away"):
            counts = draws[side+"_points"].value_counts().sort_index()
            bins.extend(dict(team=game[side+"_team"], score=int(s), probability=float(c/len(draws)))
                        for s, c in counts.items())
        result = dict(summary=summary, players=players, distribution=bins,
                      projection=prediction.iloc[0].to_dict(), inputs=copy.deepcopy(inputs),
                      model_version=bundle["model_version"], bundle_id=bundle["bundle_id"],
                      simmed_at=datetime.now(timezone.utc).isoformat(), seconds=time.perf_counter()-started)
        from src.qb_rushing_profile import REVISION
        result["player_model_version"] = REVISION
        if bundle.get("trade_reconciliation"):
            result["trade_usage_policy"] = copy.deepcopy(bundle["trade_reconciliation"])
        from src.player_usage import _RETAINED_LEGACY_USAGE
        result["player_usage_policy"] = (
            "role-priors-v1" if _RETAINED_LEGACY_USAGE.get() else "individual-usage-v2")
        from src.situational_usage import POLICIES
        statuses = {p.get("situational_usage_status") for p in players}
        if players and len(statuses) == 1 and statuses <= set(POLICIES):
            result["player_usage_policy"] = statuses.pop()
        from src.td_scorers import official_probabilities
        result["td_scorers"] = official_probabilities(players, td_draws)
        from src.simlab_leans import empirical
        result["lean_distributions"] = {
            "spread": empirical(draws.home_points-draws.away_points),
            "total": empirical(draws.home_points+draws.away_points),
            "players": player_distributions}
        result["market"] = {"spread": quote.consensus_spread, "total": quote.consensus_total,
                            "quoted_at": quote.get("odds_pull_timestamp"),
                            "spread_source": quote.get("spread_source", "Saved consensus at simulation time"),
                            "total_source": quote.get("total_source", "Saved consensus at simulation time")}
        if not bundle.get("retro"):
            from src.simlab_availability import unit_report
            result["availability"] = unit_report(bundle, game, overrides)
        if anchor is not None:
            result["prop_anchor"] = anchor
        if weather_shift is not None:
            result["weather_effects"] = weather_shift
        if joint_sink is not None:
            # Row for row the games the players were handed out on.
            joint_sink["teams"] = player_draws.copy(deep=True)
        return store.safe_json(result)


def run_and_save(bundle, game_id, inputs, *, initial_is_baseline=False):
    existing = store.simulation(game_id)
    baseline_inputs = default_inputs(bundle, game_id) if not initial_is_baseline else inputs
    if existing:
        baseline = existing["baseline"]
    elif inputs == baseline_inputs:
        baseline = None
    else:
        baseline = simulate(bundle, game_id, baseline_inputs)
    result = simulate(bundle, game_id, inputs)
    baseline = result if baseline is None else baseline
    from src.simlab_availability import with_availability
    baseline = with_availability(bundle, fixture(bundle, game_id), baseline)
    store.save_simulation(game_id, bundle["bundle_id"], inputs, result, baseline)
    return result, baseline


def lock_review(bundle, game_id, inputs, *, publication=False):
    """No paid call or write. Confirmation binds exact inputs, starters and bundle."""
    from src.picks import validate_official_week, projection_assumptions, qb_confirmation_token
    validate_official_week(bundle["season"], bundle["week"])
    game = fixture(bundle, game_id)
    assert_ready(bundle, game)
    validate_inputs(bundle, game_id, inputs)
    if not publication and game_id in {r["game_id"] for r in store.picks()}:
        raise ValueError("This game is already locked and cannot be overwritten")
    explicit = store.overrides("qb", bundle["season"], bundle["week"])
    reviewed = set(explicit.team)
    held = {r["team"] for r in bundle["holds"] if int(r["season"]) == bundle["season"]
            and int(r["week"]) == bundle["week"]}
    pending = (held & {game.home_team, game.away_team}) - reviewed
    if pending:
        raise ValueError("QB review needed: " + ", ".join(sorted(pending)) + ". Save the confirmed starter first.")
    # A selected QB for a held team must match the persisted explicit review.
    for team in held & {game.home_team, game.away_team}:
        if explicit.loc[explicit.team.eq(team), "qb_name"].iloc[0] != inputs["qbs"][team]:
            raise ValueError("Save the reviewed QB before locking")
    saved = store.simulations(bundle["bundle_id"]).get(game_id)
    from src.final_identity import fingerprint
    if not saved or saved["bundle_id"] != bundle["bundle_id"] or fingerprint(saved["inputs"]) != fingerprint(inputs):
        raise ValueError("Run Sim or Final with these inputs and the latest model bundle before reviewing a lock.")
    result = saved["results"]
    assumptions = projection_assumptions(pd.DataFrame([result["projection"]]), pd.DataFrame([game]))
    identity = hashlib.sha256(json.dumps(dict(inputs=fingerprint(inputs), bundle=bundle["bundle_id"], simmed_at=result["simmed_at"]),
                                         sort_keys=True).encode()).hexdigest()
    return dict(token=qb_confirmation_token(assumptions), identity=identity,
                assumptions=store.safe_json(assumptions.to_dict("records")), result=result)


def execute_lock(bundle, game_id, inputs, review, *, surface="legacy", dry_run=False):
    """Existing fresh-odds and immutable lock rules, followed by one DB transaction."""
    from src.simlab_market import lock_quotes
    from src.picks import PICK_FIELDS, lock_picks
    current = lock_review(bundle, game_id, inputs)
    if current["token"] != review["token"] or current["identity"] != review["identity"]:
        raise ValueError("Inputs changed since QB confirmation. Review again.")
    games = pd.DataFrame([fixture(bundle, game_id)])
    # A transaction-level advisory lock serializes all official writers across
    # web sessions AND the workspace CLI, before any paid request.
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        from src.admin_lock_authority import require
        require(surface, conn)
        pinned = conn.execute("SELECT results FROM ledger_simulations WHERE game_id=%s FOR SHARE",
                              (game_id,)).fetchone()
        if not pinned or pinned["results"]["simmed_at"] != current["result"]["simmed_at"]:
            raise ValueError("The displayed simulation changed. Review the latest simulation before locking.")
        if conn.execute("SELECT 1 FROM ledger_picks WHERE game_id=%s", (game_id,)).fetchone():
            raise ValueError("Already locked; existing pick was not changed")
        triggers = conn.execute("SELECT count(*) AS n FROM pg_trigger WHERE tgrelid='ledger_picks'::regclass "
                                "AND NOT tgisinternal AND tgenabled <> 'D'").fetchone()["n"]
        if triggers < 2:
            raise ValueError("Database immutability triggers are missing; refusing to lock")
        from src.picks import check_before_kickoff
        check_before_kickoff(games)
        with tempfile.TemporaryDirectory(prefix="ledger-lock-") as folder:
            folder = Path(folder)
            pull, quotes = lock_quotes(bundle, games)
            from src.market_freshness import require_reviewed_market
            require_reviewed_market(review, quotes.iloc[0].to_dict())
            if review.get("bundle_id"):
                from src.publish_model import model_manifest
                if model_manifest()["sha256"] != review["bundle_id"]:
                    raise ValueError("Bundle changed during publishing. Open a new preview.")
            prediction = pd.DataFrame([current["result"]["projection"]])
            prediction = prediction.drop(columns=[c for c in quotes if c != "game_id" and c in prediction])
            prediction = prediction.merge(quotes, on="game_id", validate="one_to_one")
            path = folder/"official.csv"
            # Explicit path invokes the unchanged CSV row generator and validation;
            # this temporary file is not canonical storage.
            lock_picks(prediction, games, pull, path=path)
            rows = list(csv.DictReader(path.open()))
            if len(rows) != 1 or set(rows[0]) != set(PICK_FIELDS):
                raise ValueError("Official row generation failed")
            rows[0]["model_version"] = bundle["model_version"]
            count = store.append_picks(rows, {"bundle_id": bundle["bundle_id"], "inputs": inputs,
                                             "qb_confirmation": review["token"]}, conn)
            from src.public_lock_outbox import retain
            retain(conn, bundle, game_id, inputs, current["result"], rows[0])
            if dry_run:
                # Execute the real insert and all guards, then discard the pick
                # AND its outbox entry. Never call post-commit publication hooks.
                staged_pick = conn.execute("SELECT count(*) AS n FROM ledger_picks WHERE game_id=%s",
                                           (game_id,)).fetchone()["n"]
                staged_publication = conn.execute(
                    "SELECT count(*) AS n FROM ledger_public_lock_outbox WHERE game_id=%s",
                    (game_id,)).fetchone()["n"]
                if count != 1 or staged_pick != 1 or staged_publication != 1:
                    raise ValueError("Lock rehearsal did not stage exactly one pick and public snapshot")
                conn.rollback()
                return count
    # No model changes or lock rewrites: publish the exact retained display copy
    # only after the official transaction succeeds.
    from src.public_lock_outbox import retry
    try:
        retry(bundle, game_id)
    except Exception:
        import logging
        logging.exception("Official pick locked; public snapshot awaits retry")
    try:
        from src.workflow_actions import after_lock
        after_lock(game_id)
    except Exception:
        import logging
        logging.exception("Official lock unchanged; replay publication awaits retry")
    return count
