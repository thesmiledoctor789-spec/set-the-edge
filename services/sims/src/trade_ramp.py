"""Empirical, shrunk usage priors; fitted policy travels inside each bundle."""
import math
import numpy as np


def fit(observations):
    policy = {}
    data = observations.loc[observations.baseline.eq("steady_games_4_8")
                            & observations.position.isin(["WR", "TE", "RB"])]
    for position in ("WR", "TE", "RB"):
        for role in ("lead", "depth"):
            for game in (1, 2, 3):
                entry = {}
                for metric in ("target_share", "carry_share", "snap_share"):
                    group = data.loc[data.position.eq(position) & data.role.eq(role)
                                     & data.game.eq(game) & data.metric.eq(metric)]
                    pooled = False
                    if group.ratio.notna().sum() < 5:
                        group = data.loc[data.position.eq(position) & data.game.eq(game) & data.metric.eq(metric)]
                        pooled = True
                    values = group.ratio.dropna().to_numpy()
                    if not len(values):
                        entry[metric] = dict(multiplier=1., concentration_scale=1., n=0, pooled=pooled)
                        continue
                    # Explicit regularization, not a claim these constants were fit:
                    # 20 neutral pseudo-observations; decay prior influence to
                    # zero after game 3. Bound extreme small-denominator ratios.
                    logs = np.log(np.clip(values, .05, 4.))
                    weight = len(values)/(len(values)+20) * (4-game)/3
                    multiplier = float(np.clip(np.exp(weight*np.median(logs)), .5, 1.5))
                    spread = min(1., float((np.quantile(logs, .75)-np.quantile(logs, .25))/1.349))
                    entry[metric] = dict(multiplier=multiplier,
                        concentration_scale=1/(1+weight*spread**2), n=len(values), pooled=pooled)
                policy[f"{position}:{role}:{game}"] = entry
    return policy


def apply(players, policy):
    if not policy or "new_team_game" not in players:
        return players
    result = players.copy()
    result["trade_concentration_scale"] = 1.
    result["trade_target_multiplier"] = 1.
    result["trade_carry_multiplier"] = 1.
    for idx, row in result.iterrows():
        n = row.get("new_team_game")
        if n is None or not math.isfinite(float(n)) or not 1 <= n <= 3:
            continue
        role = "lead" if row.target_share >= .20 or (row.position == "RB" and row.carry_share >= .40) else "depth"
        if row.get("trade_role") in ("lead", "depth"):
            role = row.trade_role
        prior = policy.get(f"{row.position}:{role}:{int(n)}")
        if not prior:
            continue  # QB adjustment deliberately not inferred from skill shares.
        target, carry = prior["target_share"]["multiplier"], prior["carry_share"]["multiplier"]
        for name in result.columns:
            col = name.removeprefix("_absent_")
            if col in ("target_share", "air_yards_share", "red_zone_target_share") or col.endswith("_targets_share"):
                result.at[idx, name] *= target
            elif col in ("carry_share", "designed_run_share", "red_zone_carry_share", "goal_line_carry_share") or col.endswith("_carries_share"):
                result.at[idx, name] *= carry
        result.at[idx, "snap_share"] *= prior["snap_share"]["multiplier"]
        result.at[idx, "trade_concentration_scale"] = min(prior[m]["concentration_scale"] for m in prior)
        result.at[idx, "trade_target_multiplier"] = target
        result.at[idx, "trade_carry_multiplier"] = carry
    return result
