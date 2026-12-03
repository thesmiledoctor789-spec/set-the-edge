"""Individual, past-only QB rushing with a league backup/replacement prior."""
import numpy as np
import pandas as pd

REVISION = "individual-backup-qb-rushing-v2"
TRAINING_CUTOFF = 2023


def enrich_history(history):
    """Build/export narrow exact designed-run evidence, one season at a time."""
    from src.data_loader import cache_path
    from src import config
    if "designed_run_yards" in history:
        return history
    result = history.copy()
    result["designed_run_yards"] = np.nan
    columns = ["week", "posteam", "rusher_player_id", "qb_scramble", "qb_kneel",
               "rushing_yards", "rush_attempt", "two_point_attempt"]
    for season in sorted(result.season.unique()):
        p = pd.read_parquet(cache_path("pbp", int(season)), columns=columns)
        p = p.loc[p.posteam.notna() & p.rush_attempt.eq(1) &
                  p.two_point_attempt.ne(1) & p.qb_scramble.ne(1) & p.qb_kneel.ne(1)]
        p = p.rename(columns={"posteam":"team", "rusher_player_id":"player_id"})
        p["team"] = p.team.replace(config.TEAM_ALIASES)
        yards = p.groupby(["week", "team", "player_id"]).rushing_yards.sum()
        selected = result.season.eq(season)
        keys = pd.MultiIndex.from_frame(result.loc[selected, ["week", "team", "player_id"]])
        values = yards.reindex(keys).to_numpy()
        no_designs = result.loc[selected, "designed_runs"].eq(0).to_numpy()
        result.loc[selected, "designed_run_yards"] = np.where(no_designs, 0., values)
        del p, yards
    unknown = result.position.eq("QB") & result.designed_runs.gt(0) & result.designed_run_yards.isna()
    if unknown.any():
        raise ValueError(f"Exact designed-run evidence missing for {unknown.sum()} QB game rows")
    return result


def profiles(data, season, week):
    history = data.history
    if "designed_run_yards" not in history:
        # Legacy workspace bundles can be upgraded from narrow local evidence.
        # New exports include this column; deployments never need full PBP.
        try:
            data.history = history = enrich_history(history)
        except FileNotFoundError as exc:
            raise ValueError("Load the latest model bundle with exact QB rushing evidence") from exc
    past = history.loc[(history.season.lt(season) |
                       (history.season.eq(season) & history.week.lt(week))) &
                      history.position.eq("QB")].copy()
    # Bench listings are not evidence of a quarterback's on-field tendencies.
    past = past.loc[(past.dropbacks + past.carries).gt(0)]
    prior = past.loc[past.season.lt(season) & past.season.le(TRAINING_CUTOFF) &
                     past.depth_rank.between(2, 4) & past.dropbacks.ge(15) &
                     past.snap_share.ge(.5)]
    if prior.empty:
        raise ValueError("As-of backup/replacement QB rushing cohort unavailable")

    def totals(frame, weights):
        snaps = frame.snap_share.clip(.001, 1.)
        return dict(
            designed=float((frame.designed_runs * weights).sum()),
            run_opportunities=float((frame.team_non_scramble_carries * snaps * weights).sum()),
            scrambles=float((frame.scrambles * weights).sum()),
            dropbacks=float((frame.dropbacks * weights).sum()),
            non_scramble_yards=float((frame.non_scramble_yards * weights).sum()),
            non_scramble_runs=float(((frame.designed_runs + frame.kneels) * weights).sum()),
            designed_yards=float((frame.designed_run_yards * weights).sum()),
            scramble_yards=float((frame.scramble_yards * weights).sum()))

    base = totals(prior, np.ones(len(prior)))
    if min(base["run_opportunities"], base["dropbacks"], base["scrambles"], base["non_scramble_runs"]) <= 0:
        raise ValueError("Backup QB prior lacks observed rushing opportunities")
    prior_rates = dict(
        designed_run_share=base["designed"] / base["run_opportunities"],
        scramble_rate=base["scrambles"] / base["dropbacks"],
        designed_yards_per_carry=base["designed_yards"] / base["designed"],
        scramble_yards_per_carry=base["scramble_yards"] / base["scrambles"])
    result = {}
    for pid, frame in past.groupby("player_id"):
        age = (season - frame.season) * 20 + week - frame.week
        from src import config
        own = totals(frame, np.exp2(-age / config.PLAYER_HALF_LIFE_WEEKS))
        row = {}
        for name, num, den, strength in (
            ("designed_run_share", "designed", "run_opportunities", 75.),
            ("scramble_rate", "scrambles", "dropbacks", 100.),
            ("designed_yards_per_carry", "designed_yards", "designed", 10.),
            ("scramble_yards_per_carry", "scramble_yards", "scrambles", 10.)):
            row[name] = (own[num] + strength * prior_rates[name]) / (own[den] + strength)
        row["source"] = "individual pre-week evidence; depth-2/3/4 replacement passing stints through 2023 (15+ dropbacks, 50%+ snaps)"
        row["efficiency_basis"] = "exact designed-run yards excluding kneels and scrambles"
        result[str(pid)] = row
    return result, prior_rates


def for_qb(data, season, week, player_id):
    cache = getattr(data, "_qb_rushing_profile_cache", None)
    if cache is None:
        data._qb_rushing_profile_cache = cache = {}
    key = (season, week, REVISION)
    if key not in cache:
        cache[key] = profiles(data, season, week)
    individuals, prior = cache[key]
    return dict(individuals.get(str(player_id), {
        **prior, "source": "no individual evidence; league backup/replacement QB prior",
        "efficiency_basis": "exact designed-run yards excluding kneels and scrambles"}))


def apply(players, data, season, week):
    result = players.copy()
    for index in result.index[result.position.eq("QB")]:
        row = for_qb(data, season, week, result.loc[index, "player_id"])
        for key in ("designed_run_share", "scramble_rate",
                    "designed_yards_per_carry", "scramble_yards_per_carry"):
            result.loc[index, key] = row[key]
        result.loc[index, "qb_rushing_source"] = row["source"]
    return result


def attach_engine(team, data, season, week):
    """Replace only the active QB's rates/efficiency; retain non-QB ratios."""
    row = for_qb(data, season, week, team["qb_id"])
    team["qb_rushing_profile"] = row
    team["strength"]["scramble_rate"] = row["scramble_rate"]
    profile = team["personnel"]["rusher"]
    mask = np.array([str(pid) == str(team["qb_id"]) for pid in profile["ids"]])
    if not mask.any():
        profile["ids"].append(team["qb_id"])
        profile["shares"].append(0.)
        profile["means"].append(row["designed_yards_per_carry"])
        for key, value in (("directions", "unknown"), ("sample_sizes", 0)):
            if key in profile:
                profile[key].append(value)
        mask = np.array([str(pid) == str(team["qb_id"]) for pid in profile["ids"]])
    shares = np.asarray(profile["shares"], float)
    design = float(np.clip(row["designed_run_share"], 0, .9))
    if shares[~mask].sum() <= 0:
        raise ValueError("No active non-QB rushing opportunities available")
    shares[~mask] *= (1-design) / shares[~mask].sum()
    shares[mask] = design / mask.sum()
    profile["shares"] = shares.tolist()
    means = np.asarray(profile["means"], float)
    means[mask] = row["designed_yards_per_carry"]
    profile["means"] = means.tolist()
