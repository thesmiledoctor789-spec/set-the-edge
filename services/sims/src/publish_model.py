"""Freeze existing models in the workspace and publish a self-contained sim bundle."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import pickle
import platform
import time
from datetime import datetime, timezone

import pandas as pd
import sklearn

from src import config

MANIFEST = "sunday-ledger/model/latest.json"
BUNDLE_SCHEMA = 2


def build_bundle(season, week):
    from src.availability_effects import load_effects
    from src.features import build_features
    from src.game_model import fit_models
    from src.model_version import model_version
    from src.odds import load_snapshots
    from src.pick_context import prior_week_errors
    from src.player_data import require_prior_player_week
    from src.player_efficiency import PlayerEfficiency
    from src.player_tuning import load_concentrations
    from src.player_usage import build_history
    from src.qb_cache import precompute_qb_ratings
    from src.ratings_cache import load_schedules, precompute_ratings
    from src.simulation import residual_pool
    from src.team_stats import STATS, build_components, fit_stat_heads, paired_residuals
    from src.control_panel import tendencies

    started = time.perf_counter()
    schedules = load_schedules(season)
    ratings = precompute_ratings(schedules, end_season=season)
    qbs = precompute_qb_ratings(schedules, end_season=season)
    print("Freezing existing game and team models...", flush=True)
    features, game_history, history, pairs = build_components(schedules, ratings, qbs, season=season)
    game_models = fit_models(features, season, include_qb=True)
    train = history.loc[history.season.lt(season)]
    _, stat_models = fit_stat_heads(train, train.iloc[:2], return_models=True)
    effects = load_effects()
    for target in (*STATS, "margin", "total"):
        effects.model(season, target)
    _, adjusted_history = effects.apply_components(effects.games.copy(), history.copy())
    pairs = paired_residuals(adjusted_history)
    _, pool = residual_pool(pairs, season)
    residual_max_season = int(pairs.loc[pairs.season.lt(season), "season"].max())
    # These training tables are not part of the inference bundle. Release them
    # before constructing the player histories and fitted availability caches.
    del features, game_history, history, train, adjusted_history, pairs
    import gc
    gc.collect()
    print("Freezing player usage, efficiency and availability...", flush=True)
    players = build_history(season)
    from src.qb_rushing_profile import enrich_history
    players.history = enrich_history(players.history)
    efficiency = PlayerEfficiency(players, availability_layer=effects.layer, team_predictions=effects.teams)
    efficiency.priors(season)
    efficiency.defense(season, week)
    players.role_priors(season)
    fixtures = schedules.loc[schedules.season.eq(season) & schedules.week.eq(week)
                             & schedules.game_type.eq("REG")].copy()
    if fixtures.empty:
        raise ValueError("No games for requested bundle period")
    # The live sim sees only these rows, so they carry last week's market ratings from the full schedule.
    from src.market_prior import add_market_prior
    fixtures = add_market_prior(fixtures, schedules)
    from src.qb_features import load_overrides
    defaults = build_features(fixtures, ratings, qbs, overrides=load_overrides())
    for index, row in defaults.iterrows():
        for side in ("home", "away"):
            roster = effects.layer.snapshot(season, week, row[side+"_team"], historical=False)
            match = roster.loc[roster.player_id.eq(row[side+"_starter_qb_id"]) & roster.position.eq("QB")]
            if len(match) != 1:
                raise ValueError(f"{row[side+'_team']}: cannot uniquely resolve default QB identity")
            defaults.loc[index,side+"_starter_qb_name"] = match.iloc[0].player_name
    qb_defaults = defaults[
        ["game_id", "home_starter_qb_name", "away_starter_qb_name"]].set_index("game_id")
    errors = prior_week_errors(schedules.loc[schedules.season.eq(season)], season, week)
    try:
        require_prior_player_week(season, week)
    except (ValueError, RuntimeError) as exc:
        errors.append(str(exc))
    if ratings.loc[ratings.season.eq(season) & ratings.as_of_week.eq(week)].empty:
        errors.append("Exact as-of-week ratings are unavailable")
    from src.qb_exit import exit_model
    from src.qb_bias import start_probability
    calibration = dict(exit_model=exit_model(season),
                       start_probability={flag: start_probability(season, flag) for flag in (False, True)},
                       rushing_priors=pd.read_csv(config.PROCESSED_DIR/"qb_rushing_priors.csv"))
    from src.cb_availability import ROLE_MAP
    for role in set(ROLE_MAP.values()):
        for metric in ("ypt", "share"):
            efficiency.cb_effects.model(season, role, metric)
    holds = pd.read_csv(config.QB_REVIEW_HOLDS_PATH).to_dict("records")
    from src.simlab_market import quote_rows
    return dict(schema=BUNDLE_SCHEMA, season=season, week=week, model_version=model_version(),
                published_at=datetime.now(timezone.utc).isoformat(), python=platform.python_version(),
                sklearn=sklearn.__version__, schedules=schedules, fixtures=fixtures, ratings=ratings,
                qbs=qbs, qb_defaults=qb_defaults, game_models=game_models, stat_models=stat_models, effects=effects,
                residual_pool=pool, residual_max_season=residual_max_season,
                players=players, efficiency=efficiency, concentrations=load_concentrations(),
                calibration=calibration, odds=load_snapshots(), holds=holds,
                market_quotes=quote_rows(list(fixtures.game_id)),
                tendencies=tendencies(season, week, config.TEAMS), errors=list(dict.fromkeys(errors)),
                build_seconds=time.perf_counter()-started)


def compact_bundle(bundle):
    """Drop unused historical depth snapshots, not training rows or coefficients.

    Online inference targets this bundle's one future week. The existing player
    snapshot chooses the last chart strictly before now/kickoff per team/player;
    older copies cannot affect that selection. All usage history is retained.
    """
    players = bundle["players"]
    depth = players.depth.loc[players.depth.season.eq(bundle["season"])].copy()
    now = pd.Timestamp(bundle["published_at"])
    if "dt" in depth and depth.dt.notna().any():
        depth = depth.loc[depth["_captured"].lt(now)]
        parts = [group.sort_values("dt").drop_duplicates("gsis_id", keep="last")
                 for _, group in depth.groupby("team_code", sort=False)]
        depth = pd.concat(parts, ignore_index=True) if parts else depth.iloc[:0]
    else:
        depth = depth.loc[depth.week.lt(bundle["week"])]
        depth = depth.sort_values("week").drop_duplicates(["team_code", "gsis_id"], keep="last")
    players.depth = depth
    players._depth_cache.clear()
    # Historical availability snapshots are training caches, not fitted models.
    layer = bundle["effects"].layer
    layer.cache.clear()
    layer._groups = {k: v for k, v in layer._groups.items() if k[0] == bundle["season"]}
    bundle["compacted"] = True
    return bundle


def upload_bundle(bundle):
    from replit.object_storage import Client
    from src.trade_adjustments import apply_bundle
    bundle = apply_bundle(bundle)
    from src.roster_corrections import apply_bundle as correct_rosters
    bundle = correct_rosters(bundle)
    # Stream pickle into gzip; never allocate an additional full uncompressed
    # bundle alongside both the loaded model and the compressed upload.
    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, mode="wb", compresslevel=3) as compressed:
        pickle.dump(bundle, compressed, protocol=pickle.HIGHEST_PROTOCOL)
    raw = output.getvalue()
    digest = hashlib.sha256(raw).hexdigest()
    key = f"sunday-ledger/model/{digest}.pkl.gz"
    client = Client()
    client.upload_from_bytes(key, raw)
    manifest = {k: bundle[k] for k in ("schema", "season", "week", "model_version", "published_at",
                                      "python", "sklearn", "errors", "build_seconds")}
    manifest.update(object=key, sha256=digest, bytes=len(raw))
    # Immutable content first, pointer last: readers never observe partial bundles.
    client.upload_from_text(MANIFEST, json.dumps(manifest))
    return manifest


def publish_model(season, week):
    return upload_bundle(compact_bundle(build_bundle(season, week)))


def model_manifest():
    """Read and validate the small latest pointer without deserializing a model."""
    from replit.object_storage import Client
    manifest = json.loads(Client().download_as_text(MANIFEST))
    if manifest["schema"] != BUNDLE_SCHEMA or manifest["sklearn"] != sklearn.__version__:
        raise ValueError("Model bundle format/dependencies changed; republish the workspace bundle")
    from src.model_version import model_version
    if manifest["model_version"] != model_version():
        raise ValueError("Configured model parameters differ from the bundle; republish it from the workspace")
    return manifest


def _decode_bundle(raw):
    # Do not retain an entire decompressed pickle alongside the decoded model.
    # Drain through EOF as well: pickle.load stops before gzip's CRC/trailer.
    with io.BufferedReader(gzip.GzipFile(fileobj=io.BytesIO(raw))) as stream:
        bundle = pickle.load(stream)
        while stream.read(1024 * 1024):
            pass
    return bundle


def _load_model_manifest(manifest):
    """Load the exact object from an already-validated pointer snapshot."""
    from replit.object_storage import Client
    client = Client()
    raw = client.download_as_bytes(manifest["object"])
    if hashlib.sha256(raw).hexdigest() != manifest["sha256"]:
        raise ValueError("Model bundle checksum mismatch")
    bundle = _decode_bundle(raw)
    bundle["bundle_id"] = manifest["sha256"]
    # QB holds are reference data in the bundle, not editable deployment files.
    # Games the NFL moved after the schedule was built use the books' kickoff.
    from src.kickoff_corrections import apply_bundle
    return apply_bundle(bundle)


def load_model():
    """Fresh isolated model for jobs; only trusted artifacts from our private bucket."""
    return _load_model_manifest(model_manifest())


def load_cached_model():
    """Share the latest model among background readers in this process only."""
    from src.model_bundle_cache import latest
    return latest.get()


def load_model_version(bundle_id):
    """Replay a retained official run with its exact immutable bundle, not latest."""
    import re
    if not re.fullmatch(r"[0-9a-f]{64}", bundle_id):
        raise ValueError("Invalid retained model bundle identity")
    from replit.object_storage import Client
    raw = Client().download_as_bytes(f"sunday-ledger/model/{bundle_id}.pkl.gz")
    if hashlib.sha256(raw).hexdigest() != bundle_id:
        raise ValueError("Retained model bundle checksum mismatch")
    b = _decode_bundle(raw)
    if b["schema"] != BUNDLE_SCHEMA or b["sklearn"] != sklearn.__version__:
        raise ValueError("Retained bundle dependencies differ; cannot silently replace its model")
    from src.model_version import model_version
    if b["model_version"] != model_version():
        raise ValueError("Retained bundle model settings differ from this code; refusing silent replacement")
    b["bundle_id"] = bundle_id
    from src.kickoff_corrections import apply_bundle
    return apply_bundle(b)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int)
    parser.add_argument("--week", type=int)
    args = parser.parse_args()
    from src.publish import _default_season_week
    season, week = _default_season_week()
    result = publish_model(args.season or season, args.week or week)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
