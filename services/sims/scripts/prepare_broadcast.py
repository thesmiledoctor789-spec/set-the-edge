"""Build private presentation inputs from an existing immutable traced replay."""
import base64
import hashlib
import json
import pickle
from pathlib import Path

import numpy as np
import pandas as pd

from src.pbp_sim.replay_wp import ROOT, fit, replay_probabilities
from src.pbp_sim.story_prepare import load
from scripts.broadcast_stats import add_running_stats, drive_summaries


def finite_json(value):
    if isinstance(value, dict):
        return {str(k): finite_json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [finite_json(v) for v in value]
    if isinstance(value, (float, np.floating)):
        return float(value) if np.isfinite(value) else None
    if isinstance(value, np.integer):
        return int(value)
    return value


def logos(teams, roots=(Path("assets/logos"), Path("/assets/logos"))):
    """Only local, user-supplied files. No network logo sources."""
    result, missing = {}, []
    for team in teams:
        file = next((root/f"{team}.png" for root in roots if (root/f"{team}.png").is_file()), None)
        if file is None:
            result[team] = None
            missing.append(team)
        else:
            from PIL import Image
            with Image.open(file) as image:
                image.verify()
            result[team] = "data:image/png;base64,"+base64.b64encode(file.read_bytes()).decode("ascii")
    return result, missing


def coverage_profiles(package, teams):
    result = {team: dict(single_high_rate=None, box_count=None, sources=[]) for team in teams}
    for fact in package["facts"]:
        team = fact.get("team")
        if team in result and fact["label"] == "Single High":
            result[team]["single_high_rate"] = float(fact["value"])
            result[team]["sources"].append(fact["source"]+"; "+fact["note"])
    # Actual charted box-count tendency. Match on both game and play; no future Week 9 rows.
    ftn = pd.read_parquet("data/raw/ftn_charting_2026.parquet",
                         columns=["nflverse_game_id", "nflverse_play_id", "week", "n_defense_box"])
    pbp = pd.read_parquet("data/raw/pbp_2026.parquet", columns=["game_id", "play_id", "defteam", "week"])
    ftn = ftn.loc[ftn.week.lt(9)].drop(columns="week")
    merged = ftn.merge(pbp.loc[pbp.week.lt(9)], left_on=["nflverse_game_id", "nflverse_play_id"],
                       right_on=["game_id", "play_id"], validate="one_to_one")
    for team in teams:
        values = merged.loc[merged.defteam.eq(team), "n_defense_box"].dropna()
        if len(values):
            result[team]["box_count"] = float(values.mean())
            result[team]["sources"].append(f"FTN 2026 through Week 8; {len(values)} matched box-count observations")
    return result


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    source = Path("generated-artifacts/phase11b/LV_SF_replay_fixes.pickle")
    original = source.read_bytes()
    story = pickle.loads(original)
    artifact_file = ROOT / "replay_wp.pickle"
    artifact = pickle.loads(artifact_file.read_bytes()) if artifact_file.exists() else fit()
    plays = finite_json(story["play_log"].to_dict("records"))
    official = story["official"]
    spread = float(story["market"]["consensus_spread"])
    pregame = float(official["summary"]["win_probability_home"])
    plays = replay_probabilities(artifact, plays, story["home"], pregame, spread)
    logo_files, missing = logos((story["away"], story["home"]))
    package = load()
    data = dict(home=story["home"], away=story["away"], game_id=story["game_id"],
                official_home_win_probability=pregame, official_pregame_spread=spread,
                players=[{k: p[k] for k in ("player_id", "player_name", "team", "position")} for p in official["players"]],
                panel_players=story["panel_players"], plays=plays,
                coverage=coverage_profiles(package, (story["home"], story["away"])),
                logos=logo_files, missing_logos=missing, frozen_sha256=story["freeze"],
                source_trace_sha256=hashlib.sha256(original).hexdigest(),
                wp_model=dict(fitted_years=artifact["fitted_years"], validation=artifact["report"],
                              official_anchor="Decaying log-odds offset; exact official starting probability."),
                limitations=[
                    "Player positions, formations, routes, air-yard splits and run lanes are illustrative, not tracked.",
                    "Timeouts are not logged and are omitted. Overlay WP marginalizes historical joint timeout counts.",
                    "Kickoffs are not separate traced events; scoring/halftime transitions are illustrative, not extra simulated plays.",
                    "Punt gross/return distances are not logged. Animation does not assert measured kick or return yards.",
                    "Coverage and FTN box counts are defensive tendencies, not observed play calls.",
                    "Private display-only win-probability model never changes engine, projections, props or picks.",
                    "Evans and Samuel injury conflicts remain unchanged pending owner overrides."])
    add_running_stats(data)
    data["drive_summaries"] = drive_summaries(plays)
    (ROOT / "LV_SF_broadcast.json").write_text(json.dumps(finite_json(data), allow_nan=False))
    assert source.read_bytes() == original
    print(json.dumps(dict(plays=len(plays), missing_logos=missing, coverage=data["coverage"],
                          validation=artifact["report"], source_unchanged=True), indent=2), flush=True)


if __name__ == "__main__":
    main()
