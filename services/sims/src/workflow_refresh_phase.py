"""Memory-isolated weekly phases. Identical model functions and settings."""
import gc
import json
from pathlib import Path
import resource
import sys


def run(phase, season, week):
    if phase == "sources":
        from src.workflow_weekly import refresh_sources, require_complete, export_overrides
        refresh_sources(season)
        require_complete(season, week)
        export_overrides(season, week)
    elif phase == "pipeline":
        import run_weekly
        code = run_weekly.main(["--season", str(season), "--week", str(week), "--skip-odds"],
                               run_players=False)
        if code:
            raise RuntimeError("Weekly pipeline failed; previous bundle remains active")
    elif phase == "players":
        from src.player_project import project_week
        project_week(season, week)
    elif phase == "bundle":
        from src.publish_model import build_bundle, compact_bundle, upload_bundle
        from src.workflow_assets import checkpoint
        b = compact_bundle(build_bundle(season, week))
        if b["errors"]:
            raise ValueError("Bundle not published: "+"; ".join(b["errors"]))
        gc.collect()
        checkpoint()
        manifest = upload_bundle(b)
        dest = Path("generated-artifacts/weekly-manifest.json")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(manifest))
        print("MODEL BUNDLE PUBLISHED "+manifest["published_at"], flush=True)
    else:
        raise ValueError("Unknown weekly phase")


if __name__ == "__main__":
    try:
        run(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]))
    finally:
        print(f"Phase peak RSS: {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024:.1f} MiB", flush=True)
