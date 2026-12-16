"""The week in progress still gets current coverage profiles after its first game is played."""
import pandas as pd
from src.engine_audit import latest_complete_week


def schedule(rows):
    return pd.DataFrame([dict(week=w, game_type="REG", home_score=h, away_score=a) for w, h, a in rows])


def test_week_in_progress_is_not_complete():
    # Week 10: Thursday game final, the rest unplayed. Week 9 is the last complete week.
    s = schedule([(9, 20, 17), (9, 31, 3), (10, 21, 24), (10, None, None), (10, None, None)])
    assert latest_complete_week(s) == 9


def test_complete_once_every_game_has_a_score_and_empty_schedule_is_zero():
    assert latest_complete_week(schedule([(9, 20, 17), (10, 21, 24), (10, 13, 10)])) == 10
    assert latest_complete_week(schedule([(1, None, None)])) == 0
    assert latest_complete_week(pd.DataFrame()) == 0
    # Postseason rows never count.
    s = schedule([(9, 20, 17)])
    s = pd.concat([s, pd.DataFrame([dict(week=19, game_type="WC", home_score=1, away_score=0)])], ignore_index=True)
    assert latest_complete_week(s) == 9
