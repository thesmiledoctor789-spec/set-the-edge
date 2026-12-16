"""Deployment post kits: official saved numbers plus one frozen-engine replay."""
import copy
import hashlib
import json
from pathlib import Path
import pickle
import resource
import shutil
import subprocess
import tempfile
import time

import numpy as np
import pandas as pd
from src import workflow_store as queue

RESOURCES = Path("generated-artifacts/workflow-resources")


def _same_forecast(saved, rerun):
    """Fail closed if the saved official run cannot be reproduced for selection."""
    fields = ["win_probability_home", "projected_margin", "projected_total"]
    fields += [f"{side}_{stat}_median" for side in ("home", "away")
               for stat in ("points", "passing_yards", "rushing_yards")]
    for field in fields:
        label = field.replace("home_", saved["summary"].get("home_team", "Home") + " ").replace(
            "away_", saved["summary"].get("away_team", "Away") + " ").replace("_", " ")
        np.testing.assert_allclose(saved["summary"][field], rerun["summary"][field], atol=1e-9, rtol=0,
            err_msg="Saved official forecast mismatch before replay play 1: " + label +
                    f". Saved {saved['summary'][field]}; regenerated {rerun['summary'][field]}.")
    players = {str(p["player_id"]): p for p in rerun["players"]}
    for p in saved["players"]:
        other = players.get(str(p["player_id"]))
        if other is None:
            raise ValueError("Saved official player population cannot be reproduced")
        for key, value in p.items():
            if key.endswith("_median") and isinstance(value, (int, float)) and value is not None:
                np.testing.assert_allclose(value, other.get(key), atol=1e-9, rtol=0,
                    err_msg=f"Saved official forecast mismatch: {p.get('team', 'Unknown team')} "
                            f"{p.get('player_name', p['player_id'])}, "
                            f"{key.replace('_', ' ')}. Saved {value}; regenerated {other.get(key)}. "
                            "This is forecast reproduction before replay play 1, not replay scoring.")


def representative(package, game_id, saved, *, seed=1102, reference_kit=None, batch_sink=None):
    from src import simlab
    from src.pbp_sim.story_runtime import current_pack, fingerprint
    from src.pbp_sim.story_selection import select, conditions, highlights, LABEL
    from src.pbp_sim.story_review import pairings, roster_review
    from src.pbp_sim.phase11b import parameters
    from src.pbp_sim.core import simulate
    b = package["bundle"]
    game = simlab.fixture(b, game_id)
    joint = {}
    # Official inference is deterministic. Recreate joint draws for distance only;
    # every displayed forecast remains the retained Final/News run's value/time.
    reference = None
    if reference_kit is not None:
        if reference_kit.get("simmed_at") != saved["simmed_at"]:
            raise ValueError("Retained kit belongs to another official simulation")
        reference = reference_kit["selection"]["features"]
    else:
        from src.player_usage import retained_usage
        from src.retained_inference import retained_bundle
        with retained_usage(saved):
            rerun = simlab.simulate(retained_bundle(b, saved), game_id, saved["inputs"],
                                   check_kickoff=False, joint_sink=joint)
        _same_forecast(saved, rerun)
    pack, warnings = current_pack(package, game, saved)
    from src.pbp_sim.story_selection import select_pool
    batch, selection = select_pool(pack,game.home_team,game.away_team,saved,
        b["players"].history,b["season"],b["week"],joint,seed=seed,reference_features=reference)
    seed = selection["batch_seed"]
    if batch_sink is not None:
        batch_sink.update(batch=batch, pack=pack)
    if reference_kit is not None:
        old_index = reference_kit["selection"]["index"]
        selection["sanity"]["prior_index"] = old_index
        selection["sanity"]["prior_rejections"] = [
            name for name, bad in batch["sanity"]["rules"].items() if bad[old_index]]
    replay = simulate(pack, game.home_team, game.away_team, sims=selection["batch_sims"], seed=seed,
                      trace_index=selection["index"])
    from src.pbp_sim.replay_checks import validate_scores, validate_draws
    validate_draws(batch["draws"], replay["draws"], game.home_team, game.away_team)
    selected = batch["draws"].iloc[selection["index"]]
    validate_scores(replay["play_log"], game.home_team, game.away_team,
                    {game.home_team: selected.home_points, game.away_team: selected.away_points})
    facts, suggested = pairings(package, saved, 30)
    story = dict(label=LABEL, game_id=game_id, home=game.home_team, away=game.away_team,
                 official=copy.deepcopy(saved), selection=selection,
                 panel_players=selection["panel_players"], play_log=replay["play_log"],
                 team_stats=batch["draws"].iloc[selection["index"]].to_dict(),
                 facts=facts, suggested=suggested,
                 conditions=conditions(saved, joint) if joint else dict(
                     team=game.home_team if saved["summary"]["win_probability_home"] < .5 else game.away_team,
                     baseline=min(saved["summary"]["win_probability_home"], 1-saved["summary"]["win_probability_home"]),
                     conditions=[], unavailable=["Retained joint draws unavailable"]),
                 highlights=highlights(replay["play_log"], players=saved["players"]),
                 roster_review=roster_review(b, saved), warnings=warnings, seed=seed,
                 engine_sims=selection["total_candidates"], official_sims=len(joint["teams"]) if joint else saved["summary"]["draws"],
                 input_hash=fingerprint(saved["inputs"]), freeze=parameters()[1]["parameter_sha256"])
    story["engine_version"] = parameters()[1]["engine_version"]
    if reference is not None:
        story["retained_underdog_posts"] = [p["text"] for p in reference_kit.get("posts", [])
                                           if p["section"] == "How The Underdog Wins"]
        story["warnings"].append("Selection uses exact official medians/SDs retained by the same Final kit; "
                                 "existing conditional copy is retained, not recalculated from changed inputs.")
    return story


def broadcast(story, package):
    from scripts.prepare_broadcast import finite_json, logos
    from scripts.broadcast_stats import add_running_stats, drive_summaries
    from src.pbp_sim.replay_wp import replay_probabilities
    # Never fit a display model as an accidental side effect of a render.
    artifact = pickle.loads((RESOURCES/"replay_wp.pickle").read_bytes())
    official = story["official"]
    market = story["market"]
    spread = market.get("consensus_spread")
    if spread is None:
        raise ValueError("No captured market spread for this official sim; replay WP requires a reviewed line")
    pregame = float(official["summary"]["win_probability_home"])
    plays = finite_json(story["play_log"].to_dict("records"))
    plays = replay_probabilities(artifact, plays, story["home"], pregame, float(spread))
    images, missing = logos((story["away"], story["home"]))
    coverage = {}
    for team in (story["away"], story["home"]):
        facts = [f for f in package["facts"] if f.get("team") == team and f["label"] == "Single High"]
        coverage[team] = dict(single_high_rate=facts[0]["value"] if facts else None,
                              box_count=None, sources=[f["source"] for f in facts])
    data = dict(home=story["home"], away=story["away"], game_id=story["game_id"],
                official_home_win_probability=pregame, official_pregame_spread=float(spread),
                official_simmed_at=official["simmed_at"],
                players=[{k: p[k] for k in ("player_id", "player_name", "team", "position")}
                         for p in official["players"]],
                panel_players=story["panel_players"], plays=plays, coverage=coverage,
                logos=images, missing_logos=missing, frozen_sha256=story["freeze"],
                limitations=story["warnings"],
                wp_model=dict(fitted_years=artifact["fitted_years"], validation=artifact["report"]))
    add_running_stats(data)
    data["drive_summaries"] = drive_summaries(plays)
    return finite_json(data)


def prepared_package(b):
    """Identical current-input preparation for deployed and offline kit generation."""
    package = pickle.loads((RESOURCES/"package.pickle").read_bytes())
    package["bundle"] = b
    package["kernel"] = json.loads((RESOURCES/"kernel.json").read_text())
    # Source/context refresh is descriptive only; frozen strength heads and
    # player-by-coverage fitted splits are retained from the verified release.
    from src.workflow_weekly import refresh_private_context
    package["context_sources"] = refresh_private_context(b)
    from src.pbp_sim.context_sources import profiles
    from src.pbp_sim.personnel import history, profiles as personnel_profiles
    from src.pbp_sim.story_facts import prepare_facts
    from src.pbp_sim.context_policy import policies
    package["context"] = profiles(b["season"], b["week"])
    package["personnel"], _ = personnel_profiles(history(), b["season"], b["week"])
    package["facts"] = prepare_facts(b, b["week"])
    # Keep frozen split effects, replace only the owner-uploaded current mix.
    coverage_file = Path(f"data/processed/engine_audit/season_{b['season']}_before_week_{b['week']:02d}/coverage_profiles_2026.csv")
    try:
        coverage = pd.read_csv(coverage_file).set_index("team")
    except (pd.errors.EmptyDataError, FileNotFoundError, KeyError):
        # An empty/missing current-coverage export must not block a kit: keep
        # the frozen fitted coverage mix and say so.
        print(f"Current coverage profiles unavailable ({coverage_file}); using the frozen coverage mix", flush=True)
        coverage = pd.DataFrame()
    for fitted in package["coverage"].values():
        for team, row in coverage.iterrows():
            for cov in ("man", "zone"):
                fitted["mix"].loc[team, cov] = row["blended_2026_"+cov+"_rate"]
            fitted["mix"].loc[team, "other"] = 1-sum(fitted["mix"].loc[team, ["man", "zone"]])
    policy = policies(b["season"], b["week"])
    for team in package["kernel"]["teams"]:
        if team in policy:
            package["kernel"]["teams"][team]["policy_context"] = policy[team]
    return package


def generate(job, bundle):
    from src.workflow_assets import ensure_runtime, put_file
    from src.publish_model import load_model_version
    from src.pbp_sim.phase11b import parameters
    from src.pbp_sim.story_thread import draft
    from src.pbp_sim.story_store import load as manual_inputs
    from src.workflow_actions import runtime_status
    from src.context_refresh import summary as context_summary
    started = time.perf_counter()
    ensure_runtime()
    parameters()
    status = runtime_status()
    minimum = int(__import__("os").getenv("WORKFLOW_MIN_RENDER_MEMORY_MB", "4096"))
    if status["memory_limit_mb"] and status["memory_limit_mb"] < minimum:
        raise RuntimeError(f"Kit needs at least {minimum} MB configured memory; runtime limit "
                           f"is {status['memory_limit_mb']} MB. Increase Reserved VM memory before retry.")
    if not status["ffmpeg"] or not status["node"]:
        raise ValueError("Replay runtime lacks ffmpeg or Node; publish with the configured system packages")
    stage = queue.latest_official(job["game_id"])
    if not stage:
        raise ValueError("Click Re-run now for this game first; a kit is built from that sim.")
    saved = stage["result"]["official"]
    b = load_model_version(stage["result"]["bundle_id"])
    package = prepared_package(b)
    queue.update(job["id"], progress=.1, message="Selecting typical game against retained official simulation")
    prior_kit = queue.latest_kit(job["game_id"])
    reference_kit = prior_kit["result"] if (prior_kit and
        prior_kit["result"].get("official_job_id") == stage["id"] and
        prior_kit["result"].get("engine_version") == parameters()[1]["engine_version"]) else None
    story = representative(package, job["game_id"], saved, reference_kit=reference_kit)
    story["market"] = dict(consensus_spread=saved["summary"].get("consensus_spread"),
                            consensus_total=saved["summary"].get("consensus_total"))
    manual = manual_inputs(job["game_id"])
    posts = draft(story, manual=manual, short=True, market=story["market"])
    from src.pbp_sim.story_runtime import scenario
    if manual.get("scenario_player_id"):
        alternate = scenario(package, story, manual["scenario_player_id"])
        posts = draft(story, manual=manual, scenario=alternate, short=True, market=story["market"])
    queue.update(job["id"], progress=.3, message="Writing the thread and game card")
    assets = []
    with tempfile.TemporaryDirectory(prefix="ledger-kit-", dir="generated-artifacts") as folder:
        folder = Path(folder)
        data = broadcast(story, package)
        # Holiday and primetime games get their own look; the replay itself is unchanged.
        from src.game_theme import for_video
        data["theme"] = for_video(job["game_id"])
        # The thread tells the featured game from the same play log the video shows.
        try:
            from src.pbp_sim import story_narrative
            told = story_narrative.write(data, story, market=story["market"], manual=manual)
            posts = told + [p for p in posts if p["section"] == "Player-Out Scenario"]
        except Exception as exc:
            from src.workflow_worker import redact
            queue.log(job["id"], "Story thread failed; the plain thread was written instead: " + redact(str(exc)))
        file = folder/"broadcast.json"
        file.write_text(json.dumps(data, allow_nan=False))
        # A kit is exactly three things: the thread, the game card and the full
        # replay video. The quick ones go first so they are usable while the
        # video renders.
        from src.pbp_sim.story_narrative import text_file
        (folder/"thread.txt").write_text(text_file(posts))
        assets.append(put_file(folder/"thread.txt"))
        try:
            from src.game_card import render as render_card
            assets.append(put_file(render_card(job["game_id"], folder)))
        except Exception as exc:
            from src.workflow_worker import redact
            queue.log(job["id"], "Game card skipped: " + redact(str(exc)))
        queue.update(job["id"], progress=.4, message="Rendering the full replay video", result=dict(
            partial=True, official_job_id=stage["id"], simmed_at=saved["simmed_at"],
            posts=posts, assets=assets, selection=story["selection"],
            frozen_sha256=story["freeze"], notes=story["warnings"]))
        # Arguments are fixed program paths, never shell commands or UI text.
        from src.render_process import run
        run(["node", "scripts/render_broadcast.mjs", "full", "--data", str(file),
             "--out", str(folder)], timeout=7200)
        for rendered in sorted(folder.glob("*.mp4")):
            assets.append(put_file(rendered))
        current = queue.latest_official(job["game_id"])
        if not current or current["id"] != stage["id"]:
            raise ValueError("The game was re-simmed while the video rendered; build the kit again.")
        timings = json.loads((folder/"render_timings.json").read_text())
    current = queue.latest_official(job["game_id"])
    if not current or current["id"] != stage["id"]:
        raise ValueError("Official simulation changed while rendering; kit retained privately but not published. Retry.")
    return dict(official_job_id=stage["id"], simmed_at=saved["simmed_at"], posts=posts, assets=assets,
                timings=timings, selection=story["selection"], frozen_sha256=story["freeze"],
                runtime=status, seconds=time.perf_counter()-started,
                peak_worker_rss_mb=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024),
                peak_child_rss_mb=round(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss/1024),
                engine_version=story["engine_version"], notes=story["warnings"]+[
                    "Official numbers and timestamp are from the retained Final/News sim.",
                    "Frozen empirical flow kernels and strength coefficients are reused, not refitted.",
                    "Illustrative routes/formations are not tracking data.",
                    "Missing logos: "+(", ".join(data["missing_logos"]) or "None")]+(
                    [context_summary(package["context_sources"])] if package.get("context_sources") else []))
