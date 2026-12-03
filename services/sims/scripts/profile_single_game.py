"""Read-only real inference benchmark; never save forecasts or publish picks."""
import argparse
import functools
import json
import os
from pathlib import Path
import resource
import time


def memory(stage):
    from src.workflow_memory import tree_rss_mib
    print(json.dumps(dict(stage=stage, rss_mib=round(tree_rss_mib(os.getpid()), 1),
                          peak_mib=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024, 1))),
          flush=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--game", default="2026_10_KC_ATL")
    p.add_argument("--refresh", action="store_true", help="Also measure live source refresh without publishing")
    args = p.parse_args()
    from src.publish_model import load_model
    memory("imports")
    if args.refresh:
        from src.workflow_weekly import refresh_injuries
        from src.trade_adjustments import apply_bundle
        from src.roster_corrections import apply_bundle as correct
        from src.publish_model import compact_bundle
        b = correct(apply_bundle(compact_bundle(refresh_injuries(2026, 10, publish=False))))
        b["bundle_id"] = "unpublished-memory-profile"
        # Exercise production serialization, but never upload or move a pointer.
        import io, gzip, pickle
        output = io.BytesIO()
        with gzip.GzipFile(fileobj=output, mode="wb", compresslevel=3) as stream:
            pickle.dump(b, stream, protocol=pickle.HIGHEST_PROTOCOL)
        memory("source refresh and streaming serialization")
        output.close()
    else:
        b = load_model()
    memory("bundle loaded")
    # Stage boundaries attribute peaks without changing numerical operations.
    from src import player_project, player_efficiency, simulation, features
    def instrument(owner, name):
        fn = getattr(owner, name)
        @functools.wraps(fn)
        def call(*a, **kw):
            memory(name+" start")
            value = fn(*a, **kw)
            memory(name+" end")
            return value
        setattr(owner, name, call)
    for owner, name in ((player_project, "project_team"), (simulation, "simulate_game"),
                         (features, "build_features"), (player_efficiency.PlayerEfficiency, "adjust")):
        instrument(owner, name)
    from src import simlab
    from src.weather import kickoff_weather
    g = simlab.fixture(b, args.game)
    inputs = dict(qbs={g.home_team: "Michael Penix Jr.", g.away_team: "Patrick Mahomes"},
                  players=[], weather=kickoff_weather(g, b["schedules"]),
                  manual_spread=None, manual_total=None)
    memory("inputs ready")
    start = time.monotonic()
    result = simlab.simulate(b, args.game, inputs)
    memory("simulation complete")
    print(json.dumps(dict(game=args.game, bundle_id=b["bundle_id"], seconds=round(time.monotonic()-start, 2),
                          players=len(result["players"]), summary=result["summary"])), flush=True)
    out = Path("generated-artifacts/single-game-profile")
    out.mkdir(parents=True, exist_ok=True)
    (out/"latest-result.json").write_text(json.dumps(result))


if __name__ == "__main__":
    main()
