import numpy as np
import pandas as pd
from src.pbp_sim.story_selection import panel_players, select


def test_panel_and_distance_use_same_player_stats():
    players = []
    joint_players = {}
    arrays = {}
    for team in ("LV", "SF"):
        for i, (position, passed, received, rushed) in enumerate((
            ("QB", 250, 0, 15), ("WR", 0, 61, 0),
            ("TE", 0, 48, 0), ("RB", 0, 20, 69),
        )):
            pid = team + str(i)
            players.append(dict(team=team, player_id=pid, player_name=pid, position=position,
                                pass_yards_median=passed, receiving_yards_median=received,
                                rush_yards_median=rushed))
            joint_players[pid] = {}
            for stat, value in (("passing_yards", passed), ("receiving_yards", received), ("rushing_yards", rushed)):
                joint_players[pid][stat] = np.array([value-1, value, value+1])
                arrays[team, pid, position, stat] = np.array([value+10, value, value+20])
    teams = pd.DataFrame({f"{side}_{stat}": [v, v, v] for side in ("home", "away")
                          for stat, v in (("points", 24), ("passing_yards", 250), ("rushing_yards", 100))})
    official = dict(players=players)
    panel = panel_players(official, "SF", "LV")
    assert len(panel) == 8
    assert [p["stat"] for p in panel[:4]] == ["passing_yards", "receiving_yards", "receiving_yards", "rushing_yards"]
    assert panel[3]["player_id"] == "LV3"
    result = select(dict(draws=teams, player_arrays=arrays), official,
                    dict(teams=teams, players=joint_players), "SF", "LV")
    assert result["index"] == 1
    assert result["distance"] == 0
    assert not result["omitted"]
    assert len(result["features"]) == 16
    for p in panel:
        assert any(f["feature"] == p["player_name"]+" "+p["stat"] for f in result["features"])
