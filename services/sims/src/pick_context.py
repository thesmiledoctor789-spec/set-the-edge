"""Fresh inputs, prior-week completeness, and no-spend QB preview."""

import pandas as pd

from src import config
from src.data_loader import DataUnavailableError, cache_path, load_dataset
from src.features import build_features
from src.game_model import fit_models
from src.picks import projection_assumptions
from src.prediction_log import kickoff_time
from src.project_games import project_games
from src.qb_cache import precompute_qb_ratings
from src.qb_features import load_overrides
from src.qb_ratings import QB_EXTRA_COLUMNS, _names, before_week, identify_dropbacks
from src.ratings_cache import load_schedules, precompute_ratings


def load_week(season, week, *, refresh=True):
    schedules = load_dataset("schedules", season, refresh_current=refresh).to_pandas()
    schedules = schedules.loc[schedules.game_type.eq("REG")].copy()
    games = schedules.loc[schedules.week.eq(week)].sort_values(["gameday", "gametime", "game_id"])
    if games.empty:
        raise DataUnavailableError(f"No regular-season games in {season} week {week}.")
    # Public nflverse download, not an Odds API request.
    load_dataset("pbp", season, refresh_current=refresh)
    return schedules, games


def prior_week_errors(schedules, season, week):
    prior = schedules.loc[schedules.season.eq(season) & schedules.week.lt(week)]
    unfinished = prior.loc[prior.home_score.isna() | prior.away_score.isna(), "game_id"]
    ids = set(pd.read_parquet(cache_path("pbp", season), columns=["game_id"])["game_id"])
    missing = set(prior["game_id"]) - ids
    errors = []
    if not unfinished.empty:
        errors.append("Prior-week games not final: " + ", ".join(unfinished))
    if missing:
        errors.append("Prior-week PBP missing: " + ", ".join(sorted(missing)))
    return errors


def provisional_assumptions(games, schedules, season, week):
    """Identities only; no future-week ratings are published or relabeled."""
    columns = list(dict.fromkeys([
        "season", "week", "game_id", "posteam", "defteam", "home_team", "away_team",
        *QB_EXTRA_COLUMNS,
    ]))
    history = pd.concat([
        identify_dropbacks(pd.read_parquet(cache_path("pbp", year), columns=columns))
        for year in (season - 1, season)
    ], ignore_index=True)
    history = before_week(history, season, week).sort_values(["game_date", "game_id"], kind="stable")
    # Only completed games can supply an assumed starter, even in a preview.
    complete = schedules.loc[schedules.home_score.notna() & schedules.away_score.notna(), "game_id"]
    history = history.loc[history.season.lt(season) | history.game_id.isin(complete)]
    names = _names(history, schedules, season, week)
    overrides = load_overrides()
    rows = []
    for game in games.itertuples(index=False):
        for side in ("away", "home"):
            team = getattr(game, side + "_team")
            data = history.loc[history.posteam.eq(team)]
            if data.empty:
                raise DataUnavailableError(f"No prior-game QB dropbacks for {team}.")
            last = data.iloc[-1].game_id
            latest = data.loc[data.game_id.eq(last)]
            leader = latest.groupby("qb_id").size().sort_values(ascending=False, kind="stable").index[0]
            name, source = names[leader][0], f"most dropbacks in {last}"
            override = overrides.loc[overrides.season.eq(season) & overrides.week.eq(week) & overrides.team.eq(team)]
            if not override.empty:
                name = override.iloc[0].qb_name
                matches = [q for q, (_, aliases) in names.items() if name.casefold() in {a.casefold() for a in aliases}]
                if len(matches) > 1:
                    raise ValueError(f"Ambiguous QB override name: {name}")
                leader = matches[0] if matches else f"unseen_override:{name.casefold()}"
                source = "override" if matches else "override (unseen name: replacement)"
            kickoff = kickoff_time(game)
            rows.append(dict(game_id=game.game_id, season=season, week=week, team=team,
                             qb_id=leader, qb_name=name, source=source,
                             kickoff_utc=kickoff.isoformat() if kickoff else ""))
    return pd.DataFrame(rows)


def prepare_projections(games, season, week):
    schedules = load_schedules(season)
    ratings = precompute_ratings(schedules, end_season=season)
    qbs = precompute_qb_ratings(schedules, end_season=season)
    current = ratings.loc[ratings.season.eq(season) & ratings.as_of_week.eq(week)]
    if current.empty:
        raise DataUnavailableError("Exact as-of-week ratings unavailable; no fallback to earlier-week ratings.")
    training = build_features(schedules, ratings, qbs)
    models = fit_models(training, season, include_qb=True)
    predictions = project_games(games, current, models, qbs, overrides=load_overrides(),
                                include_availability=config.AVAILABILITY_ENABLED)
    assumptions = projection_assumptions(predictions, games)
    return predictions, assumptions
