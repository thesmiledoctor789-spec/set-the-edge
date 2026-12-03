"""Dated, sourced roster corrections. Never rewrite historical player usage.

Corrections are baked into a NEW immutable bundle, not applied while replaying
an existing bundle. A trade does not confirm a starter or medical availability.
"""
import pandas as pd

SOURCE = "https://www.nfl.com/news/nfl-trade-deadline-track-every-move-since-start-of-2026-regular-season"
MOVES = (
    ("00-0039923", "J.J. McCarthy", "MIN", "NYG", "2026-09-28"),
    ("00-0039849", "Marvin Harrison Jr.", "ARI", "HOU", "2026-10-12"),
    ("00-0033119", "Jacoby Brissett", "ARI", "BAL", "2026-11-06"),
    ("00-0030279", "Keenan Allen", "IND", "SF", "2026-11-10"),
    ("00-0029604", "Kirk Cousins", "LV", "MIN", "2026-11-10"),
    ("00-0038997", "Josh Downs", "IND", "KC", "2026-11-10"),
    ("00-0037073", "Jordan Davis", "PHI", "JAX", "2026-11-09"),
)


def require_reconciled_bundle(bundle):
    if (bundle.get("season") == 2026 and bundle.get("week", 0) >= 10
            and bundle.get("trade_reconciliation", {}).get("version") != 1):
        raise ValueError("This bundle predates trade reconciliation. Run the injury/source refresh "
                         "(no model refit) before simulating Week 10 or later.")


def require_qb_check(bundle, game):
    if not bundle.get("trade_qb_review"):
        return
    teams = {game.home_team, game.away_team} & set(bundle.get("trade_qb_review", {}))
    if not teams:
        return
    from src import simlab_store
    selected = simlab_store.overrides("qb", bundle["season"], bundle["week"])
    missing = teams - set(selected.team)
    if missing:
        raise ValueError("QB check required after trade for " + ", ".join(sorted(missing)) +
                         ": confirm and save this week's starting QB before automatic simulations.")


def events(bundle):
    if bundle["season"] != 2026:
        return []
    schedule = bundle["schedules"]
    schedule = schedule.loc[schedule.season.eq(2026) & schedule.game_type.eq("REG")]
    result = []
    for pid, name, old, new, date in MOVES:
        games = schedule.loc[
            (schedule.home_team.eq(new) | schedule.away_team.eq(new))
            & pd.to_datetime(schedule.gameday).gt(pd.Timestamp(date))
        ].sort_values(["week", "gameday"])
        period = schedule.loc[schedule.week.eq(bundle["week"])]
        if (games.empty or period.empty or pd.to_datetime(period.gameday).max() < pd.Timestamp(date)
                or pd.Timestamp(bundle["published_at"]).date() < pd.Timestamp(date).date()):
            continue
        result.append(dict(player_id=pid, player_name=name, old_team=old, new_team=new,
                           date=date, first_week=int(games.week.min()),
                           new_team_game=int(games.week.lt(bundle["week"]).sum())+1, source=SOURCE))
    return result


def corrected_rosters(rosters, moves, season, week):
    """Copy current snapshots forward; never alter prior-week rows."""
    result = rosters.copy()
    affected = {m[k] for m in moves for k in ("old_team", "new_team")}
    for team in affected:
        prior = result.loc[result.season.eq(season) & result.team.eq(team) & result.week.le(week)]
        if prior.empty:
            raise ValueError(f"Trade reconciliation needs a roster for {team}.")
        current = prior.loc[prior.week.eq(prior.week.max())].copy()
        current["week"] = week
        result = result.loc[~(result.season.eq(season) & result.week.eq(week) & result.team.eq(team))]
        result = pd.concat([result, current], ignore_index=True)
    for move in moves:
        prior = rosters.loc[rosters.season.eq(season) & rosters.player_id.eq(move["player_id"])
                            & rosters.week.le(week)].sort_values("week")
        if prior.empty:
            raise ValueError(f"Trade reconciliation cannot resolve {move['player_name']}'s stable ID.")
        latest = prior.iloc[-1]
        # A later roster on a third team is evidence of another move; do not
        # force an earlier transaction over it.
        newest = rosters.loc[rosters.season.eq(season) & rosters.team.isin(
            [move["old_team"], move["new_team"]]) & rosters.week.le(week), "week"].max()
        if newest > move["first_week"] and (latest.week < newest or latest.team != move["new_team"]):
            continue
        row = prior.tail(1).copy()
        row["team"], row["week"] = move["new_team"], week
        row["new_team_game"] = move["new_team_game"]
        row["trade_date"], row["trade_source"] = move["date"], move["source"]
        row["previous_team"] = move["old_team"]
        result = result.loc[~(result.season.eq(season) & result.week.eq(week)
                              & result.player_id.eq(move["player_id"]))]
        result = pd.concat([result, row], ignore_index=True)
    return result


def apply_bundle(bundle):
    """Explicit preparation step, not an automatic load-time mutation."""
    if bundle.get("season") != 2026 or bundle.get("week", 0) < 10:
        return bundle  # Never retrofit this policy into a past pre-release week.
    moves = events(bundle)
    if not moves:
        return bundle
    players, layer = bundle["players"], bundle["effects"].layer
    # Defensive moves belong in roster-wide availability, not the skill-player
    # allocation table. Do not fabricate a skill identity for a defensive player.
    skill_ids = set(players.rosters.player_id)
    skill_moves = [m for m in moves if m["player_id"] in skill_ids]
    players.rosters = corrected_rosters(players.rosters, skill_moves, bundle["season"], bundle["week"])
    layer.rosters = corrected_rosters(layer.rosters, moves, bundle["season"], bundle["week"])
    for move in moves:
        prior = players.history.loc[
            players.history.season.eq(bundle["season"]) & players.history.team.eq(move["old_team"])
            & players.history.player_id.eq(move["player_id"]) & players.history.week.lt(move["first_week"])
        ].sort_values("week").tail(4)
        target = (prior.targets / prior.team_targets.replace(0, float("nan"))).median()
        carry = (prior.carries / prior.team_carries.replace(0, float("nan"))).median()
        position = prior.position.iloc[-1] if len(prior) else ""
        role = "lead" if target >= .20 or (position == "RB" and carry >= .40) else "depth"
        mask = players.rosters.season.eq(bundle["season"]) & players.rosters.week.eq(bundle["week"]) & players.rosters.player_id.eq(move["player_id"])
        players.rosters.loc[mask, "trade_role"] = role
    layer._rosters = {k: g for k, g in layer.rosters.groupby(["season", "team"], sort=False)}
    layer.cache.clear()
    players._depth_cache.clear()
    import json
    from pathlib import Path
    policy = json.loads(Path(__file__).with_name("trade_ramp_policy.json").read_text())
    players.trade_policy = policy
    bundle["trade_ramp_policy"] = policy
    bundle["efficiency"].data = players
    bundle["efficiency"].availability_layer = layer
    if bundle["efficiency"].cb_effects is not None:
        bundle["efficiency"].cb_effects.layer = layer
    # New-team depth ranks must come from that team's chart. Never carry an old
    # team's WR1 label into a different team's depth chart.
    bundle["trade_reconciliation"] = dict(version=1, moves=moves, complete=False,
                                          note="Tracker-verified trades; release/signing audit outstanding")
    bundle["trade_qb_review"] = {m[side]: m["player_name"] for m in moves
                                 if m["player_name"] in ("Jacoby Brissett", "Kirk Cousins")
                                 and m["new_team_game"] <= 3 for side in ("old_team", "new_team")}
    return bundle
