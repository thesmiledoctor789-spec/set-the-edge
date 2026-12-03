"""Regenerate reviewed private assets from a retained production sim, without locks."""
import argparse
import json
import pickle
from pathlib import Path

from src.pbp_sim.story_thread import draft
from src.workflow_kit import representative, broadcast, prepared_package
from src.publish_model import load_model_version


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    record = json.loads(args.source.read_text())
    saved = record["stage"]["result"]["official"]
    package = prepared_package(load_model_version(saved["bundle_id"]))
    if record["kit"]["result"]["official_job_id"] != record["stage"]["id"]:
        raise ValueError("Prior kit is not from the retained Final")
    story = representative(package, record["stage"]["game_id"], saved,
                           reference_kit=record["kit"]["result"])
    story["market"] = dict(consensus_spread=saved["summary"].get("consensus_spread"),
                           consensus_total=saved["summary"].get("consensus_total"))
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "story.pickle").write_bytes(pickle.dumps(story))
    (args.out / "broadcast.json").write_text(json.dumps(broadcast(story, package), allow_nan=False))
    posts = draft(story, manual={}, short=True, market=story["market"])
    (args.out / "thread.txt").write_text("\n\n".join(f"{i+1}. {p['text']}" for i,p in enumerate(posts)))
    from src import simlab
    from src.pbp_sim.story_runtime import current_pack
    game = simlab.fixture(package["bundle"], story["game_id"])
    pack, _ = current_pack(package, game, saved)
    names = {str(p["player_id"]): p for p in saved["players"]}
    carry = []
    profile = pack["teams"]["BAL"]["personnel"]["rusher"]
    for pid, share in zip(profile["ids"], profile["shares"]):
        p = names.get(str(pid), {})
        carry.append(dict(player=p.get("player_name", str(pid)), engine_share=float(share),
                          official_share=p.get("carry_share"), out=p.get("is_out"),
                          availability_source=p.get("availability_source")))
    old = record["kit"]["result"]["selection"]
    # Recover exactly the former replay index under the same current pack.
    from src.pbp_sim.core import simulate
    old_trace = simulate(pack, game.home_team, game.away_team, sims=5000, seed=1102,
                         trace_index=old["index"])["play_log"]
    old_trace.to_json(args.out / "old_play_log.json", orient="records")
    report = dict(selection=story["selection"], old_selection=old,
                  bal_carry_shares=carry, official_inputs=saved["inputs"],
                  official_simmed_at=saved["simmed_at"], freeze=story["freeze"],
                  notes=story["warnings"])
    (args.out / "report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
