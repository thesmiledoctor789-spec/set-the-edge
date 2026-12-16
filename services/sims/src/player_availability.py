"""Published availability, explicit user overrides and position-first redistribution."""

import numpy as np
import pandas as pd

from src import config
from src.player_usage import name_key

ALLOC_SHARES = ("target_share", "carry_share", "red_zone_target_share",
                "red_zone_carry_share", "goal_line_carry_share")


def load_player_overrides(path=None):
    from src.simlab_store import enabled, overrides
    if path is None and enabled():
        result = overrides("player")
    else:
        path = path or config.PLAYER_OVERRIDES_PATH
        result = pd.read_csv(path, keep_default_na=False)
    required = ["season", "week", "team", "player_name", "status"]
    if not set(required).issubset(result.columns) or set(result.columns) - set(required + ["share_multiplier", "tier"]):
        raise ValueError("Player overrides require season,week,team,player_name,status[,share_multiplier,tier].")
    if result.empty:
        return result
    for col in ("season", "week"):
        result[col] = pd.to_numeric(result[col], errors="raise").astype(int)
    result["team"] = result.team.str.upper().replace(config.TEAM_ALIASES)
    result["status"] = result.status.str.lower().str.strip()
    if not result.status.isin(["in", "out"]).all() or not result.team.isin(config.TEAMS).all():
        raise ValueError("Invalid player override status/team.")
    multiplier = result.get("share_multiplier", pd.Series(1., index=result.index)).replace("", "1")
    result["share_multiplier"] = pd.to_numeric(multiplier, errors="raise")
    if not (np.isfinite(result.share_multiplier) & result.share_multiplier.ge(0)).all():
        raise ValueError("share_multiplier must be finite and nonnegative.")
    result["name_key"] = result.player_name.map(name_key)
    result["tier"] = result.get("tier", pd.Series("", index=result.index)).str.strip().str.lower()
    if not result.tier.isin(["", "elite", "starter", "backup"]).all():
        raise ValueError("Override tier must be elite, starter, backup, or blank.")
    if result.duplicated(["season", "week", "team", "name_key"]).any():
        raise ValueError("Duplicate player override.")
    return result


def availability(players, data, season, week, *, historical=False, overrides=None):
    result = players.copy()
    team = str(result.team.iloc[0])
    injuries = data.injuries.loc[data.injuries.season.eq(season)
                                 & (data.injuries.week.lt(week) if historical else data.injuries.week.le(week))].copy()
    report_week = int(injuries.week.max()) if not injuries.empty else 0
    injuries = injuries.loc[injuries.week.eq(report_week) & injuries.team.replace(config.TEAM_ALIASES).eq(team)]
    injuries = injuries.sort_values("week").drop_duplicates("gsis_id", keep="last")
    statuses = injuries.set_index("gsis_id").report_status
    result["injury_status"] = result.player_id.map(statuses).astype("string").fillna("")
    out_statuses = ["out", "doubtful", "ir", "injured reserve"]
    if not config.PLAYER_QUESTIONABLE_PLAYS:
        out_statuses.append("questionable")
    result["is_out"] = result.injury_status.str.lower().isin(out_statuses)
    prior_roster = data.rosters.loc[data.rosters.season.eq(season) & data.rosters.team.eq(team)
                                    & data.rosters.week.lt(week)].sort_values("week").drop_duplicates("player_id", keep="last")
    reserve = set(prior_roster.loc[prior_roster.status.isin(["IR", "RES"]), "player_id"])
    result["is_out"] |= result.player_id.isin(reserve)
    result["availability_source"] = f"last_known_report_week_{report_week}; prior-week reserve roster"
    result["share_multiplier"] = 1.
    for col in ALLOC_SHARES:
        result["_unscaled_" + col] = result[col]
    selected = overrides if overrides is not None else pd.DataFrame()
    if not selected.empty:
        selected = selected.loc[selected.season.eq(season) & selected.week.eq(week) & selected.team.eq(team)]
        for override in selected.itertuples(index=False):
            match = result.player_name.map(name_key).eq(override.name_key)
            if match.sum() != 1:
                raise ValueError(f"Player override does not uniquely match {team}: {override.player_name}")
            result.loc[match, "is_out"] = override.status == "out"
            result.loc[match, "availability_source"] = "user_override"
            result.loc[match, "share_multiplier"] = override.share_multiplier
            # A deliberate usage increase may opt out of the no-history gate.
            # Seed only from this player's opportunity posterior and the same
            # near-zero prior, never a generic WR/TE/team carry tendency.
            if override.share_multiplier > 1 and "career_carries" in result:
                for share, count, opportunities in (
                    ("carry_share", "carries", "team_carries"),
                    ("red_zone_carry_share", "rz_carries", "team_rz_carries"),
                    ("goal_line_carry_share", "gl_carries", "team_gl_carries"),
                    ("target_share", "targets", "team_targets"),
                    ("red_zone_target_share", "rz_targets", "team_rz_targets"),
                ):
                    seed = (result.loc[match, count] + .0005) / (result.loc[match, opportunities] + 50)
                    zero = match & result[share].eq(0) & ~result.position.eq("QB")
                    result.loc[zero, share] = seed
                    result.loc[zero, "_unscaled_" + share] = seed
            for col in ALLOC_SHARES:
                result.loc[match, col] *= override.share_multiplier
    # A player who is out this week gives up only what he held counting the
    # games he already missed. The shares of a long absence are already with
    # his teammates; a returning player's full role applies only when he plays.
    for col in ALLOC_SHARES:
        if "_absent_" + col in result:
            held = result["_absent_" + col].fillna(result[col])
            result.loc[result.is_out, col] = held.loc[result.is_out]
            result.loc[result.is_out, "_unscaled_" + col] = held.loc[result.is_out]
    result["injury_report_week"] = report_week
    from src.situational_usage import WORKLOAD_RULES
    if WORKLOAD_RULES.get():
        result = thin_backfield(result)
    return result


def thin_backfield(players):
    """Take an over-full backfield's extra carries from the bottom of the depth chart.

    Each back's share comes from his own recent games, so a room where five backs
    each had a turn adds up to more carries than there are. Scaling everyone down
    alike under-projects the backs who actually play. The extra comes off the
    deepest active backs first; each keeps ROOM_FLOOR of his share, and a back
    whose Share x was raised by hand is never thinned.
    """
    from src.situational_usage import ROOM_FLOOR
    base = "_unscaled_carry_share"
    if base not in players or "depth_rank" not in players:
        return players
    result = players.copy()
    active = ~result.is_out & result.share_multiplier.gt(0)
    backs = active & result.position.isin(["RB", "FB"])
    excess = float(result.loc[active, base].clip(lower=0).sum()) - 1.
    if excess <= 1e-9 or backs.sum() < 2:
        return result
    order = result.loc[backs & result.share_multiplier.le(1)].sort_values(
        ["depth_rank", base, "player_id"], ascending=[False, True, True]).index
    carry_columns = [c for c in result.columns if c in (
        "carry_share", "red_zone_carry_share", "goal_line_carry_share") or c.endswith("_carries_share")]
    carry_columns += ["_unscaled_" + c for c in ("carry_share", "red_zone_carry_share", "goal_line_carry_share")
                      if "_unscaled_" + c in result]
    for index in order:
        share = float(result.loc[index, base])
        if excess <= 1e-9:
            break
        if share <= 0:
            continue
        cut = min(excess, (1 - ROOM_FLOOR) * share)
        result.loc[index, carry_columns] = result.loc[index, carry_columns].astype(float) * ((share - cut) / share)
        excess -= cut
    return result


def redistribute(players):
    from src.situational_usage import WORKLOAD_RULES
    workload_rules = WORKLOAD_RULES.get()
    result, transfers = players.copy().reset_index(drop=True), []
    group = result.position.replace({"FB": "RB"})
    active = (~result.is_out & result.get("share_multiplier", pd.Series(1., index=result.index)).gt(0)).to_numpy()
    for share in ALLOC_SHARES:
        available = active.copy()
        explicit = result.get("share_multiplier", pd.Series(1., index=result.index)).gt(1)
        if "career_carries" in result and "carry" in share:
            from src.player_usage import NEAR_ZERO_CAREER_CARRIES
            available &= ~(result.position.isin(["WR", "TE"]) &
                           result.career_carries.le(NEAR_ZERO_CAREER_CARRIES) & ~explicit).to_numpy()
        if "career_targets" in result and "target" in share:
            from src.player_usage import DEPTH_TARGET_ROLES
            depth = result.get("role", pd.Series("", index=result.index)).isin(DEPTH_TARGET_ROLES)
            available &= ~(depth & result.career_targets.le(0) & ~explicit).to_numpy()
        values = result[share].clip(lower=0).to_numpy(dtype=float, copy=True)
        base_column = "_unscaled_" + share
        if base_column in result:
            base = result[base_column].clip(lower=0).to_numpy(dtype=float)
            # Partial reductions go to other members of the same position first,
            # not through global renormalization to QBs/WRs.
            for source in np.flatnonzero(~result.is_out.to_numpy() &
                    result.share_multiplier.ne(1).to_numpy()):
                delta = base[source] - values[source]
                if delta < 0 and "target" in share and workload_rules:
                    # A raised workload takes carries from his position room. His
                    # extra targets come from the whole team (normalization below),
                    # not from the other backs' catches.
                    continue
                same = available & group.eq(group.iloc[source]).to_numpy()
                same[source] = False
                untouched = same & result.share_multiplier.eq(1).to_numpy()
                recipients = untouched if untouched.any() else same
                if not recipients.any():
                    recipients = available.copy()
                    recipients[source] = False
                weights = base[recipients].copy()
                if delta and recipients.any():
                    if weights.sum() <= 0:
                        weights[:] = 1
                    weights /= weights.sum()
                    values[recipients] += delta * weights
                    for target, amount in zip(np.flatnonzero(recipients), delta * weights):
                        transfers.append(dict(player_out=result.iloc[source].player_name,
                                              recipient=result.iloc[target].player_name,
                                              share=share, amount=float(amount)))
            # Edits are summed, so their order never matters. An increase larger
            # than its recipients hold leaves them at zero; the rest comes from
            # the whole team through the normalization below. It is never an
            # error: the admin workload preview shows the resulting split.
            values = values.clip(min=0)
        if values.sum() == 0:
            values = np.where(available & (group.eq("QB") if "carry" in share else group.ne("QB")), 1., 0.)
        values = values / max(values.sum(), 1e-12)
        original = values.copy()
        for source in np.flatnonzero(~available):
            mass = original[source]
            values[source] = 0
            same = available & group.eq(group.iloc[source]).to_numpy()
            other = available & ~same
            portions = ((same, .8), (other, .2)) if same.any() and other.any() else ((available, 1.),)
            for mask, fraction in portions:
                if not mask.any() or mass == 0:
                    continue
                weight = original[mask].copy()
                if weight.sum() == 0:
                    weight = np.ones(mask.sum())
                moved = mass * fraction * weight / weight.sum()
                values[mask] += moved
                for target, amount in zip(np.flatnonzero(mask), moved):
                    transfers.append(dict(player_out=result.iloc[source].player_name,
                                          recipient=result.iloc[target].player_name, share=share, amount=float(amount)))
        if not available.any():
            raise ValueError("No available players after availability overrides.")
        values[~available] = 0
        if values.sum() == 0:
            values[available] = 1.
        result[share] = values / values.sum()
    return result, pd.DataFrame(transfers)
