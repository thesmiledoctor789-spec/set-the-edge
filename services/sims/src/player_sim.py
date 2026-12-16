"""Vectorized, exactly conserved player allocations conditional on paired team draws."""

import numpy as np
import pandas as pd

from src import config

PLAYER_STATS = (
    "pass_attempts", "completions", "pass_yards", "pass_tds", "ints",
    "rush_attempts", "rush_yards", "rush_tds", "targets", "receptions",
    "receiving_yards", "receiving_tds",
)


def multinomial_rows(totals, probabilities, rng, *, concentration=None):
    totals = np.asarray(totals, dtype=np.int32)
    n = len(totals)
    p = np.broadcast_to(probabilities, (n, np.shape(probabilities)[-1])).copy().astype(float)
    p = np.maximum(p, 0)
    if (p.sum(axis=1) <= 0).any():
        raise ValueError("Allocation has no eligible positive shares.")
    p /= p.sum(axis=1, keepdims=True)
    role_specific = concentration is not None and np.ndim(concentration) > 0
    order = np.arange(p.shape[1])
    if role_specific:
        # Generalized Dirichlet stick breaking preserves E[share] when each
        # role has its own concentration. Naive alpha_i=c_role*share_i does not.
        order = rng.permutation(p.shape[1])
        p = p[:, order]
        concentration = np.asarray(concentration, dtype=float)[order]
        if (concentration <= 0).any():
            raise ValueError("Role concentrations must be positive.")
    elif concentration is not None:
        draws = rng.gamma(np.maximum(p * concentration, 1e-9))
        draws[p == 0] = 0
        p = draws / draws.sum(axis=1, keepdims=True)
    result = np.zeros(p.shape, dtype=np.int32)
    remaining, mass = totals.copy(), np.ones(n)
    for column in range(p.shape[1] - 1):
        chance = np.divide(p[:, column], mass, out=np.zeros(n), where=mass > 1e-12).clip(0, 1)
        if role_specific:
            interior = (chance > 0) & (chance < 1)
            chance[interior] = rng.beta(
                np.maximum(concentration[column] * p[interior, column], 1e-9),
                np.maximum(concentration[column] * (mass[interior] - p[interior, column]), 1e-9))
        result[:, column] = rng.binomial(remaining, chance)
        remaining -= result[:, column]
        mass -= p[:, column]
    result[:, -1] = remaining
    zero_last = (p[:, -1] == 0) & (remaining > 0)
    if zero_last.any():
        result[zero_last, -1] = 0
        rows = np.flatnonzero(zero_last)
        result[rows, p[zero_last].argmax(axis=1)] += remaining[zero_last]
    return result[:, np.argsort(order)]


def integer_yards(totals, weights):
    totals = np.rint(totals).astype(np.int32)
    sums = weights.sum(axis=1)
    if ((sums <= 0) & (totals != 0)).any():
        raise ValueError("Nonzero team yards have no eligible recipient/carrier.")
    exact = np.divide(weights, sums[:, None], out=np.zeros_like(weights), where=sums[:, None] > 0) * abs(totals[:, None])
    allocated = np.floor(exact).astype(np.int32)
    remaining = abs(totals) - allocated.sum(axis=1)
    order = np.argsort(-(exact - allocated), axis=1, kind="stable")
    for rank in range(weights.shape[1]):
        active = remaining > rank
        allocated[np.flatnonzero(active), order[active, rank]] += 1
    return allocated * np.sign(totals[:, None])


def bounded_tds(totals, weights, capacity, rng):
    weights = np.asarray(weights, dtype=float)
    result = np.zeros_like(capacity, dtype=np.int32)
    if (np.asarray(totals) > capacity.sum(axis=1)).any():
        raise ValueError("Team TDs exceed receiving/carry capacity.")
    for touchdown in range(int(np.max(totals, initial=0))):
        active = np.asarray(totals) > touchdown
        available = capacity > result
        p = available * weights[None, :]
        empty = p.sum(axis=1) == 0
        p[empty] = available[empty]
        p = np.divide(p, p.sum(axis=1, keepdims=True), out=np.zeros_like(p), where=p.sum(axis=1, keepdims=True) > 0)
        chosen = (rng.random(len(p))[:, None] > np.cumsum(p, axis=1)).sum(axis=1).clip(max=p.shape[1] - 1)
        result[np.flatnonzero(active), chosen[active]] += 1
    return result


def allocate(team, players, *, seed=482019, concentrations=None, qb_exit=None, two_part_rushing=False):
    """Return N×players arrays; team passing yards are GROSS, excluding sack losses."""
    players = players.reset_index(drop=True)
    rng = np.random.default_rng(seed)
    n, p = len(team), len(players)
    result = {stat: np.zeros((n, p), dtype=np.int32) for stat in PLAYER_STATS}
    starter = players.get("is_starting_qb", pd.Series(True, index=players.index))
    qbs = np.flatnonzero(players.position.eq("QB") & ~players.is_out & starter)
    if len(qbs) != 1:
        raise ValueError("Exactly one available assumed starting QB is required.")
    qb = int(qbs[0])
    attempts = team.pass_attempts.to_numpy(dtype=np.int32)
    carries = team.rush_attempts.to_numpy(dtype=np.int32)
    gross = team.passing_yards.to_numpy(dtype=float)
    rush_yards = team.rushing_yards.to_numpy(dtype=float)
    if ((attempts == 0) & (gross != 0)).any() or ((carries == 0) & (rush_yards != 0)).any():
        raise ValueError("Impossible team draw: yards without attempts.")
    concentration = config.PLAYER_DIRICHLET_CONCENTRATION if concentrations is None else (
        players.role.map(concentrations).fillna(config.PLAYER_DIRICHLET_CONCENTRATION).to_numpy(float))
    trade_scale = players.get("trade_concentration_scale", pd.Series(1., index=players.index)).fillna(1).to_numpy(float)
    if (trade_scale < 1).any():
        # Role-specific stick breaking preserves expected shares while widening
        # usage uncertainty. Legacy bundles take the exact unchanged RNG path.
        concentration = np.broadcast_to(concentration, (p,)).copy() * trade_scale
    from src import situational_usage as usage_rules
    # v1.5: shares are spread a little more evenly, and a catch is a little less likely because every
    # attempt is handed to someone here while about one in twenty is really thrown at nobody.
    # Older policies get the same numbers as before.
    targets = multinomial_rows(attempts, usage_rules.flatten(players.target_share.to_numpy()), rng, concentration=concentration)
    catch = players.catch_rate.to_numpy(dtype=float) * (usage_rules.TARGETED if usage_rules.volume_rules() else 1.)
    from src.weather_effects import CATCH_RATE
    if CATCH_RATE.get() != 1.:   # rain, snow or wind: every catch is a little less likely
        catch = np.clip(catch * CATCH_RATE.get(), 0., 1.)
    receptions = rng.binomial(targets, catch[None, :])
    minimum = np.maximum(team.passing_tds.to_numpy(dtype=int), (gross != 0).astype(int))
    maximum = attempts - team.interceptions.to_numpy(dtype=int)
    if (minimum > maximum).any():
        raise ValueError("Impossible team draw: receiving TD/yardage capacity conflicts with interceptions.")
    excess = np.maximum(receptions.sum(axis=1) - maximum, 0)
    for column in np.argsort(players.catch_rate.to_numpy(dtype=float)):
        removed = np.minimum(receptions[:, column], excess)
        receptions[:, column] -= removed
        excess -= removed
    # Ensure every passing TD has a catch, and nonzero gross yards have a catch.
    for _ in range(int(minimum.max(initial=0))):
        need = receptions.sum(axis=1) < minimum
        eligible = targets > receptions
        score = eligible * players.catch_rate.to_numpy(dtype=float)[None, :]
        chosen = score.argmax(axis=1)
        rows = np.flatnonzero(need)
        receptions[rows, chosen[rows]] += 1
    carry_shares = players.carry_share.to_numpy(dtype=float)
    if usage_rules.volume_rules():
        # The quarterback's own share is set below from his scrambles and designed runs; flatten the rest.
        others = ~players.position.eq("QB").to_numpy()
        carry_shares = carry_shares.copy()
        carry_shares[others] = usage_rules.flatten(carry_shares[others])
    carry_p = np.broadcast_to(carry_shares, (n, p)).copy()
    # QB run volume responds to each draw's dropbacks plus designed-run tendency.
    dropbacks = attempts + team.sacks.to_numpy(dtype=int)
    qb_runs = players.iloc[qb].scramble_rate * dropbacks + players.iloc[qb].designed_run_share * carries
    expected_activity = float(qb_runs.mean())
    dynamic = qb_runs / expected_activity if expected_activity > 1e-12 else np.ones(n)
    # Preserve availability/override redistribution; rates only vary this
    # quarterback's share with the simulated game script.
    qb_fraction = (float(players.iloc[qb].carry_share) * dynamic).clip(0, .9)
    non_qb = carry_p.copy()
    non_qb[:, qb] = 0
    if (non_qb.sum(axis=1) == 0).any():
        non_qb[:, :] = (~players.is_out & players.position.ne("QB")).to_numpy()
    carry_p = non_qb / non_qb.sum(axis=1, keepdims=True) * (1 - qb_fraction[:, None])
    carry_p[:, qb] = qb_fraction
    allocated_carries = (multinomial_rows(carries, carry_p, rng, concentration=concentration)
                         if not two_part_rushing else np.zeros((n, p), dtype=np.int32))
    if two_part_rushing:
        # D0 contains official attempts + sacks; scrambles are rush attempts,
        # but also dropbacks. Negative binomial gives E[S]=D0*r/(1-r).
        rate = float(players.iloc[qb].scramble_rate)
        if not 0 <= rate < 1:
            raise ValueError("Scramble rate must be in [0,1).")
        scrambles = rng.negative_binomial(np.maximum(dropbacks, 1), 1-rate)
        scrambles = np.minimum(np.where(dropbacks > 0, scrambles, 0), carries).astype(np.int32)
        non_scramble = carries-scrambles
        design_rate = float(players.iloc[qb].designed_run_share) + float(players.iloc[qb].get("kneel_share", 0.))
        designs = rng.binomial(non_scramble, np.clip(design_rate, 0, 1))
        weights = carry_shares.copy()
        weights[players.position.eq("QB")] = 0
        if weights.sum() <= 0:
            raise ValueError("Two-part QB rushing needs an available non-QB carrier.")
        allocated_carries = multinomial_rows(non_scramble-designs, weights, rng, concentration=concentration)
        allocated_carries[:, qb] = scrambles+designs
        result["scrambles"], result["designed_runs"] = np.zeros((n, p), dtype=np.int32), np.zeros((n, p), dtype=np.int32)
        result["scrambles"][:, qb], result["designed_runs"][:, qb] = scrambles, designs
    received_weights = rng.gamma(np.maximum(receptions * 2., .01)) * players.yards_per_reception.to_numpy(dtype=float)[None, :] / 2.
    received_weights[receptions == 0] = 0
    rush_weights = rng.gamma(np.maximum(allocated_carries * 2., .01)) * players.yards_per_carry.to_numpy(dtype=float)[None, :] / 2.
    rush_weights[allocated_carries == 0] = 0
    if two_part_rushing:
        scramble_ypc = float(players.iloc[qb].get("scramble_yards_per_carry", players.iloc[qb].yards_per_carry))
        design_ypc = float(players.iloc[qb].get("designed_yards_per_carry", players.iloc[qb].yards_per_carry))
        rush_weights[:, qb] = (rng.gamma(np.maximum(scrambles*2., .01))*scramble_ypc/2.
                              + rng.gamma(np.maximum(designs*2., .01))*design_ypc/2.)
        rush_weights[allocated_carries == 0] = 0
    result["targets"], result["receptions"] = targets, receptions
    result["receiving_yards"] = integer_yards(gross, received_weights)
    result["rush_attempts"], result["rush_yards"] = allocated_carries, integer_yards(rush_yards, rush_weights)
    from src.situational_usage import td_weights
    receiving_td_weights, rush_td_weights = td_weights(players)
    result["receiving_tds"] = bounded_tds(team.passing_tds.to_numpy(), receiving_td_weights, receptions, rng)
    result["rush_tds"] = bounded_tds(team.rushing_tds.to_numpy(), rush_td_weights, allocated_carries, rng)
    result["pass_attempts"][:, qb], result["completions"][:, qb] = attempts, receptions.sum(axis=1)
    result["pass_yards"][:, qb] = np.rint(gross).astype(int)
    result["pass_tds"][:, qb] = team.passing_tds.to_numpy(dtype=int)
    result["ints"][:, qb] = team.interceptions.to_numpy(dtype=int)
    if qb_exit is not None:
        from src.qb_exit import apply_exit
        apply_exit(result, players, qb, qb_exit, rng)
    conservation = {
        "targets": attempts, "pass_attempts": attempts, "receptions": receptions.sum(axis=1),
        "completions": receptions.sum(axis=1), "pass_yards": np.rint(gross),
        "receiving_yards": np.rint(gross), "pass_tds": team.passing_tds.to_numpy(),
        "receiving_tds": team.passing_tds.to_numpy(), "ints": team.interceptions.to_numpy(),
        "rush_attempts": carries, "rush_yards": np.rint(rush_yards), "rush_tds": team.rushing_tds.to_numpy(),
    }
    for stat, total in conservation.items():
        if not np.array_equal(result[stat].sum(axis=1), total):
            raise AssertionError(f"Player conservation failure: {stat}")
    if any((values[:, players.is_out.to_numpy()] != 0).any() for values in result.values()):
        raise AssertionError("An unavailable player received simulated stats.")
    return result


def summarize_players(players, draws):
    output = players[["season", "week", "team", "player_id", "player_name", "position", "role",
                      "is_out", "availability_source", "injury_report_week", "snap_share"]].copy()
    output["is_starting_qb"] = players.get("is_starting_qb", False)
    for col in ("target_share", "air_yards_share", "carry_share", "red_zone_target_share",
                "red_zone_carry_share", "goal_line_carry_share", "scramble_rate", "designed_run_share",
                "sample_games", "depth_rank", "catch_rate", "yards_per_target", "yards_per_reception",
                "yards_per_carry", "receiving_td_rate", "rushing_td_rate", "share_multiplier",
                "defense_catch_delta", "defense_ypt_delta", "defense_ypc_delta"):
        if col in players:
            output[col] = players[col]
    for col in ("scramble_yards_per_carry", "designed_yards_per_carry", "cb_ypt_adjustment", "cb_target_share_adjustment"):
        if col in players:
            output[col] = players[col]
    for col in ("prior_key", "usage_rank", "committee", "career_games", "usage_reliability", "qb_rushing_source",
                "projected_snap_share", "projected_usage", "meaningful_pre_game"):
        if col in players:
            output[col] = players[col]
    output = output.copy()  # Consolidate metadata blocks before adding quantile columns.
    from src.situational_usage import COUNTS as SITUATION_COUNTS
    for col in ("snap_share_proxy", "route_participation_source", "targets_per_snap",
                "situational_usage_status", "is_starting_qb", "zone_rush_tds", "zone_rec_tds",
                *(c+"_share" for c in SITUATION_COUNTS)):
        if col in players:
            output[col] = players[col]
    for stat, values in draws.items():
        output[stat + "_mean"] = values.mean(axis=0)
        quantiles = np.quantile(values, [.1, .5, .9], axis=0)
        output[stat + "_p10"], output[stat + "_median"], output[stat + "_p90"] = quantiles
        for threshold in config.PLAYER_THRESHOLDS.get(stat, ()):
            output[f"{stat}_prob_over_{threshold}"] = (values > threshold).mean(axis=0)
    return output
