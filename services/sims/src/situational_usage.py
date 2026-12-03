"""Past-only personal roles; no position priors or target-game observations."""
from contextvars import ContextVar
import numpy as np
import pandas as pd

POLICY = "situational-usage-v1.1"
ENABLED = ContextVar("situational_usage", default=True)
SITUATIONS = ("inside5", "inside10", "short", "two_minute", "redzone")
COUNTS = tuple(f"{s}_{k}" for s in SITUATIONS for k in ("carries", "targets"))


def masks(frame):
    return dict(inside5=frame.yardline_100.le(5),
                inside10=frame.yardline_100.le(10),
                short=frame.down.isin([3, 4]) & frame.ydstogo.between(1, 2),
                two_minute=frame.half_seconds_remaining.le(120),
                redzone=frame.yardline_100.le(20))


def apply(players, history, season, week):
    """Last four observed team-games, half-life two games; zero history stays zero."""
    p = players.copy()
    past = history.loc[(history.season < season) |
                       ((history.season == season) & (history.week < week))].copy()
    if not set(COUNTS).issubset(past.columns):
        # Old published bundles retain their old policy until refreshed.
        p["situational_usage_status"] = "Requires refreshed model bundle"
        return p
    for i, player in p.iterrows():
        h = past.loc[past.player_id.eq(player.player_id)].sort_values(["season", "week"])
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
        p.loc[i, "snap_share_proxy"] = snaps
        p.loc[i, "snap_share"] = snaps
        p.loc[i, "route_participation_source"] = "snap-share proxy"
        # Snap-share units are team-game equivalents, not actual snap counts.
        # Use actual offense snaps when available; never label this as routes.
        recent_snaps = weighted("offense_snaps") if "offense_snaps" in recent else 0.
        old_snaps = float(h.offense_snaps.sum()) if "offense_snaps" in h else 0.
        own_tps = float(h.targets.sum()) / old_snaps if old_snaps else 0.
        tps = (weighted("targets")+40*own_tps)/(recent_snaps+40)
        p.loc[i, "targets_per_snap"] = tps
        for kind, field in (("carries", "carry_share"), ("targets", "target_share")):
            denom = weighted("team_"+kind)
            overall = weighted(kind)/denom if denom else 0.
            if kind == "targets" and player.position in ("TE", "RB", "FB"):
                overall = min(overall, tps*recent_snaps/denom if denom else 0.)
            if kind == "targets" and four_game_snaps:
                overall *= snaps/four_game_snaps
            p.loc[i, field] = overall
            for situation in SITUATIONS:
                col = f"{situation}_{kind}"
                own = weighted(col)
                team = weighted("team_"+col)
                # Shrink to this player's own role, never a generic role prior.
                # Gate on observed personal history, so nonexistent roles stay zero.
                share = (own+2*overall)/(team+2) if h[col].sum() > 0 else 0.
                p.loc[i, col+"_share"] = share
        p.loc[i, "goal_line_carry_share"] = p.loc[i, "inside5_carries_share"]
        p.loc[i, "red_zone_carry_share"] = p.loc[i, "redzone_carries_share"]
        p.loc[i, "red_zone_target_share"] = p.loc[i, "redzone_targets_share"]
        p.loc[i, "situational_usage_status"] = POLICY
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
