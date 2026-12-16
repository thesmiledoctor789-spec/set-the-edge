"""Rain, snow and wind in the sim (src/weather_effects.py)."""
import numpy as np
import pandas as pd
import pytest

from src import prop_anchor, weather_effects as wx
from src.player_usage import retained_usage

RAIN = dict(temperature=45., wind=12., precipitation=.8, roof="outdoors")
DRY = dict(temperature=60., wind=4., precipitation=0., roof="outdoors")


def test_ordinary_and_indoor_games_are_untouched():
    assert wx.compute(DRY) is None
    assert wx.compute({**RAIN, "roof": "dome"}) is None and wx.compute({**RAIN, "roof": "closed"}) is None
    assert not wx.is_weather_game(DRY) and wx.is_weather_game(RAIN)
    assert wx.is_weather_game({**DRY, "wind": 15.}) and not wx.is_weather_game({**DRY, "wind": 14.})


def test_rain_takes_half_of_what_was_measured_and_light_rain_less():
    full, light = wx.compute(RAIN), wx.compute({**RAIN, "precipitation": .1, "wind": 0.})
    assert full["rain"] == 1 and full["snow"] == 0 and full["scale"] == .5
    assert full["model_total"] == pytest.approx(-3.25) and full["market_total"] == pytest.approx(-2.2)
    assert light["rain"] == pytest.approx(.25) and light["model_total"] == pytest.approx(-3.25 / 4)
    assert not light["weather_game"]
    assert full["stats"]["pass_attempts"] < 0 < full["stats"]["rush_attempts"]
    assert .95 < full["catch_rate"] < 1


def test_snow_moves_the_mix_but_not_the_points():
    snow = wx.compute({**RAIN, "temperature": 28.})
    assert snow["snow"] == 1 and snow["rain"] == 0 and snow["model_total"] == 0 and snow["market_total"] == 0
    assert snow["stats"]["rushing_yards"] > 0 > snow["stats"]["passing_yards"]


def test_wind_alone_trims_the_passing_game_and_stops_growing_at_25():
    windy, gale = wx.compute({**DRY, "wind": 20.}), wx.compute({**DRY, "wind": 40.})
    assert windy["model_total"] == 0 and windy["stats"]["passing_yards"] == pytest.approx(-10.)
    assert gale["stats"]["passing_yards"] == pytest.approx(-15.)


def test_projection_and_team_stats_move():
    prediction = pd.DataFrame([dict(projected_margin=6., projected_total=46., projected_home_score=26.,
                                    projected_away_score=20.)])
    effects = wx.compute(RAIN)
    moved = wx.adjust_projection(prediction, effects).iloc[0]
    assert moved.projected_total == pytest.approx(42.75)
    assert moved.projected_home_score / moved.projected_away_score == pytest.approx(26 / 20)
    assert wx.adjust_projection(prediction, None) is prediction
    rows = pd.DataFrame(dict(side=["home", "away"], predicted_pass_attempts=[34., 11.],
                             predicted_rush_attempts=[26., 27.], predicted_passing_yards=[240., 230.]))
    stats = wx.adjust_stats(rows, effects)
    assert stats.predicted_pass_attempts.tolist() == pytest.approx([34 + effects["stats"]["pass_attempts"], 11.])
    assert (stats.predicted_rush_attempts > rows.predicted_rush_attempts).all()
    assert (stats.predicted_passing_yards < rows.predicted_passing_yards).all()


def games(n=10000):
    rng = np.random.default_rng(1)
    h, a = rng.normal(26, 9.5, n).round().clip(0), rng.normal(16, 9.5, n).round().clip(0)
    return pd.DataFrame(dict(simulation=np.arange(n, dtype=np.int32), home_points=h, away_points=a))


def test_weather_games_sit_on_the_market_and_rain_a_little_under_it():
    draws = games()
    usual = prop_anchor.targets(draws, 3.5, 40.5)
    assert usual["home"] > 22 and usual["weather_shift"] == 0
    rain = prop_anchor.targets(draws, 3.5, 40.5, weather=wx.compute(RAIN))
    assert rain["weight"] == 0 and rain["home"] + rain["away"] == pytest.approx(40.5 - 2.2)
    assert rain["home"] / rain["away"] == pytest.approx(22 / 18.5)
    wind = prop_anchor.targets(draws, 3.5, 40.5, weather=wx.compute({**DRY, "wind": 18.}))
    assert wind["weight"] == 0 and (wind["home"], wind["away"]) == (22., 18.5)


def test_old_sims_replay_without_it_and_new_ones_with_what_they_saved():
    saved = wx.compute(RAIN)
    with retained_usage({"player_usage_policy": "situational-usage-v1.4"}):
        assert wx.current(RAIN) is None
    with retained_usage({"player_usage_policy": "situational-usage-v1.4", "weather_effects": saved}):
        assert wx.current(DRY) == saved
    assert wx.current(DRY) is None and wx.current(RAIN) == saved


def test_forecast_reads_the_whole_game(monkeypatch):
    from src.weather import forecast
    monkeypatch.setattr("src.weather._hourly", lambda *args: {
        "time": [f"2026-12-06T{h:02d}:00" for h in range(17, 24)],
        "temperature_2m": [40.] * 7, "wind_speed_10m": [6., 10., 14., 18., 22., 30., 30.],
        "wind_gusts_10m": [12., 20., 25., 31., 35., 40., 40.], "precipitation": [0., 0., .4, .8, 1.2, 5., 5.],
        "precipitation_probability": [20., 40., 80., 95., 90., 10., 10.], "snowfall": [0.] * 7})
    weather = forecast(dict(home_team="CLE", roof="outdoors", temp=None, wind=None,
                            gameday="2026-12-06", gametime="13:00"))   # 18:00 UTC
    assert weather["wind"] == 16 and weather["kickoff_wind"] == 10 and weather["peak_wind"] == 22
    assert weather["peak_gust"] == 35 and weather["precipitation"] == .6
    assert weather["precipitation_probability"] == 95 and weather["forecast_hours"] == 4
    assert wx.compute(weather)["rain"] == 1


def test_weather_status_change_is_a_material_change():
    from src.publication_policy import material_changes
    old, new = dict(conditions=dict(weather=DRY)), dict(conditions=dict(weather=RAIN))
    assert "Rain or wind forecast changed" in material_changes(old, new, {})
    assert "Material wind change" in material_changes(old, new, {})          # 4 to 12 mph, now a 5 mph trigger
    assert material_changes(old, old, {}) == []
