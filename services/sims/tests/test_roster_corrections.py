from types import SimpleNamespace

import pandas as pd

from src.roster_corrections import apply_bundle
from src.qb_exit import backup_index


def test_johnson_is_available_arizona_backup_without_changing_history_or_starter():
    roster = pd.DataFrame([
        dict(season=2026, week=9, player_id="00-0026300", player_name="Josh Johnson",
             team="CIN", position="QB", unit="QB", status="DEV"),
        dict(season=2026, week=9, player_id="starter", player_name="Starter",
             team="ARI", position="QB", unit="QB", status="ACT"),
    ])
    depth = pd.DataFrame([dict(season=2026, week=9, gsis_id="00-0026300",
                               team_code="CIN", club_code="CIN", depth_team=3)])
    players = SimpleNamespace(rosters=roster.copy(), depth=depth, _depth_cache={})
    layer = SimpleNamespace(rosters=roster.copy(), cache={})
    b = dict(season=2026, week=10, published_at="2026-11-11T00:00:00+00:00",
             players=players, effects=SimpleNamespace(layer=layer))
    apply_bundle(b)
    apply_bundle(b)  # Repeated preparation must not duplicate the player.
    for owner in (players, layer):
        pd.testing.assert_frame_equal(
            owner.rosters.loc[owner.rosters.week.eq(9), roster.columns].reset_index(drop=True), roster)
        current = owner.rosters.loc[owner.rosters.week.eq(10)]
        assert current.loc[current.player_id.eq("00-0026300"), "team"].tolist() == ["ARI"]
        assert current.loc[current.player_id.eq("00-0026300"), "status"].tolist() == ["ACT"]
        assert current.loc[current.player_id.eq("starter"), "team"].tolist() == ["ARI"]
    qbs = players.rosters.loc[players.rosters.week.eq(10) & players.rosters.team.eq("ARI")].copy()
    qbs["is_starting_qb"] = qbs.player_id.eq("starter")
    qbs["is_out"], qbs["attempts"], qbs["depth_rank"] = False, 0, 2
    assert qbs.loc[backup_index(qbs), "player_name"] == "Josh Johnson"
    assert players.depth.loc[players.depth.gsis_id.eq("00-0026300"), "depth_team"].tolist() == [2]


def test_past_week_is_not_retrofitted():
    bundle = dict(season=2026, week=9)
    assert apply_bundle(bundle) == bundle
