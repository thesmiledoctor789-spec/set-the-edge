"""All model, data, and output settings. Seasons refer to NFL season years."""

from datetime import date
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = PROJECT_ROOT / "data" / "raw"
PROCESSED_DIR = PROJECT_ROOT / "data" / "processed"
START_SEASON = 2016
# January/February still belong to the previous NFL season.
TODAY = date.today()
CURRENT_SEASON = TODAY.year if TODAY.month >= 3 else TODAY.year - 1
DOWNLOAD_TIMEOUT_SECONDS = 120
PARQUET_COMPRESSION = "zstd"

# Locked using walk-forward validation on 2019-2022 ONLY.
RECENCY_HALF_LIFE_WEEKS = 10.0
PREVIOUS_SEASON_WEIGHT = 0.3
RIDGE_ALPHA = 1000.0
RIDGE_TOLERANCE = 1e-8
RATINGS_START_SEASON = 2017
VALIDATION_SEASONS = (2019, 2020, 2021, 2022)
TEST_START_SEASON = 2019
HALF_LIFE_CANDIDATES = (4.0, 6.0, 8.0, 10.0)
RATINGS_ALPHA_CANDIDATES = (10.0, 100.0, 1000.0)
GAME_MODEL_ALPHA = 100.0
# Selected on 2019–2022 only from {uniform, 1, 2, 4}; never on 2023+.
MARGIN_RECENCY_HALF_LIFE_SEASONS = 2.0
MIN_TRAINING_WEEK = 3
DOME_TEMPERATURE_F = 70.0
DISAGREEMENT_BINS = (0.0, 1.0, 2.0, 3.0, 5.0, float("inf"))
DISAGREEMENT_LABELS = ("0-1", "1-2", "2-3", "3-5", "5+")
OUTCOME_TOLERANCE = 1e-8
RATINGS_CACHE_VERSION = 1
QB_HALF_LIFE_SEASONS = 1.5
QB_SEASON_DAYS = 365.25
QB_MIN_WEIGHTED_DROPBACKS = 150.0
QB_RIDGE_ALPHA = 100.0
# A quarterback who has only just passed QB_MIN_WEIGHTED_DROPBACKS gets his own ridge
# number, which the ridge pulls toward the league average. On the field those
# quarterbacks play closer to replacement level (2019-2026: 128 starts at 150-200
# weighted dropbacks were rated -0.03 and played at -0.09; replacement is -0.125).
# So his own number counts QB_ENTRY_CREDIT at the threshold, rising to full credit
# at QB_FULL_CREDIT_DROPBACKS, with replacement level making up the rest. Applied
# when a game's QB feature is read (qb_features.credible), not in the cached fit.
QB_ENTRY_CREDIT = 0.5
QB_FULL_CREDIT_DROPBACKS = 450.0
QB_CREDIBILITY = __import__("os").getenv("QB_CREDIBILITY", "on").lower() != "off"
# The game model also reads the market's rating of each team through last week (src/market_prior.py).
# MARKET_PRIOR=off restores the model without it (and its old calibration signature).
MARKET_PRIOR = __import__("os").getenv("MARKET_PRIOR", "on").lower() != "off"
QB_CACHE_VERSION = 2
QB_REPLACEMENT_ID = "__REPLACEMENT_QB__"
QB_UNKNOWN_ID = "__UNIDENTIFIED_QB__"
QB_OVERRIDES_PATH = PROJECT_ROOT / "data" / "overrides" / "qb_overrides.csv"
QB_REVIEW_HOLDS_PATH = PROJECT_ROOT / "data" / "overrides" / "qb_review_holds.csv"
PREDICTIONS_LOG_PATH = PROJECT_ROOT / "data" / "logs" / "predictions.csv"
OFFICIAL_PICKS_PATH = PROJECT_ROOT / "data" / "logs" / "official_picks.csv"
OFFICIAL_START_SEASON = 2026
OFFICIAL_START_WEEK = 8
OFFICIAL_MAX_REGULAR_WEEK = 18
HOLDOUT_START_SEASON = 2023
CONFIDENCE_LEVEL = 0.95
QB_CHANGE_THRESHOLD = 0.05
MODEL_VERSION = "phase8-roster-availability"
AVAILABILITY_ENABLED = True
AVAILABILITY_RIDGE_ALPHA = 100.0
AVAILABILITY_TIER_WEIGHTS = {"elite": 1.0, "starter": .65, "backup": .25}
QB_TWO_PART_RUSHING = True
QB_START_PRIOR_STRENGTH = 20.
ODDS_DIR = PROJECT_ROOT / "data" / "odds"
ODDS_SNAPSHOTS_PATH = ODDS_DIR / "snapshots.parquet"
ODDS_PULLS_PATH = ODDS_DIR / "pulls.jsonl"
ODDS_MAX_AGE_HOURS = 6.0
ODDS_MIN_REQUESTS_REMAINING = 10
ODDS_LIVE_CALL_CREDITS = 2  # US spreads + totals: one credit per market
ODDS_MATCH_TOLERANCE_HOURS = 3.0
ODDS_TIMEOUT_SECONDS = 30
HISTORICAL_SNAPSHOTS_PATH = ODDS_DIR / "historical_snapshots.parquet"
HISTORICAL_PULLS_PATH = ODDS_DIR / "historical_pulls.jsonl"
HISTORICAL_COVERAGE_START = "2020-06-06T00:00:00+00:00"
HISTORICAL_CALL_CREDITS = 20
HISTORICAL_MIN_REQUESTS_REMAINING = 10
HISTORICAL_MAX_SNAPSHOT_LAG_MINUTES = 15
PRIOR_GAME_COMPLETION_BUFFER_HOURS = 6
SIMULATED_CLV_THRESHOLDS = (1.0, 2.0, 3.0)
SIMULATION_START_SEASON = 2017
SIMULATION_DRAWS = 10_000
SIMULATION_SEED = 482019
SIMULATION_RIDGE_ALPHA = 100.0
SIMULATION_MIN_TRAINING_TEAM_GAMES = 100
SIMULATION_MIN_RESIDUAL_GAMES = 100
PLAYER_HALF_LIFE_WEEKS = 4.0
PLAYER_PRIOR_GAMES = 4.0
PLAYER_EFFICIENCY_PRIOR_ATTEMPTS = 30.0
PLAYER_DIRICHLET_CONCENTRATION = 40.0
PLAYER_COMMITTEE_SHARE_GAP = .10
PLAYER_COMMITTEE_MIN_COMBINED_SHARE = .30
PLAYER_MIN_PROJECTED_USAGE = 1.0
PLAYER_QB_FULL_GAME_PROBABILITY = None  # None: estimate from 2017–2023, frozen for 2024+.
PLAYER_CONCENTRATION_GRID = (2., 5., 10., 20., 40., 80.)
PLAYER_TUNING_DRAWS = 2000
PLAYER_MEANINGFUL_SNAP_SHARE = 0.30
PLAYER_QUESTIONABLE_PLAYS = True
PLAYER_THRESHOLDS = {
    "pass_yards": (150, 200, 250, 300), "rush_yards": (25, 50, 75, 100),
    "receiving_yards": (25, 50, 75, 100), "receptions": (2, 4, 6, 8),
}
PLAYER_OVERRIDES_PATH = PROJECT_ROOT / "data" / "overrides" / "player_overrides.csv"
GARBAGE_TIME_QUARTER = 4
GARBAGE_TIME_WP_MIN = 0.05
GARBAGE_TIME_WP_MAX = 0.95
NEUTRAL_DOWNS = (1, 2)
NEUTRAL_WP_MIN = 0.2
NEUTRAL_WP_MAX = 0.8
TWO_MINUTE_SECONDS = 120
MAX_NFL_WEEK = 22

TEAMS = (
    "ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE",
    "DAL", "DEN", "DET", "GB", "HOU", "IND", "JAX", "KC",
    "LA", "LAC", "LV", "MIA", "MIN", "NE", "NO", "NYG",
    "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WAS",
)
TEAM_ALIASES = {
    "JAC": "JAX", "LAR": "LA", "STL": "LA", "SD": "LAC",
    "OAK": "LV", "WSH": "WAS",
}

# Read only these columns into pandas; raw caches retain the complete datasets.
PBP_COLUMNS = (
    "season", "week", "game_id", "posteam", "defteam", "home_team",
    "away_team", "play_type", "qb_kneel", "qb_spike", "home_wp",
    "qtr", "epa", "down", "half_seconds_remaining", "location",
)
SCHEDULE_DICTIONARY_URL = (
    "https://cran.r-project.org/web/packages/nflreadr/vignettes/"
    "dictionary_schedules.html"
)
