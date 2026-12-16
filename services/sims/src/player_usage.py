"""Player identities, prior-week usage and role priors; no target-game outcomes."""

import re
import unicodedata
from dataclasses import dataclass, field

import numpy as np
from contextvars import ContextVar
from contextlib import contextmanager

# Thread-local historical inference only; current forecasts retain the new inputs.
_RETAINED_LEGACY_USAGE = ContextVar("retained_legacy_usage", default=False)


@contextmanager
def retained_usage(official):
    """Reproduce pre-individual-usage Finals without relabeling their inputs."""
    policy = official.get("player_usage_policy", "role-priors-v1")
    from src.situational_usage import (POLICY, ABSENCE_POLICY, WORKLOAD_POLICY, SCORING_POLICY, VOLUME_POLICY, POLICIES,
                                       ENABLED, SKIP_INJURY_ABSENCES, WORKLOAD_RULES, TD_WEIGHTS, VOLUME_RULES, TD_ZONES)
    if policy not in ("role-priors-v1", "individual-usage-v2", *POLICIES):
        raise ValueError("Unknown retained official player usage policy: " + str(policy))
    legacy = policy == "role-priors-v1"
    token = _RETAINED_LEGACY_USAGE.set(legacy)
    situation_token = ENABLED.set(policy in POLICIES)
    absence_token = SKIP_INJURY_ABSENCES.set(policy in (ABSENCE_POLICY, WORKLOAD_POLICY, SCORING_POLICY, VOLUME_POLICY, POLICY))
    rules_token = WORKLOAD_RULES.set(policy in (WORKLOAD_POLICY, SCORING_POLICY, VOLUME_POLICY, POLICY))
    td_token = TD_WEIGHTS.set(policy in (SCORING_POLICY, VOLUME_POLICY, POLICY))
    volume_token = VOLUME_RULES.set(policy in (VOLUME_POLICY, POLICY))
    zone_token = TD_ZONES.set(policy == POLICY)
    from src import prop_anchor
    anchor_token = prop_anchor.SAVED.set(official.get("prop_anchor"))
    from src import weather_effects
    weather_token = weather_effects.SAVED.set(official.get("weather_effects"))
    try:
        yield
    finally:
        _RETAINED_LEGACY_USAGE.reset(token)
        ENABLED.reset(situation_token)
        SKIP_INJURY_ABSENCES.reset(absence_token)
        WORKLOAD_RULES.reset(rules_token)
        TD_WEIGHTS.reset(td_token)
        VOLUME_RULES.reset(volume_token)
        TD_ZONES.reset(zone_token)
        prop_anchor.SAVED.reset(anchor_token)
        weather_effects.SAVED.reset(weather_token)
import pandas as pd

from src import config
from src.data_loader import cache_path, load_dataset

SKILL = ("QB", "RB", "FB", "WR", "TE")
COUNTS = ("attempts", "completions", "passing_yards", "passing_tds", "passing_interceptions",
          "carries", "rushing_yards", "rushing_tds", "targets", "receptions", "receiving_yards",
          "receiving_tds", "receiving_air_yards")
EXTRA = ("rz_targets", "rz_carries", "gl_carries", "scrambles", "designed_runs", "dropbacks",
         "kneels", "scramble_yards", "non_scramble_yards")
SHARES = {
    "target_share": ("targets", "team_targets"), "air_yards_share": ("receiving_air_yards", "team_air_yards"),
    "carry_share": ("carries", "team_carries"), "red_zone_target_share": ("rz_targets", "team_rz_targets"),
    "red_zone_carry_share": ("rz_carries", "team_rz_carries"),
    "goal_line_carry_share": ("gl_carries", "team_gl_carries"),
    "scramble_rate": ("scrambles", "dropbacks"),
    "designed_run_share": ("designed_runs", "team_non_scramble_carries"),
    "kneel_share": ("kneels", "team_non_scramble_carries"),
}
ROLE_DEFAULTS = {
    "WR1": (.25, .01, .85), "WR2": (.18, .01, .75), "WR3": (.12, .01, .50),
    "WR4+": (.025, .005, .12),
    "TE1": (.17, .00, .75), "TE2": (.04, .00, .30),
    "RB1": (.10, .60, .65), "RB2": (.06, .25, .30), "RB3+": (.025, .06, .10),
    "RBcommittee": (.08, .40, .48), "QB": (.00, .10, .95),
}

# Evidence floor for unusual ball carriers, not a pooled team/role carry rate.
NEAR_ZERO_CAREER_CARRIES = 2
DEPTH_TARGET_ROLES = ("WR3", "WR4+", "TE2", "RB2", "RB3+")


def individual_usage(players):
    """Use personal, strictly pregame opportunities for WR/TE runs and depth targets."""
    result = players.copy()
    exotic = result.position.isin(["WR", "TE"])
    for share, count, opportunities in (
        ("carry_share", "carries", "team_carries"),
        ("red_zone_carry_share", "rz_carries", "team_rz_carries"),
        ("goal_line_carry_share", "gl_carries", "team_gl_carries"),
        ("designed_run_share", "designed_runs", "team_non_scramble_carries"),
    ):
        # A near-zero position prior contributes <0.001 attempts per game.
        estimate = (result[count] + 50 * .00001) / (result[opportunities] + 50)
        estimate = estimate.where(result.career_carries.gt(NEAR_ZERO_CAREER_CARRIES), 0.)
        result.loc[exotic, share] = estimate.loc[exotic]
    depth = ~result.position.isin(["QB", "RB", "FB", "WR", "TE"]) | result.role.isin(
        DEPTH_TARGET_ROLES)
    for share, count, opportunities in (
        ("target_share", "targets", "team_targets"),
        ("red_zone_target_share", "rz_targets", "team_rz_targets"),
    ):
        estimate = (result[count] + 50 * .00001) / (result[opportunities] + 50)
        estimate = estimate.where(result.career_targets.gt(0), 0.)
        result.loc[depth, share] = estimate.loc[depth]
    return result


def name_key(value):
    text = unicodedata.normalize("NFKD", str(value)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", text))


def regular(frame):
    column = next((c for c in ("season_type", "game_type") if c in frame), None)
    return frame.loc[frame[column].eq("REG")].copy() if column else frame.copy()


def assign_roles(frame, *, target="target_share", carry="carry_share"):
    result = frame.copy()
    result["role"] = "OTHER"
    result["usage_rank"] = 99
    result["committee"] = False
    groups = [c for c in ("season", "week", "team") if c in result]
    for position, score, first, second in (
        ("WR", target, "WR1", "WR2"), ("TE", target, "TE1", "TE2"), ("RB", carry, "RB1", "RB2"),
    ):
        selected = result.position.replace({"FB": "RB"}).eq(position)
        ranked = result.loc[selected].sort_values(
            [score, "depth_rank", "player_id"], ascending=[False, True, True],
        ).groupby(groups, sort=False).cumcount()
        result.loc[ranked.index, "role"] = np.where(
            ranked.eq(0), first, np.where(ranked.eq(1), second,
                np.where(ranked.eq(2), "WR3", "WR4+") if position == "WR" else ("RB3+" if position == "RB" else second)),
        )
        result.loc[ranked.index, "usage_rank"] = ranked + 1
        if position == "RB":
            top = result.loc[ranked.index[ranked.lt(2)]]
            shares = top.groupby(groups)[score].agg(["min", "max", "sum", "count"])
            balanced = shares.loc[shares["count"].eq(2)
                & (shares["max"] - shares["min"]).le(config.PLAYER_COMMITTEE_SHARE_GAP)
                & shares["sum"].ge(config.PLAYER_COMMITTEE_MIN_COMBINED_SHARE)].index
            keys = pd.MultiIndex.from_frame(top[groups])
            committee = top.index[keys.isin(balanced)]
            result.loc[committee, "role"] = "RBcommittee"
            result.loc[committee, "committee"] = True
    result.loc[result.position.eq("QB"), "role"] = "QB"
    result.loc[result.position.eq("QB"), "usage_rank"] = 1
    from src.player_priors import prior_keys
    result["prior_key"] = prior_keys(result)
    return result


def _pbp_usage(season):
    from src.situational_usage import masks, COUNTS as SITUATION_COUNTS
    columns = ["game_id", "week", "posteam", "receiver_player_id", "rusher_player_id", "passer_player_id",
               "pass_attempt", "rush_attempt", "sack", "qb_scramble", "qb_kneel", "yardline_100", "two_point_attempt", "rushing_yards",
               "down", "ydstogo", "half_seconds_remaining", "play_type"]
    pbp = pd.read_parquet(cache_path("pbp", season), columns=columns)
    pbp = pbp.loc[pbp.two_point_attempt.ne(1) & pbp.posteam.notna() & pbp.play_type.ne("no_play")].copy()
    # Scrambles have a rusher ID but no passer ID in nflfastR. They still
    # belong in the QB dropback denominator.
    missing_scramble = pbp.qb_scramble.eq(1) & pbp.passer_player_id.isna()
    pbp.loc[missing_scramble, "passer_player_id"] = pbp.loc[missing_scramble, "rusher_player_id"]
    pbp["team"] = pbp.posteam.replace(config.TEAM_ALIASES)
    outputs = []
    for source, kind in (("receiver_player_id", "target"), ("rusher_player_id", "carry"), ("passer_player_id", "dropback")):
        data = pbp.loc[pbp[source].notna()].copy()
        data["player_id"] = data[source]
        if kind == "target":
            valid = data.pass_attempt.eq(1) & data.sack.ne(1)
            data["rz_targets"] = (valid & data.yardline_100.le(20)).astype(int)
        elif kind == "carry":
            valid = data.rush_attempt.eq(1)
            data["rz_carries"] = (valid & data.yardline_100.le(20)).astype(int)
            data["gl_carries"] = (valid & data.yardline_100.le(5)).astype(int)
            data["scrambles"] = (valid & data.qb_scramble.eq(1)).astype(int)
            data["designed_runs"] = (valid & data.qb_scramble.ne(1) & data.qb_kneel.ne(1)).astype(int)
            data["kneels"] = (valid & data.qb_kneel.eq(1)).astype(int)
            data["scramble_yards"] = data.rushing_yards.fillna(0).where(valid & data.qb_scramble.eq(1), 0)
            data["non_scramble_yards"] = data.rushing_yards.fillna(0).where(valid & data.qb_scramble.ne(1), 0)
        else:
            data["dropbacks"] = (data.pass_attempt.eq(1) | data.qb_scramble.eq(1)).astype(int)
        if kind in ("target", "carry"):
            for situation, mask in masks(data).items():
                data[f"{situation}_{'targets' if kind == 'target' else 'carries'}"] = (
                    valid & mask & data.qb_kneel.ne(1)).astype(int)
        fields = [c for c in (*EXTRA, *SITUATION_COUNTS) if c in data]
        output = data.groupby(["week", "team", "player_id"], as_index=False)[fields].sum()
        outputs.append(output.set_index(["week", "team", "player_id"]))
    return pd.concat(outputs, axis=1).reset_index()


def build_history(end_season=None):
    from src.situational_usage import COUNTS as SITUATION_COUNTS
    end_season = config.CURRENT_SEASON if end_season is None else end_season
    parts, roster_parts, depth_parts, injury_parts = [], [], [], []
    for season in range(2017, end_season + 1):
        stats = regular(load_dataset("player_stats", season).to_pandas())
        roster = regular(load_dataset("weekly_rosters", season).to_pandas())
        roster["team"] = roster.team.replace(config.TEAM_ALIASES)
        roster["player_id"] = roster.gsis_id
        roster["player_name"] = roster.full_name
        roster = roster.loc[roster.player_id.notna() & roster.position.isin(SKILL)].drop_duplicates(
            ["season", "week", "team", "player_id"], keep="last",
        )
        roster_parts.append(roster[["season", "week", "team", "player_id", "player_name", "position", "status"]])
        stats["team"] = stats.team.replace(config.TEAM_ALIASES)
        stats = stats.loc[stats.position.isin(SKILL)]
        identity = roster[["season", "week", "team", "player_id", "player_name", "position"]]
        identity = pd.concat([identity, stats[["season", "week", "team", "player_id", "player_display_name", "position"]]
                              .rename(columns={"player_display_name": "player_name"})]).drop_duplicates(
                                  ["season", "week", "team", "player_id"], keep="first")
        joined = identity.merge(stats[["season", "week", "team", "player_id", "opponent_team", *COUNTS]],
                                on=["season", "week", "team", "player_id"], how="left", validate="one_to_one")
        joined["opponent_team"] = joined.opponent_team.replace(config.TEAM_ALIASES)
        joined["name_key"] = joined.player_name.map(name_key)
        snaps = regular(load_dataset("snap_counts", season).to_pandas())
        snaps["team"] = snaps.team.replace(config.TEAM_ALIASES)
        snaps["name_key"] = snaps.player.map(name_key)
        # Stable identifiers are primary: PFR and nflverse use different
        # football/full-name variants (e.g. Chig/Chigoziem Okonkwo).
        mapping = roster[["season", "week", "team", "player_id", "pfr_id"]].dropna(subset=["pfr_id"])
        mapping = mapping.rename(columns={"pfr_id": "pfr_player_id"})
        id_snaps = snaps.merge(mapping, on=["season", "week", "team", "pfr_player_id"], how="inner")
        id_snaps = id_snaps.groupby(["season", "week", "team", "player_id"], as_index=False)[["offense_pct", "offense_snaps"]].max()
        joined = joined.merge(id_snaps, on=["season", "week", "team", "player_id"], how="left", validate="one_to_one")
        snaps = snaps.groupby(["season", "week", "team", "name_key"], as_index=False).offense_pct.max()
        joined = joined.merge(snaps.rename(columns={"offense_pct": "name_snap_pct"}),
                              on=["season", "week", "team", "name_key"], how="left", validate="many_to_one")
        joined["offense_pct"] = joined.offense_pct.combine_first(joined.name_snap_pct)
        joined["snap_observed"] = joined.offense_pct.notna()
        joined["snap_share"] = joined.offense_pct.fillna(0).clip(0, 1)
        joined = joined.merge(_pbp_usage(season), on=["week", "team", "player_id"], how="left", validate="one_to_one")
        for col in (*COUNTS, *EXTRA, *SITUATION_COUNTS):
            joined[col] = pd.to_numeric(joined[col], errors="coerce").fillna(0)
        for stat, destination in (("targets", "team_targets"), ("receiving_air_yards", "team_air_yards"),
                                  ("carries", "team_carries"), ("rz_targets", "team_rz_targets"),
                                  ("rz_carries", "team_rz_carries"), ("gl_carries", "team_gl_carries")):
            joined[destination] = joined.groupby(["season", "week", "team"])[stat].transform("sum")
        for stat in SITUATION_COUNTS:
            joined["team_"+stat] = joined.groupby(["season", "week", "team"])[stat].transform("sum")
        joined["team_non_scramble_carries"] = joined.team_carries-joined.groupby(["season", "week", "team"]).scrambles.transform("sum")
        joined["depth_rank"] = 99.
        depth = load_dataset("depth_charts", season).to_pandas()
        depth = depth.loc[depth.gsis_id.isin(roster.player_id)]
        depth = depth[[c for c in ("season", "dt", "team", "club_code", "week", "gsis_id", "depth_team", "pos_rank") if c in depth]]
        depth["team_code"] = depth["team"].replace(config.TEAM_ALIASES) if "team" in depth else depth.club_code.replace(config.TEAM_ALIASES)
        depth["_captured"] = pd.to_datetime(depth["dt"], utc=True, errors="coerce") if "dt" in depth else pd.NaT
        from src.player_priors import attach_depth
        parts.append(attach_depth(joined, depth))
        depth_parts.append(depth)
        injury_parts.append(load_dataset("injuries", season).to_pandas())
    history = pd.concat(parts, ignore_index=True).sort_values(["season", "week", "player_id", "team"], ignore_index=True)
    history["tick"] = (history.season - 2017) * 20 + history.week
    # Exponentially weighted sums strictly before each player's current row.
    scale = np.exp2(history.tick / config.PLAYER_HALF_LIFE_WEEKS)
    for col in (*COUNTS, *EXTRA, "snap_share", *set(den for _, den in SHARES.values())):
        weekly = (history[col] * scale).groupby([history.player_id, history.tick]).sum()
        before = weekly.groupby(level=0).cumsum() - weekly
        history["pre_" + col] = before.reindex(pd.MultiIndex.from_frame(history[["player_id", "tick"]])).to_numpy() / scale
    weekly = scale.groupby([history.player_id, history.tick]).sum()
    before = weekly.groupby(level=0).cumsum() - weekly
    history["pre_games"] = before.reindex(pd.MultiIndex.from_frame(history[["player_id", "tick"]])).to_numpy() / scale
    for share, (numerator, denominator) in SHARES.items():
        history[share] = np.divide(history["pre_" + numerator], history["pre_" + denominator],
                                   out=np.zeros(len(history)), where=history["pre_" + denominator].abs().gt(1e-8))
    history = assign_roles(history)
    return PlayerData(history, pd.concat(roster_parts, ignore_index=True),
                      pd.concat(depth_parts, ignore_index=True), pd.concat(injury_parts, ignore_index=True))


@dataclass
class PlayerData:
    history: pd.DataFrame
    rosters: pd.DataFrame
    depth: pd.DataFrame
    injuries: pd.DataFrame
    _prior_cache: dict = field(default_factory=dict, repr=False)
    _depth_cache: dict = field(default_factory=dict, repr=False)

    def role_priors(self, season):
        if season in self._prior_cache:
            return self._prior_cache[season]
        columns = {"snap_share", "prior_key"} | {c for pair in SHARES.values() for c in pair}
        past = self.history.loc[self.history.season.lt(season),
                                [c for c in self.history if c in columns]].copy()
        rows = []
        from src.player_priors import default_prior_keys
        for key, role in default_prior_keys():
            targets, carries, snaps = ROLE_DEFAULTS[role]
            group = past.loc[past.prior_key.eq(key)] if "prior_key" in past else past.iloc[:0]
            row = dict(role=key, target_share=targets, carry_share=carries, snap_share=snaps)
            if not group.empty:
                for name, (numerator, denominator) in SHARES.items():
                    ratios = group[numerator] / group[denominator].replace(0, np.nan)
                    row[name] = float(ratios.mean()) if ratios.notna().any() else row.get(name, 0.)
                row["snap_share"] = float(group.snap_share.mean())
            rows.append(row)
        self._prior_cache[season] = pd.DataFrame(rows).set_index("role")
        return self._prior_cache[season]

    def snapshot(self, season, week, team, cutoff):
        roster = self.rosters.loc[self.rosters.season.eq(season) & self.rosters.team.eq(team)
                                  & self.rosters.week.le(week)]
        if roster.empty:
            raise ValueError(f"No as-of roster for {team} {season} week {week}.")
        roster = roster.loc[roster.week.eq(roster.week.max())].copy()
        candidates = roster[["player_id", "player_name", "position", "team", "status"]].drop_duplicates("player_id")
        if "new_team_game" in roster:
            fields = ["player_id", "new_team_game"] + (["trade_role"] if "trade_role" in roster else [])
            candidates = candidates.merge(roster[fields].drop_duplicates("player_id"),
                                          on="player_id", how="left", validate="one_to_one")
        if (season, team) not in self._depth_cache:
            self._depth_cache[(season, team)] = self.depth.loc[
                self.depth.season.eq(season) & self.depth.team_code.eq(team)].copy()
        depth = self._depth_cache[(season, team)].copy()
        # New-format charts have actual capture times. Never backdate their snapshot.
        if "dt" in depth and depth.dt.notna().any():
            times = depth["_captured"]
            depth = depth.loc[times.lt(pd.Timestamp(cutoff))]
            depth = depth.sort_values("dt").drop_duplicates("gsis_id", keep="last")
            depth["rank"] = pd.to_numeric(depth.get("pos_rank"), errors="coerce")
        else:
            depth = depth.loc[depth.club_code.replace(config.TEAM_ALIASES).eq(team) & depth.week.lt(week)]
            depth = depth.sort_values("week").drop_duplicates("gsis_id", keep="last")
            depth["rank"] = pd.to_numeric(depth.depth_team, errors="coerce")
        ranks = depth.drop_duplicates("gsis_id").set_index("gsis_id")["rank"]
        candidates["depth_rank"] = candidates.player_id.map(ranks).fillna(99.)
        past = self.history.loc[
            (self.history.season.lt(season) | (self.history.season.eq(season) & self.history.week.lt(week)))
            & self.history.player_id.isin(candidates.player_id)
        ].copy()
        tick = (season - 2017) * 20 + week
        past["_w"] = np.exp2(-(tick - past.tick) / config.PLAYER_HALF_LIFE_WEEKS)
        fields = set(COUNTS) | set(EXTRA) | {"snap_share"} | {d for _, d in SHARES.values()}
        aggregate = past[list(fields)].multiply(past._w, axis=0).groupby(past.player_id).sum()
        aggregate["sample_games"] = past.groupby("player_id")._w.sum()
        aggregate["career_games"] = past.loc[past.snap_share.gt(0)].groupby("player_id").size()
        aggregate["career_carries"] = past.groupby("player_id").carries.sum()
        aggregate["career_targets"] = past.groupby("player_id").targets.sum()
        candidates = candidates.merge(aggregate, left_on="player_id", right_index=True, how="left")
        for col in (*fields, "sample_games", "career_games", "career_carries", "career_targets"):
            candidates[col] = candidates[col].fillna(0.)
        candidates["snap_share"] /= candidates.sample_games.replace(0, np.nan)
        candidates["snap_share"] = candidates.snap_share.fillna(0)
        for share, (numerator, denominator) in SHARES.items():
            candidates[share] = (candidates[numerator] / candidates[denominator].replace(0, np.nan)).fillna(0)
        candidates["season"], candidates["week"] = season, week
        candidates = assign_roles(candidates)
        priors = self.role_priors(season)
        strength = config.PLAYER_PRIOR_GAMES / np.sqrt(1 + candidates.career_games / 4.)
        reliability = candidates.sample_games / (candidates.sample_games + strength)
        candidates["usage_reliability"] = reliability
        for share in (*SHARES, "snap_share"):
            fallback = "target_share" if share == "red_zone_target_share" else "carry_share"
            typical = candidates.prior_key.map(priors[share] if share in priors else priors[fallback]).fillna(0)
            candidates[share] = reliability * candidates[share] + (1 - reliability) * typical
        if _RETAINED_LEGACY_USAGE.get():
            candidates = candidates.drop(columns=["career_carries", "career_targets"])
        else:
            candidates = individual_usage(candidates)
            from src.situational_usage import ENABLED, apply
            if ENABLED.get():
                candidates = apply(candidates, self.history, season, week,
                                   rosters=self.rosters, injuries=self.injuries)
        candidates["usage_max_season"] = int(past.season.max()) if not past.empty else season - 1
        candidates["usage_max_week"] = int(past.loc[past.season.eq(season), "week"].max()) if past.season.eq(season).any() else 0
        from src.trade_ramp import apply as apply_trade_ramp
        candidates = apply_trade_ramp(candidates, getattr(self, "trade_policy", None))
        return candidates.reset_index(drop=True)
