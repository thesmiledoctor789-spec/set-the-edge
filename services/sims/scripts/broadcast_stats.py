"""Presentation-only running box scores and drive summaries from frozen traces."""
from copy import deepcopy


def add_running_stats(data):
    names = {str(p["player_id"]): p for p in data["players"]}
    quarterbacks = {}
    for p in data.get("panel_players", []):
        if p.get("stat") == "passing_yards":
            quarterbacks[p["team"]] = str(p["player_id"])
    teams = (data["away"], data["home"])
    state = {team: {} for team in teams}

    def player(team, pid):
        pid = str(pid)
        return state[team].setdefault(pid, {
            "player_name": names.get(pid, {}).get("player_name", pid)})

    def increment(team, pid, stat, amount=1):
        row = player(team, pid)
        row[stat] = row.get(stat, 0) + amount

    for team, pid in quarterbacks.items():
        player(team, pid)
    previous = {}
    for play in data["plays"]:
        play["running_stats_before"] = deepcopy(state)
        current = {(p["team"], str(p["player_id"]), p["stat"]): p["value"]
                   for p in play.get("player_stats", [])}
        changes = {k: v - previous.get(k, 0) for k, v in current.items()}
        # Yards, receptions, targets and designed carries are cumulative trace facts.
        for (team, pid, stat), value in current.items():
            player(team, pid)[stat] = value
        team, event = play["team"], play["event"]
        qb = quarterbacks[team]
        completions = sum(v for (t, _, s), v in changes.items()
                          if t == team and s == "receptions")
        attempt = completions > 0 or event in ("incomplete", "interception", "spike")
        if attempt:
            increment(team, qb, "passing_attempts")
        if completions:
            increment(team, qb, "passing_completions", completions)
        if event == "interception":
            increment(team, qb, "interceptions")
        if event == "sack":
            increment(team, qb, "sacks_taken")
        # QB scramble/kneel yards are logged but carries are not in the old trace.
        if event in ("scramble", "kneel"):
            increment(team, qb, "carries")
        if event == "touchdown":
            if play.get("receiver_id"):
                increment(team, qb, "passing_tds")
                increment(team, play["receiver_id"], "receiving_tds")
            elif play.get("rusher_id"):
                increment(team, play["rusher_id"], "rushing_tds")
        changed_ids = [pid for (t, pid, _), delta in changes.items()
                       if t == team and delta != 0]
        if attempt or event == "sack":
            changed_ids.append(qb)
        changed_ids.extend(str(play[k]) for k in ("receiver_id", "rusher_id") if play.get(k))
        play["involved_player_ids"] = sorted(set(changed_ids))
        play["running_stats"] = deepcopy(state)
        previous = current
    return data


def drive_summaries(plays):
    """Clock durations are differences of logged game-clock states, not animation."""
    result = []
    start = 0
    endings = {"touchdown": "TD", "field_goal_made": "FG",
               "field_goal_missed": "Missed FG", "punt": "Punt",
               "interception": "INT", "fumble": "Fumble", "safety": "Safety"}
    for i, row in enumerate(plays):
        following = plays[i + 1] if i + 1 < len(plays) else None
        half_end = following and row["quarter"] <= 2 < following["quarter"]
        boundary = (following is None or half_end or following["team"] != row["team"]
                    or row["event"] in endings)
        if not boundary:
            continue
        drive = plays[start:i + 1]
        end_clock = following["clock_before"] if following else 0
        outcome = endings.get(row["event"])
        if outcome is None:
            outcome = "End of game" if following is None else "End of half" if half_end else "Downs"
        result.append(dict(end_play_index=i, team=row["team"],
                           plays=sum(p["event"] != "penalty_no_play" for p in drive),
                           yards=sum(float(p["yards"]) for p in drive
                                     if p["event"] not in ("punt", "field_goal_made",
                                                          "field_goal_missed", "penalty_no_play")),
                           elapsed_seconds=max(0, round(drive[0]["clock_before"] - end_clock)),
                           outcome=outcome))
        start = i + 1
    return result
