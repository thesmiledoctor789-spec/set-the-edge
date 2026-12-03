import pandas as pd
from src.pbp_sim.availability_sensitivity import partition


def test_unknown_and_missing_are_excluded_not_imputed():
    frame=pd.DataFrame([
        dict(game_id="a",cohort="2025",availability_status="Unknown: past-only scenarios"),
        dict(game_id="b",cohort="2025",availability_status="Known: archived pregame report"),
        dict(game_id="c",cohort="2026",availability_status=None)])
    kept,counts=partition(frame)
    assert kept.game_id.tolist()==["b"]
    assert counts.excluded_unknown.sum()==2
    assert counts.retained_games.sum()==1
    assert frame.iloc[0].availability_status.startswith("Unknown")


def test_all_unknown_leaves_no_estimable_games():
    frame=pd.DataFrame([dict(game_id="a",cohort="2025",availability_status="Unknown")])
    kept,counts=partition(frame)
    assert kept.empty
    assert counts.retained_games.sum()==0
