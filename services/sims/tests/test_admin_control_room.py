from types import SimpleNamespace
import pytest
from src.workflow_plan import game_stages, CT
from src.workflow_settings import validate
from src.admin_checklist import review_flags, player_availability, qb_failure_fixes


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


def test_review_flags_do_not_request_review_without_changes():
    a={"inputs":{"qbs":{"BAL":"QB"},"players":[]},"market":{"spread":-3,"total":44},
       "leans":[{"market":"Spread","side":"home"}]}
    assert review_flags(a,a)==[]
    b={**a,"market":{"spread":-4.5,"total":44},"leans":[{"market":"Spread","side":"away"}]}
    assert review_flags(a,b)==["Market spread moved at least 1.5 points","Spread lean flipped"]
    assert review_flags(None,b)==[]


def test_schedule_rejects_nonfinite_or_unknown():
    for value in ({"game_day_hours":float("nan")},{"game_day_hours":True},{"fake":1}):
        with pytest.raises(ValueError):
            validate(value)


def test_availability_summary_is_unknown_not_a_player_list():
    initial = {"availability": [{"team": "SEA", "player_id": "qb", "is_out": False}]}
    for malformed in ({"units": []}, "unknown", ["SEA"], [{"team": "SEA"}]):
        assert player_availability(malformed) is None
        assert review_flags(initial, {"availability": malformed}) == [
            "Availability comparison unavailable — review injury inputs"]
    assert player_availability([]) == []
    assert review_flags(initial, initial) == []
    changed = {"availability": [{"team": "SEA", "player_id": "qb", "is_out": True}]}
    assert review_flags(initial, changed) == ["Injury availability changed"]


def test_failed_qb_final_is_actionable_even_if_dismissed():
    job = {"status": "failed", "dismissed_at": "2026-11-08",
           "error": "SEA: assumed QB Sam Darnold unavailable/not uniquely on roster; review QB override."}
    assert qb_failure_fixes(job, {"ARI", "SEA"}) == [
        "Set SEA starting QB, then run Final again"]
    assert qb_failure_fixes({**job, "status": "done"}, {"ARI", "SEA"}) == []
    assert qb_failure_fixes(job, {"BAL", "JAX"}) == []
    assert qb_failure_fixes({"status": "failed", "error": "DB unavailable"}, {"SEA"}) == []
