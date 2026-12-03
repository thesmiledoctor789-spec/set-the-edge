"""Forward-only, deterministic model provenance. Never relabel historical rows."""

import hashlib
import json

from src import config


def model_version():
    keys = ("RIDGE_ALPHA", "RECENCY_HALF_LIFE_WEEKS", "PREVIOUS_SEASON_WEIGHT",
        "GAME_MODEL_ALPHA", "MARGIN_RECENCY_HALF_LIFE_SEASONS", "QB_RIDGE_ALPHA",
        "QB_HALF_LIFE_SEASONS", "SIMULATION_RIDGE_ALPHA", "PLAYER_HALF_LIFE_WEEKS",
        "PLAYER_PRIOR_GAMES", "PLAYER_EFFICIENCY_PRIOR_ATTEMPTS",
        "PLAYER_QB_FULL_GAME_PROBABILITY", "PLAYER_QUESTIONABLE_PLAYS",
        "AVAILABILITY_ENABLED", "AVAILABILITY_RIDGE_ALPHA", "AVAILABILITY_TIER_WEIGHTS",
        "QB_TWO_PART_RUSHING", "QB_START_PRIOR_STRENGTH")
    payload = {key: getattr(config, key) for key in keys}
    short = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:10]
    return f"{config.MODEL_VERSION}+{short}"
