"""Strict trace-score validation; annotation events never add score a second time."""


def validate_draws(original, regenerated, home, away):
    import numpy as np
    if list(original.columns) != list(regenerated.columns):
        raise ValueError(f"Replay consistency: {away} at {home} team-stat columns differ before play 1.")
    for column in original:
        team = home if column.startswith("home_") else away if column.startswith("away_") else f"{away} at {home}"
        stat = column.removeprefix("home_").removeprefix("away_").replace("_", " ")
        np.testing.assert_array_equal(original[column], regenerated[column],
            err_msg=f"Replay consistency: {team} {stat}, candidate regeneration before play 1. "
                    "Every simulation must match exactly; no tolerance is allowed.")


def validate_scores(plays, home, away, expected):
    rows = plays.to_dict("records") if hasattr(plays, "to_dict") else plays
    previous = {home: 0, away: 0}
    for number, row in enumerate(rows, 1):
        location = f"play {number} (trace step {row.get('step', '?')}, quarter {row.get('quarter', '?')})"
        deltas = {}
        for team, prefix in ((home, "home"), (away, "away")):
            before = row.get(prefix + "_score_before", previous[team])
            after = row[prefix + "_score"]
            if before != previous[team]:
                raise ValueError(f"Replay consistency: {team} points before {location}: "
                                 f"expected {previous[team]}, got {before}.")
            deltas[team] = after - before
            previous[team] = after
        scoring_team = row["team"]
        event = row["event"]
        conversions = [e for e in row.get("special_events", [])
                       if e["event"] in ("extra_point", "two_point_attempt")]
        if event == "touchdown":
            allowed = (6 + sum(e["points"] for e in conversions),) if conversions else (6, 7, 8)
            points_team = scoring_team
        elif event == "field_goal_made":
            allowed, points_team = (3,), scoring_team
        elif event == "safety":
            allowed, points_team = (2,), away if scoring_team == home else home
        else:
            allowed, points_team = (0,), scoring_team
        for team, delta in deltas.items():
            wanted = allowed if team == points_team else (0,)
            if delta not in wanted:
                raise ValueError(f"Replay consistency: {team} points on {location}, "
                                 f"{event.replace('_', ' ')}: expected {' or '.join(map(str, wanted))}, "
                                 f"got {delta}. Conversion annotations are already included in touchdown scores.")
    if not rows:
        raise ValueError("Replay consistency: no plays were logged.")
    for team, value in expected.items():
        if previous[team] != value:
            raise ValueError(f"Replay consistency: {team} final points after play {len(rows)}: "
                             f"expected {value}, got {previous[team]}.")
