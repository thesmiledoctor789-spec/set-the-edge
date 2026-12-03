"""Starter/backup exposure, fitted only to earlier 2017–2023 QB spells."""

from functools import lru_cache
import json

import numpy as np
import pandas as pd

from src import config
from src.data_loader import cache_path

PATH = config.PROCESSED_DIR / "qb_exit_training_games.csv"


def fit_spells():
    """Starter = first QB dropback; sustained exit = different final QB dropback."""
    rows = []
    columns = ["game_id", "play_id", "season_type", "posteam", "passer_player_id",
               "rusher_player_id", "pass_attempt", "qb_scramble", "two_point_attempt"]
    for season in range(2017, 2024):
        stats = pd.read_parquet(cache_path("player_stats", season), columns=["player_id", "position"])
        qbs = set(stats.loc[stats.position.eq("QB"), "player_id"])
        plays = pd.read_parquet(cache_path("pbp", season), columns=columns)
        schedule = pd.read_parquet(cache_path("schedules", season), columns=["game_id", "home_score", "away_score"])
        completed = set(schedule.dropna(subset=["home_score", "away_score"]).game_id)
        scramble = plays.qb_scramble.eq(1) & plays.passer_player_id.isna()
        plays.loc[scramble, "passer_player_id"] = plays.loc[scramble, "rusher_player_id"]
        plays = plays.loc[plays.game_id.isin(completed) & plays.season_type.eq("REG") & plays.two_point_attempt.ne(1)
                          & (plays.pass_attempt.eq(1) | plays.qb_scramble.eq(1))
                          & plays.passer_player_id.isin(qbs)].sort_values(["game_id", "play_id"])
        for (game_id, team), game in plays.groupby(["game_id", "posteam"], sort=False):
            starter = game.passer_player_id.iloc[0]
            full = starter == game.passer_player_id.iloc[-1]
            # An empirical random exit point is measured in QB opportunities,
            # not clock time; gadget spells followed by a return are not exits.
            fraction = float(game.passer_player_id.eq(starter).mean())
            rows.append(dict(season=season, game_id=game_id, team=team, starter_id=starter,
                             full_game=full, starter_fraction=fraction, qb_dropbacks=len(game)))
    result = pd.DataFrame(rows)
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    result.to_csv(PATH, index=False)
    return result


@lru_cache(maxsize=16)
def exit_model(season):
    spells = pd.read_csv(PATH) if PATH.exists() else fit_spells()
    training = spells.loc[spells.season.lt(season) & spells.season.le(2023)]
    probability = float(training.full_game.mean()) if not training.empty else .90
    if config.PLAYER_QB_FULL_GAME_PROBABILITY is not None:
        probability = float(config.PLAYER_QB_FULL_GAME_PROBABILITY)
    if not 0 <= probability <= 1:
        raise ValueError("QB full-game probability must be in [0,1].")
    fractions = training.loc[~training.full_game.astype(bool), "starter_fraction"].to_numpy(float)
    if not len(fractions):
        fractions = np.array([.25, .5, .75])
    model = dict(full_game_probability=probability, exit_fractions=fractions,
                 training_seasons=sorted(training.season.unique().astype(int).tolist()),
                 starter_games=len(training), definition="first and final eligible QB dropback are the same QB")
    if season >= 2024:
        serial = {**model, "exit_fractions": fractions.tolist()}
        (config.PROCESSED_DIR / "qb_exit_model.json").write_text(json.dumps(serial, indent=2))
    return model


def backup_index(players):
    selected = players.position.eq("QB") & ~players.is_out & ~players.is_starting_qb
    backups = players.loc[selected].sort_values(["depth_rank", "attempts", "player_id"], ascending=[True, False, True])
    return int(backups.index[0]) if not backups.empty else None


def apply_exit(result, players, starter, model, rng):
    """Partition completion/event categories jointly, preserving every team ledger."""
    backup = backup_index(players)
    p = model["full_game_probability"]
    if backup is None and (p < 1 or model.get("start_probability", 1.) < 1):
        raise ValueError("No as-of available backup QB for the early-exit component.")
    if backup is None:
        return
    n = len(result["pass_attempts"])
    fraction = np.ones(n)
    exit_rows = rng.random(n) >= p
    fraction[exit_rows] = rng.choice(model["exit_fractions"], int(exit_rows.sum()))
    if model.get("start_probability", 1.) < 1:
        fraction[rng.random(n) >= model["start_probability"]] = 0.
    completions = result["completions"][:, starter].copy()
    interceptions = result["ints"][:, starter].copy()
    attempts = result["pass_attempts"][:, starter].copy()
    catches = rng.binomial(completions, fraction)
    ints = rng.binomial(interceptions, fraction)
    misses = rng.binomial(attempts - completions - interceptions, fraction)
    td_total = result["pass_tds"][:, starter].copy()
    tds = rng.hypergeometric(catches, completions - catches, td_total)
    from src.player_sim import integer_yards
    passing = integer_yards(result["pass_yards"][:, starter], np.column_stack([catches, completions-catches]).astype(float))
    for stat, first, second in (
        ("completions", catches, completions-catches), ("ints", ints, interceptions-ints),
        ("pass_attempts", catches+ints+misses, attempts-catches-ints-misses),
        ("pass_tds", tds, td_total-tds), ("pass_yards", passing[:, 0], passing[:, 1]),
    ):
        result[stat][:, starter], result[stat][:, backup] = first, second
    carries = result["rush_attempts"][:, starter].copy()
    if "scrambles" in result:
        first = np.zeros(n, dtype=np.int32)
        for stat in ("scrambles", "designed_runs"):
            total = result[stat][:, starter].copy()
            part = rng.binomial(total, fraction)
            result[stat][:, starter], result[stat][:, backup] = part, total-part
            first += part
    else:
        first = rng.binomial(carries, fraction)
    td_total = result["rush_tds"][:, starter].copy()
    tds = rng.hypergeometric(first, carries-first, td_total)
    rushing = integer_yards(result["rush_yards"][:, starter], np.column_stack([first, carries-first]).astype(float))
    result["rush_attempts"][:, starter], result["rush_attempts"][:, backup] = first, carries-first
    result["rush_yards"][:, starter], result["rush_yards"][:, backup] = rushing[:, 0], rushing[:, 1]
    result["rush_tds"][:, starter], result["rush_tds"][:, backup] = tds, td_total-tds
