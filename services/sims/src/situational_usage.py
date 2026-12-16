"""Past-only personal roles; no position priors or target-game observations."""
from contextvars import ContextVar
import numpy as np
import pandas as pd

LEGACY_POLICY = "situational-usage-v1.1"
# v1.2: games a player missed while injured are not part of his recent window.
ABSENCE_POLICY = "situational-usage-v1.2"
# v1.3: one outlier game does not make a carry role; a crowded backfield is thinned
# from the bottom of the depth chart; a Share x raise does not take teammates' targets.
WORKLOAD_POLICY = "situational-usage-v1.3"
# v1.4: touchdowns are handed out mostly by a player's overall targets and carries, with
# red-zone and goal-line work as a smaller part, and the hand-out is flattened a little.
SCORING_POLICY = "situational-usage-v1.4"
# v1.5: targets and carries are handed out a little more evenly than recent shares say, and catch
# rates allow for the throws aimed at nobody.
VOLUME_POLICY = "situational-usage-v1.5"
# v1.6: half of the touchdown hand-out comes from where a player's touches have happened over his
# last twelve games (goal line, red zone, the rest), a longer and steadier record than the recent shares.
POLICY = "situational-usage-v1.6"
POLICIES = (LEGACY_POLICY, ABSENCE_POLICY, WORKLOAD_POLICY, SCORING_POLICY, VOLUME_POLICY, POLICY)
ENABLED = ContextVar("situational_usage", default=True)
# Retained v1.1 forecasts replay with their original window (missed games = zero usage).
SKIP_INJURY_ABSENCES = ContextVar("situational_skip_injury_absences", default=True)
# Retained v1.1/v1.2 forecasts replay without the v1.3 workload rules.
WORKLOAD_RULES = ContextVar("situational_workload_rules", default=True)
# Retained v1.1-v1.3 forecasts replay with the old touchdown hand-out (red-zone and goal-line shares alone).
TD_WEIGHTS = ContextVar("situational_td_weights", default=True)
# Who scores a team's touchdowns, fitted on who scored in 2025 and checked on 2026 (docs/core.md, "TD chances").
# Receiving: this much of the weight is red-zone target share, the rest overall target share.
TD_REDZONE_TARGETS = .1
# Rushing: inside-the-five and red-zone carry shares, the rest overall carry share.
TD_GOAL_LINE, TD_REDZONE_CARRIES = .3, .2
# Shares are raised to this power: under 1 moves scores from the lead players to the rest of the roster.
TD_FLATTEN = .8
# Quarterbacks score more rushing touchdowns than their carries suggest (sneaks, scrambles near the line).
TD_QB_RUSH = 1.5
# Retained v1.1-v1.5 forecasts replay without the field-zone part of the touchdown hand-out.
TD_ZONES = ContextVar("situational_td_zones", default=True)
# How often a touch becomes that player's touchdown, by where it starts (all carries and targets, 2021-2024):
# inside the five, the rest of the red zone, everywhere else.
ZONE_TD_CARRY = (.423, .072, .006)
ZONE_TD_TARGET = (.4685, .1817, .016)
# Expected touchdowns per game from those rates over the last ZONE_GAMES games played (within about a
# season), with ZONE_PHANTOM empty games added so a thin record is not a role. ZONE_BLEND of the hand-out
# is each player's part of his team's expected touchdowns; the rest is the share rule above. Fitted on
# who scored in 2025 and 2026, each season checked with the other (docs/core.md, "TD chances v1.6").
ZONE_GAMES, ZONE_PHANTOM, ZONE_BLEND = 12, 2, .5
# With the field-zone part in, the hand-out needs less flattening and quarterbacks less of a boost
# (their sneaks are already counted where they happen).
ZONE_FLATTEN, ZONE_QB_RUSH = .85, 1.25
# Retained v1.1-v1.4 forecasts replay with targets and carries handed out by the raw shares.
VOLUME_RULES = ContextVar("situational_volume_rules", default=True)
# Recent shares overstate the lead players' next game: receivers at 30%+ of targets were given 11.3 and
# saw 9.2, backs at 75%+ of carries 22.0 and got 18.4. Shares are raised to this power before the
# hand-out (fitted on 2025, checked on 2026; docs/core.md, "Targets and carries").
VOLUME_FLATTEN = .8
# Throwaways, spikes and batted balls: about one attempt in twenty has no target (2025-2026: 30.0
# targets on 31.6 attempts). Every attempt is still handed to a player, so catch rates are scaled by this.
TARGETED = .95
# A back's biggest game counts in full only when another recent game backs it up.
SPIKE_RATIO, SPIKE_CREDIT = 2., .25
# A back thinned out of a crowded room keeps at least this much of his share.
ROOM_FLOOR = .25
SITUATIONS = ("inside5", "inside10", "short", "two_minute", "redzone")
COUNTS = tuple(f"{s}_{k}" for s in SITUATIONS for k in ("carries", "targets"))


def masks(frame):
    return dict(inside5=frame.yardline_100.le(5),
                inside10=frame.yardline_100.le(10),
                short=frame.down.isin([3, 4]) & frame.ydstogo.between(1, 2),
                two_minute=frame.half_seconds_remaining.le(120),
                redzone=frame.yardline_100.le(20))


def injury_absences(past, rosters, injuries):
    """Rows where the player did not play because he was hurt, not because of his role.

    A zero-usage week counts as an absence only with direct evidence: the weekly
    roster had him on a reserve list, or inactive while on that week's injury
    report. A healthy player who dressed and did not play keeps his zero.
    """
    if rosters is None or "status" not in rosters or past.empty:
        return pd.Series(False, index=past.index)
    keys = ["season", "week", "team", "player_id"]
    status = rosters.drop_duplicates(keys, keep="last").set_index(keys).status
    row_status = pd.Series(status.reindex(pd.MultiIndex.from_frame(past[keys])).to_numpy(), index=past.index)
    listed = pd.Series(False, index=past.index)
    if injuries is not None and len(injuries) and "gsis_id" in injuries:
        report = injuries.loc[injuries.gsis_id.notna() & injuries.week.notna(), ["season", "week", "gsis_id"]]
        reported = pd.MultiIndex.from_arrays(
            [report.season.astype(int), report.week.astype(int), report.gsis_id]).unique()
        listed = pd.Series(pd.MultiIndex.from_frame(past[["season", "week", "player_id"]]).isin(reported),
                           index=past.index)
    idle = past.snap_share.eq(0) & past.carries.eq(0) & past.targets.eq(0)
    return idle & (row_status.isin(["RES", "IR"]) | (row_status.eq("INA") & listed))


ALLOCATED = ("target_share", "carry_share", "red_zone_target_share",
             "red_zone_carry_share", "goal_line_carry_share")


def _recent_roles(player, h):
    """One player's shares from his last four rows of ``h`` (oldest first)."""
    out = {}
    recent = h.tail(4).copy()
    weights = np.exp2(-np.arange(len(recent)-1, -1, -1)/2)
    def weighted(col):
        return float(np.dot(pd.to_numeric(recent[col], errors="coerce").fillna(0), weights)) if len(recent) else 0.
    snaps = weighted("snap_share") / weights.sum() if weights.sum() else 0.
    four_game_snaps = snaps
    if len(recent):
        # React to loss of playing time rather than keeping a four-game spike.
        last_two = recent.tail(2).snap_share.to_numpy(float)
        fast_weights = np.exp2(-np.arange(len(last_two)-1,-1,-1))
        snaps = min(snaps,float(np.average(last_two,weights=fast_weights)))
    out["snap_share_proxy"] = snaps
    out["snap_share"] = snaps
    # Snap-share units are team-game equivalents, not actual snap counts.
    # Use actual offense snaps when available; never label this as routes.
    recent_snaps = weighted("offense_snaps") if "offense_snaps" in recent else 0.
    old_snaps = float(h.offense_snaps.sum()) if "offense_snaps" in h else 0.
    own_tps = float(h.targets.sum()) / old_snaps if old_snaps else 0.
    tps = (weighted("targets")+40*own_tps)/(recent_snaps+40)
    out["targets_per_snap"] = tps
    for kind, field in (("carries", "carry_share"), ("targets", "target_share")):
        denom = weighted("team_"+kind)
        overall = weighted(kind)/denom if denom else 0.
        if kind == "carries" and WORKLOAD_RULES.get() and len(recent) >= 2 and denom:
            # Mop-up work in one blowout is not a role. When the biggest game is
            # more than SPIKE_RATIO times the next one, only part of the gap counts.
            counts = pd.to_numeric(recent[kind], errors="coerce").fillna(0).to_numpy(float).copy()
            top = int(counts.argmax())
            second = float(np.delete(counts, top).max())
            if counts[top] > SPIKE_RATIO * second:
                counts[top] = second + SPIKE_CREDIT * (counts[top] - second)
                overall = float(np.dot(counts, weights)) / denom
        if kind == "targets" and player.position in ("TE", "RB", "FB"):
            overall = min(overall, tps*recent_snaps/denom if denom else 0.)
        if kind == "targets" and four_game_snaps:
            overall *= snaps/four_game_snaps
        out[field] = overall
        for situation in SITUATIONS:
            col = f"{situation}_{kind}"
            own = weighted(col)
            team = weighted("team_"+col)
            # Shrink to this player's own role, never a generic role prior.
            # Gate on observed personal history, so nonexistent roles stay zero.
            out[col+"_share"] = (own+2*overall)/(team+2) if h[col].sum() > 0 else 0.
    out["goal_line_carry_share"] = out["inside5_carries_share"]
    out["red_zone_carry_share"] = out["redzone_carries_share"]
    out["red_zone_target_share"] = out["redzone_targets_share"]
    return out


def zone_expected(played, season, week):
    """(rushing, receiving) expected touchdowns per game from where a player's recent touches happened."""
    if not len(played):
        return 0., 0.
    when = played.season.to_numpy(int) * 100 + played.week.to_numpy(int)
    used = (played.snap_share.fillna(0).to_numpy(float) > 0) | (played.carries.fillna(0).to_numpy(float) > 0) \
        | (played.targets.fillna(0).to_numpy(float) > 0)
    recent = played.loc[used & (when >= season * 100 + week - 105)].tail(ZONE_GAMES)
    if not len(recent):
        return 0., 0.
    total = lambda name: float(pd.to_numeric(recent[name], errors="coerce").fillna(0).sum())
    def expected(kind, rates):
        five, zone, every = total("inside5_" + kind), total("redzone_" + kind), total(kind)
        return rates[0] * five + rates[1] * max(zone - five, 0) + rates[2] * max(every - zone, 0)
    games = len(recent) + ZONE_PHANTOM
    return expected("carries", ZONE_TD_CARRY) / games, expected("targets", ZONE_TD_TARGET) / games


def apply(players, history, season, week, *, rosters=None, injuries=None):
    """Last four team-games the player was available for, half-life two games.

    Zero history stays zero. Games missed through injury are skipped, so a player
    coming back is projected from the last games he played, not from his absence.
    If he is still out this week, availability() restores the shares that count
    the missed games (``_absent_*``): his teammates' recent usage already covers
    his absence, so there is nothing left to hand out.
    """
    p = players.copy()
    past = history.loc[((history.season < season) |
                        ((history.season == season) & (history.week < week)))
                       & history.player_id.isin(p.player_id)].copy()
    if not set(COUNTS).issubset(past.columns):
        # Old published bundles retain their old policy until refreshed.
        p["situational_usage_status"] = "Requires refreshed model bundle"
        return p
    skip = SKIP_INJURY_ABSENCES.get()
    policy = (LEGACY_POLICY if not skip else ABSENCE_POLICY if not WORKLOAD_RULES.get()
              else WORKLOAD_POLICY if not TD_WEIGHTS.get() else SCORING_POLICY if not VOLUME_RULES.get()
              else POLICY if TD_ZONES.get() else VOLUME_POLICY)
    absent = injury_absences(past, rosters, injuries) if skip else pd.Series(False, index=past.index)
    past = past.sort_values(["season", "week"])
    for i, player in p.iterrows():
        mine = past.player_id.eq(player.player_id)
        everything = past.loc[mine]
        played = past.loc[mine & ~absent]
        roles = _recent_roles(player, played)
        for col, value in roles.items():
            p.loc[i, col] = value
        p.loc[i, "zone_rush_tds"], p.loc[i, "zone_rec_tds"] = zone_expected(played, season, week)
        if skip:
            counted = roles if len(played) == len(everything) else _recent_roles(player, everything)
            for col in ALLOCATED:
                p.loc[i, "_absent_"+col] = counted[col]
        p.loc[i, "route_participation_source"] = "snap-share proxy"
        p.loc[i, "situational_usage_status"] = policy
    return p


def engine_shares(profile, players, role):
    """Keep existing directional kernels; change identities' situation weights only."""
    people = {str(p["player_id"]): p for p in players}
    kind = "targets" if role == "receiver" else "carries"
    ids = [str(pid) for pid in profile["ids"]]
    base = np.asarray(profile["shares"], float)
    result = {}
    for situation in SITUATIONS:
        weights = np.zeros(len(ids))
        for pid in set(ids):
            mask = np.asarray([x == pid for x in ids])
            person = people.get(pid, {})
            if person.get("is_out") or (person.get("position") == "QB" and not person.get("is_starting_qb", True)):
                continue
            share = float(person.get(f"{situation}_{kind}_share", 0.))
            # Official prepared shares already include the saved multiplier.
            if base[mask].sum():
                weights[mask] = base[mask]/base[mask].sum()*share
        if weights.sum():
            result[situation] = (weights/weights.sum()).tolist()
    return result


def td_weights(players):
    """(receiving, rushing) weights for handing a team's touchdowns to its players."""
    column = lambda name: players[name].fillna(0).clip(lower=0).to_numpy(float)
    if not (ENABLED.get() and TD_WEIGHTS.get()):
        return (column("red_zone_target_share"),
                .7 * column("goal_line_carry_share") + .3 * column("red_zone_carry_share"))
    receiving = TD_REDZONE_TARGETS * column("red_zone_target_share") + (1 - TD_REDZONE_TARGETS) * column("target_share")
    rushing = (TD_GOAL_LINE * column("goal_line_carry_share") + TD_REDZONE_CARRIES * column("red_zone_carry_share")
               + (1 - TD_GOAL_LINE - TD_REDZONE_CARRIES) * column("carry_share"))
    quarterback = players.position.eq("QB").to_numpy()
    if not (VOLUME_RULES.get() and TD_ZONES.get() and "zone_rush_tds" in players):
        return receiving ** TD_FLATTEN, rushing ** TD_FLATTEN * np.where(quarterback, TD_QB_RUSH, 1.)
    # Players who are out, and quarterbacks who are not starting, take no part of the field-zone record.
    out = players.is_out.fillna(False).to_numpy(bool) if "is_out" in players else np.zeros(len(players), bool)
    if "is_starting_qb" in players:
        out = out | (quarterback & ~players.is_starting_qb.fillna(True).to_numpy(bool))
    raised = column("share_multiplier") if "share_multiplier" in players else 1.   # a manual Share x raise counts here too
    def blend(shares, zone):
        zone = np.where(out, 0., zone * raised)
        if not (shares.sum() > 0 and zone.sum() > 0):
            return shares
        return (1 - ZONE_BLEND) * shares / shares.sum() + ZONE_BLEND * zone / zone.sum()
    receiving, rushing = blend(receiving, column("zone_rec_tds")), blend(rushing, column("zone_rush_tds"))
    return receiving ** ZONE_FLATTEN, rushing ** ZONE_FLATTEN * np.where(quarterback, ZONE_QB_RUSH, 1.)


def volume_rules():
    return ENABLED.get() and TD_WEIGHTS.get() and VOLUME_RULES.get()


def flatten(shares):
    """Shares for handing out targets or carries: the same total, spread a little more evenly."""
    shares = np.asarray(shares, dtype=float)
    if not volume_rules():
        return shares
    total = shares.sum(axis=-1, keepdims=True)
    flat = np.clip(shares, 0, None) ** VOLUME_FLATTEN
    scale = flat.sum(axis=-1, keepdims=True)
    return np.where(scale > 0, flat / np.where(scale > 0, scale, 1) * total, shares)
