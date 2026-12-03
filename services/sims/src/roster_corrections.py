"""Owner-reviewed roster corrections for new bundles, never retained forecasts."""
import pandas as pd


def apply_bundle(bundle):
    if bundle["season"] != 2026 or bundle["week"] < 10:
        return bundle
    season, week = bundle["season"], bundle["week"]
    pid = "00-0026300"  # Josh Johnson, stable nflverse identity.
    players, layer = bundle["players"], bundle["effects"].layer
    for owner in (players, layer):
        roster = owner.rosters
        prior = roster.loc[roster.season.eq(season) & roster.player_id.eq(pid)
                           & roster.week.le(week)].sort_values("week")
        if prior.empty:
            raise ValueError("Cannot resolve Josh Johnson's roster identity for Arizona backup correction.")
        teams = set(prior.team) | {"ARI"}
        for team in teams:
            rows = roster.loc[roster.season.eq(season) & roster.team.eq(team)
                              & roster.week.le(week)]
            if rows.empty:
                raise ValueError(f"No roster for {team} during Arizona backup correction.")
            current = rows.loc[rows.week.eq(rows.week.max())].copy()
            current["week"] = week
            roster = roster.loc[~(roster.season.eq(season) & roster.week.eq(week)
                                   & roster.team.eq(team))]
            roster = pd.concat([roster, current], ignore_index=True)
        row = prior.tail(1).copy()
        row["team"], row["week"], row["status"] = "ARI", week, "ACT"
        if "unit" in row:
            row["unit"] = "QB"
        row["roster_correction_source"] = "Owner instruction: Arizona backup QB"
        roster = roster.loc[~(roster.season.eq(season) & roster.week.eq(week)
                               & roster.player_id.eq(pid))]
        owner.rosters = pd.concat([roster, row], ignore_index=True)
    depth = players.depth
    rows = depth.loc[depth.season.eq(season) & depth.gsis_id.eq(pid)]
    if rows.empty:
        raise ValueError("Cannot resolve Josh Johnson's depth identity.")
    row = rows.tail(1).copy()
    for col in ("team", "team_code", "club_code"):
        if col in row:
            row[col] = "ARI"
    for col in ("pos_rank", "depth_team"):
        if col in row:
            row[col] = 2
    if "week" in row:
        row["week"] = week - 1
    if "dt" in row:
        captured = pd.Timestamp(bundle["published_at"]) - pd.Timedelta(seconds=1)
        row["dt"], row["_captured"] = captured.isoformat(), captured
    players.depth = pd.concat([
        depth.loc[~(depth.season.eq(season) & depth.gsis_id.eq(pid))], row
    ], ignore_index=True)
    players._depth_cache.clear()
    layer._rosters = {k: g for k, g in layer.rosters.groupby(["season", "team"], sort=False)}
    layer.cache.clear()
    bundle["roster_corrections"] = [{
        "player_id": pid, "player_name": "Josh Johnson", "team": "ARI",
        "position": "QB", "depth_rank": 2, "status": "ACT",
        "source": "Owner instruction", "season": season, "week": week,
    }]
    return bundle
