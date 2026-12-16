from types import SimpleNamespace
import pytest
from src.workflow_plan import game_stages, CT
from src.workflow_settings import validate


@pytest.mark.parametrize("date,time,expected", [
    ("2026-11-05","20:15","2026-11-04 18:00"),
    ("2026-11-08","13:00","2026-11-07 18:00"),
    ("2026-11-09","20:15","2026-11-08 18:00")])
def test_sim_day(date,time,expected):
    g=SimpleNamespace(gameday=date,gametime=time)
    assert game_stages(g)["final"].astimezone(CT).strftime("%Y-%m-%d %H:%M")==expected


def test_early_game_gets_night_before_kit():
    g=SimpleNamespace(gameday="2026-11-08",gametime="09:30")
    stages=game_stages(g)
    assert stages["game_day"].astimezone(CT).strftime("%Y-%m-%d %H:%M")=="2026-11-07 20:00"
    assert stages["final"] < stages["game_day"]
    with pytest.raises(ValueError):
        game_stages(g, {"early_kit_time":"17:00"})


def test_schedule_rejects_nonfinite_or_unknown():
    for value in ({"game_day_hours":float("nan")},{"game_day_hours":True},{"fake":1}):
        with pytest.raises(ValueError):
            validate(value)
