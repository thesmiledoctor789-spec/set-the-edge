"""Deployment-side I/O adapters around the existing weekly Python pipeline."""
import copy
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
from src import config


def fresh_source(dataset, season):
    """Bounded retries for transient upstream errors; never accept stale data."""
    from src.data_loader import load_dataset, DataUnavailableError
    for attempt in range(3):
        try:
            return load_dataset(dataset, season, refresh_current=True)
        except DataUnavailableError as exc:
            message = str(exc).lower()
            transient = any(token in message for token in
                            ("429", "500 server", "502", "503", "504", "timed out",
                             "timeout", "connection reset", "connection aborted"))
            if not transient or attempt == 2:
                raise
            delay = (2, 5)[attempt]
            print(f"{dataset.replace('_', ' ').title()} source temporarily unavailable; "
                  f"retry {attempt+2}/3 in {delay}s. No stale cache will be used.", flush=True)
            time.sleep(delay)


def refresh_sources(season, *, injuries_only=False):
    from src.data_loader import load_dataset, cache_all_seasons
    if not injuries_only:
        cache_all_seasons(season)
    for dataset in ("player_stats", "rosters", "weekly_rosters", "depth_charts", "injuries"):
        if injuries_only and dataset == "player_stats":
            continue
        print("Refreshing "+dataset, flush=True)
        fresh_source(dataset, season)
    if not injuries_only:
        # New charting is optional; missing observations remain unavailable.
        for dataset in ("ftn_charting", "participation"):
            try:
                load_dataset(dataset, season, refresh_current=True)
            except Exception:
                print(dataset+": source update unavailable; current charting coverage remains explicitly limited", flush=True)


def export_overrides(season, week):
    """Ephemeral inputs only. Postgres remains canonical; no official log is copied."""
    from src import simlab_store as store
    for kind, path in (("qb", config.QB_OVERRIDES_PATH), ("player", config.PLAYER_OVERRIDES_PATH)):
        path.parent.mkdir(parents=True, exist_ok=True)
        store.overrides(kind, season, week).to_csv(path, index=False)


def require_complete(season, week):
    from src.pick_context import prior_week_errors
    from src.data_loader import load_dataset
    from src.player_data import require_prior_player_week
    schedules = load_dataset("schedules", season).to_pandas()
    unfinished = schedules.loc[schedules.game_type.eq("REG") & schedules.week.lt(week) &
                               (schedules.home_score.isna() | schedules.away_score.isna())]
    errors = prior_week_errors(schedules, season, week)
    if not unfinished.empty:
        errors.append("Prior-week finals missing: "+", ".join(unfinished.game_id))
    require_prior_player_week(season, week)
    if errors:
        raise ValueError("Waiting for complete prior-week data: "+"; ".join(errors))


def refresh_injuries(season, week, *, publish=True, bundle=None):
    """Replace source rows and live snapshots only; fitted objects are untouched."""
    from src.workflow_assets import ensure_runtime, checkpoint
    from src.publish_model import load_model, upload_bundle
    from src.live_source_refresh import refresh
    ensure_runtime()
    from src.workflow_sources import restore_uploads
    restore_uploads()
    b = bundle if bundle is not None else load_model()
    if (b["season"], b["week"]) != (season, week):
        raise ValueError("Weekly refresh must publish this period before refreshing injuries")
    from src.live_source_refresh import source_identity
    before = source_identity(b) if publish else None
    refresh_sources(season, injuries_only=True)
    # Reuse the weekly immutable histories/coefficients. Rebuilding ten years of
    # PBP usage and availability for an injury-only job caused multi-GiB peaks.
    b = refresh(b)
    if publish:
        # Reconcile the very same roster corrections used by upload_bundle
        # before comparing, or raw source rows would look changed every time.
        from src.trade_adjustments import apply_bundle
        from src.roster_corrections import apply_bundle as correct_rosters
        b = correct_rosters(apply_bundle(b))
        after = source_identity(b)
        changed = [key for key in before if before[key] != after[key]]
        if not changed:
            print(f"Injury sources unchanged; retaining bundle {b['bundle_id']}", flush=True)
            return b
        b["source_changes"] = changed
    b["published_at"] = datetime.now(timezone.utc).isoformat()
    b["refresh_kind"] = "injury_sources_only"
    from src.stale_overrides import flagged
    b["stale_override_warnings"] = flagged(b)
    for warning in b["stale_override_warnings"]:
        print(warning["message"]+"; saved row retained for owner review", flush=True)
    if publish:
        from src.publish_model import compact_bundle
        b = compact_bundle(b)
        meta = upload_bundle(b)
        b["bundle_id"] = meta["sha256"]
        checkpoint()
        print("Injury bundle published "+meta["published_at"], flush=True)
    return b


def weekly(season, week):
    from src.workflow_actions import runtime_status
    memory = runtime_status().get("memory_limit_mb")
    if memory is not None and memory < 4096:
        raise RuntimeError("Weekly model refresh needs a Reserved VM with at least 4 GiB of memory; no fit was started")
    from src.workflow_assets import ensure_runtime, checkpoint
    from src.publish_model import publish_model
    ensure_runtime()
    from src.workflow_sources import restore_uploads
    restore_uploads()
    import json
    import subprocess
    import sys
    # OS process exit releases native Arrow/Polars/NumPy heaps and model caches,
    # rather than carrying all prior phases into player fitting/bundle creation.
    for phase in ("sources", "pipeline", "players", "bundle"):
        print("Weekly phase: "+phase, flush=True)
        subprocess.run([sys.executable, "-u", "-m", "src.workflow_refresh_phase",
                        phase, str(season), str(week)], check=True)
    return json.loads(Path("generated-artifacts/weekly-manifest.json").read_text())


def refresh_private_context(bundle):
    """Descriptive intake, not engine tuning. Frozen fitted flow heads are reused."""
    from src.engine_audit import run
    from src.workflow_sources import restore_uploads
    restore_uploads()
    print("Refreshing private sourced facts and coverage profiles", flush=True)
    run(bundle["season"], bundle["week"])
