"""Games the NFL moved after nflverse's schedule was built use the books' kickoff."""
import pandas as pd

from src import kickoff_corrections as kc
from src.prediction_log import kickoff_time


def week11():
    return pd.DataFrame([
        dict(game_id="2026_11_JAX_NYG", gameday="2026-11-22", gametime="13:00", home_team="NYG", away_team="JAX"),
        dict(game_id="2026_11_PIT_PHI", gameday="2026-11-22", gametime="16:25", home_team="PHI", away_team="PIT"),
        dict(game_id="2026_11_MIN_SF", gameday="2026-11-22", gametime="20:20", home_team="SF", away_team="MIN")])


def test_week_11_swap_is_found_and_applied():
    games = week11()
    rows = [dict(game_id="2026_11_JAX_NYG", commence_time="2026-11-22T21:25:00+00:00"),
            dict(game_id="2026_11_PIT_PHI", commence_time="2026-11-22T18:00:00+00:00"),
            dict(game_id="2026_11_MIN_SF", commence_time="2026-11-23T01:20:00+00:00")]
    found = kc.from_rows(rows, games)
    assert set(found) == {"2026_11_JAX_NYG", "2026_11_PIT_PHI"}  # SNF did not move
    kc.apply_frame(games, {k: pd.Timestamp(v) for k, v in found.items()})
    assert list(games.gametime) == ["16:25", "13:00", "20:20"]
    assert kickoff_time(games.iloc[0]).isoformat() == "2026-11-22T21:25:00+00:00"
    assert kickoff_time(games.iloc[1]).isoformat() == "2026-11-22T18:00:00+00:00"


def test_small_or_huge_differences_are_not_moves():
    games = week11()
    rows = [dict(game_id="2026_11_JAX_NYG", commence_time="2026-11-22T18:10:00+00:00"),
            dict(game_id="2026_11_PIT_PHI", commence_time="2026-12-06T21:25:00+00:00")]
    assert kc.from_rows(rows, games) == {}


def test_no_database_means_no_corrections(monkeypatch):
    def broken():
        raise KeyError("DATABASE_URL")
    monkeypatch.setattr("src.simlab_store.connect", broken)
    kc._cache.clear()
    bundle = dict(season=2031, fixtures=week11(), schedules=week11())
    assert kc.apply_bundle(bundle)["fixtures"].gametime.tolist() == ["13:00", "16:25", "20:20"]
