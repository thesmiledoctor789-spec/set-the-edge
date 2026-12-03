"""Private replay regeneration. No refresh, publication, overrides, or locks."""
import json
import pickle
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd

from src import simlab
from src.publish_model import load_model
from src.pbp_sim import story_runtime, story_video
from src.pbp_sim.story_prepare import load, ROOT


def main():
    old = pickle.loads((ROOT / "LV_SF_story.pickle").read_bytes())
    package = load()
    package["bundle"] = load_model()
    assert package["bundle"]["bundle_id"] == old["official"]["bundle_id"], "Bundle changed; review before comparing."
    story = story_runtime.generate(package, old["game_id"], old["official"]["inputs"], seed=old["seed"])
    story["market"] = old["market"]
    story["verified_scenario"] = old.get("verified_scenario")
    rows = []
    for p in story["panel_players"]:
        name = p["player_name"] + " " + p["stat"]
        f = next(f for f in story["selection"]["features"] if f["feature"] == name)
        last = story["play_log"].iloc[-1]["player_stats"]
        replay = sum(r["value"] for r in last if str(r["player_id"]) == p["player_id"] and r["stat"] == p["stat"] and r["team"] == p["team"])
        assert np.isclose(replay, f["engine_value"]), (name, replay, f)
        rows.append(dict(**p, replay=replay, difference=replay-p["official_median"],
                         standardized_error=f["standardized_error"]))
    report = dict(old_distance=old["selection"]["distance"], selection=story["selection"],
                  panel=rows, team_stats=story["team_stats"])
    (ROOT / "LV_SF_replay_fixes.pickle").write_bytes(pickle.dumps(story))
    (ROOT / "LV_SF_replay_fixes.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2), flush=True)
    injury_rows = []
    data = package["bundle"]["players"].injuries
    for name in ("Mike Evans", "Deebo Samuel Sr."):
        p = next(p for p in story["official"]["players"] if p["player_name"] == name)
        matching = data.loc[data.season.eq(2026) & data.gsis_id.eq(p["player_id"])]
        latest = matching.loc[matching.week.eq(matching.week.max())]
        for _, row in latest.iterrows():
            date = row.get("date_modified")
            injury_rows.append(dict(player=name, team=row.team, season=2026, week=int(row.week),
                                    date=None if pd.isna(date) else str(date),
                                    status=row.report_status, practice=row.practice_status,
                                    injury=row.report_primary_injury,
                                    source="nflverse injury rows embedded in official bundle"))
        injury_rows.append(dict(player=name, team=p["team"], season=2026, week=9,
                                date=story["official"]["simmed_at"], status="Active (is_out=False)",
                                injury_report_week=p["injury_report_week"], source=p["availability_source"],
                                bundle_published_at=package["bundle"]["published_at"],
                                note="Simulation timestamp, not a new medical report; missing player in selected report week is not a confirmed return."))
    (ROOT / "LV_SF_injury_source_rows.json").write_text(json.dumps(injury_rows, indent=2))
    video = story_video.render(story, ROOT / "LV_SF_replay_fixed.mp4")
    rows = story["play_log"].to_dict("records")
    weights = np.array([5 if r["event"] in ("touchdown", "interception", "fumble", "safety") else
                        3 if r["down"] == 4 or "field_goal" in r["event"] else 1 for r in rows], float)
    ends = np.cumsum(weights)/weights.sum()*54
    starts = np.r_[0, ends[:-1]]
    eligible = [i for i, r in enumerate(rows) if r["quarter"] == 3 and r["down"] == 2
                and r["distance"] < r["yardline"] and r["event"] not in ("punt", "field_goal_made", "field_goal_missed")]
    mid = eligible[len(eligible)//2]
    for label, time in (("mid_drive", float((starts[mid]+ends[mid])/2)), ("final", 53.95)):
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", str(time), "-i", str(video),
                        "-frames:v", "1", str(ROOT / f"LV_SF_replay_fixed_{label}.png")], check=True)
    print("VIDEO", video, "MID_DRIVE", rows[mid], flush=True)


if __name__ == "__main__":
    main()
