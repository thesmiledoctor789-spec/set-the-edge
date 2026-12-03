"""Opt-in candidate screening only. Frozen simulation code and RNG are untouched."""
from dataclasses import dataclass
import inspect
import os
import sys

import numpy as np

from src.pbp_sim.core import simulate


@dataclass(frozen=True)
class SanityConfig:
    carries_margin: int = 2
    targets_margin: int = 2
    receptions_margin: int = 2
    depth_carries_limit: int = 6
    half_seconds: int = 15

    def __post_init__(self):
        if any(value < 0 for value in vars(self).values()):
            raise ValueError("Typical-game sanity margins must be nonnegative")

    @classmethod
    def environment(cls):
        return cls(**{stat + "_margin": int(os.getenv("TYPICAL_" + stat.upper() + "_MARGIN", "2"))
                      for stat in ("carries", "targets", "receptions")})


def kick_rejections(state, config):
    """Read pre-play states, not post-play score/clock/down."""
    kick = state["active"] & (state["fg"] | state["punt"])
    half = state["half_clock"]
    expiring = (half <= 7) | ((half <= config.half_seconds) &
                (state["timeouts"][state["ids"], state["offense"]] == 0))
    # Early-down kicks must be the actual final snap: consume all half clock.
    # The audit's second observation verifies this after elapsed time is known.
    late = ((state["quarter"] == 4) & (half <= 120)) | (state["quarter"] >= 5)
    diff = state["differential"]
    return {
        "early_down_kick": kick & (state["down"] < 4) & ~expiring,
        "meaningless_late_kick": kick & late & (
            (state["fg"] & (diff < -3)) | (state["punt"] & (diff < 0))),
    }


def screen_players(batch, official, history, season, week, config):
    sample = history.loc[history.season.eq(season) & history.week.lt(week)]
    if "season_type" in sample:
        sample = sample.loc[sample.season_type.eq("REG")]
    if sample.empty:
        raise ValueError("Season-to-date player highs unavailable; refusing an unscreened replay")
    highs = sample.groupby("player_id")[["carries", "targets", "receptions"]].max()
    from src.player_usage import NEAR_ZERO_CAREER_CARRIES
    past = history.loc[history.season.lt(season) |
                       (history.season.eq(season) & history.week.lt(week))]
    career = past.groupby("player_id").carries.sum()
    players = {str(p["player_id"]): p for p in official["players"]}
    top = {}
    for team in {p["team"] for p in players.values()}:
        backs = [p for p in players.values() if p["team"] == team and
                 p["position"] in ("RB", "FB") and not p.get("is_out")]
        top[team] = {str(p["player_id"]) for p in sorted(
            backs, key=lambda p: (-p.get("carry_share", 0), str(p["player_id"])))[:2]}
    n = len(batch["draws"])
    rules = {name: np.zeros(n, bool) for name in
             ("season_high_carries", "season_high_targets", "season_high_receptions",
              "depth_back_carries", "no_career_carries")}
    limits, missing = [], []
    # Multiple roles for the same player/stat must be added, never overwrite.
    totals = {}
    for (team, pid, role, stat), values in batch["player_arrays"].items():
        if stat in ("carries", "targets", "receptions"):
            key = (team, str(pid), stat)
            totals[key] = totals.get(key, np.zeros(n)) + values
    for (team, pid, stat), values in totals.items():
        p = players.get(pid, {})
        if (stat == "carries" and career.get(pid, 0) <= NEAR_ZERO_CAREER_CARRIES
                and float(p.get("share_multiplier", 1)) <= 1):
            rules["no_career_carries"] |= values > 0
        if pid not in highs.index or not np.isfinite(highs.loc[pid, stat]):
            if np.any(values > 0):
                missing.append(dict(team=team, player_id=pid, stat=stat))
                # Unknown is not a zero high; no unscreened appearances allowed.
                rules["season_high_" + stat] |= values > 0
        else:
            high = float(highs.loc[pid, stat])
            limit = high + getattr(config, stat + "_margin")
            rules["season_high_" + stat] |= values > limit
            limits.append(dict(team=team, player_id=pid, player_name=p.get("player_name", pid),
                               stat=stat, season_high=high, limit=limit))
        if stat == "carries" and p.get("position") in ("RB", "FB") and pid not in top[team]:
            rules["depth_back_carries"] |= values > config.depth_carries_limit
    return rules, limits, missing


def candidates(pack, home, away, official, history, season, week, *, sims=5000, seed=1102, config=None):
    """Observe all candidates without changing a line of the frozen engine.

    A thread-local Python trace reads the pre-play kick masks once per step.
    It never modifies a local, array, random generator, or simulation return.
    This observer is only used by representative-game/kit generation.
    """
    config = config or SanityConfig.environment()
    if sys.gettrace() is not None:
        raise RuntimeError("Candidate audit cannot replace an existing debugger/trace")
    lines, start = inspect.getsourcelines(simulate)
    decision_line = start + next(i for i, line in enumerate(lines) if "decisions=active&" in line)
    finish_line = start + next(i for i, line in enumerate(lines) if "if trace_index is not None and active" in line)
    rules = {name: np.zeros(sims, bool) for name in ("early_down_kick", "meaningless_late_kick")}
    pending = None
    observations = 0

    def observer(frame, event, arg):
        nonlocal pending, observations
        if frame.f_code is not simulate.__code__:
            return None
        if event == "line" and frame.f_lineno == decision_line:
            state = frame.f_locals
            for name, bad in kick_rejections(state, config).items():
                rules[name] |= bad
            kick = state["active"] & (state["fg"] | state["punt"]) & (state["down"] < 4)
            pending = (kick.copy(), state["half_clock"].copy())
            observations += 1
        elif event == "line" and frame.f_lineno == finish_line and pending is not None:
            kick, before = pending
            # A final-half exception cannot silently allow another snap.
            elapsed = frame.f_locals["elapsed"]
            rules["early_down_kick"] |= kick & (elapsed < before)
            pending = None
        return observer

    sys.settrace(observer)
    try:
        batch = simulate(pack, home, away, sims=sims, seed=seed, collect_players=True, capture_touchdowns=True)
    finally:
        sys.settrace(None)
    if not observations:
        raise RuntimeError("Frozen-engine candidate observation point was not reached")
    player_rules, limits, missing = screen_players(batch, official, history, season, week, config)
    rules.update(player_rules)
    eligible = ~np.logical_or.reduce(list(rules.values()))
    batch["sanity"] = dict(eligible=eligible, rules=rules, limits=limits,
                           missing_season_highs=missing, config=vars(config))
    return batch
