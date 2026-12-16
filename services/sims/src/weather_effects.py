"""Rain, snow and wind in the sim.

The game model reads temperature, wind and the roof. It has never read rain, and the player step read
no weather at all. Measured on every regular-season game 2016-2026 (`scripts/review_weather.py`):

- Rain games (136, outdoors) finished 4.4 points under the closing total and 6.5 under this model's
  total. Model Overs in rain went 21-33; Unders 26-6 (87 walk-forward games, 2019 on).
- With the market's own team points held fixed, a team in rain still threw 1.1 fewer passes, completed
  3.5 points of percentage fewer, gained 27 fewer passing yards, threw 0.30 fewer passing TDs and ran
  1.3 more times. Snow and wind above 10 mph move the same numbers (below).
- Snow games (22) were not lower scoring than the line, so snow moves the pass/run mix and not points.

Those are games where it did rain; a forecast is less certain, so only `SCALE` (half) of each measured
effect is used, times how wet the forecast is. Only the four inference weather inputs are read
(temperature, wind, precipitation, roof), so a manual edit in admin drives the same maths.
"""
import os
from contextvars import ContextVar

import numpy as np

_SETTING = os.getenv("WEATHER_EFFECTS", "0.5").strip().lower()
ENABLED = _SETTING not in ("off", "0", "0.0")
SCALE = 0.5 if not ENABLED else min(1., max(0., float(_SETTING)))

FULL_RAIN_MM = 0.4       # average mm an hour over the game at which rain counts in full
SNOW_AT_F = 32.          # precipitation at or below this is snow
CALM_MPH = 10.           # wind effects start above this
MAX_WIND_OVER = 15.      # and stop growing at 25 mph
WEATHER_GAME_WET = 0.5   # a "weather game": at least half-wet, or wind of 15+
WEATHER_GAME_WIND = 15.

# Measured, before SCALE. Points per game; team stats per team.
RAIN_MODEL_TOTAL = -6.5      # actual minus this model's total in rain
RAIN_MARKET_TOTAL = -4.4     # actual minus the closing total in rain
# Passing TDs fell 0.30 in rain; the lower team points above already take most of that, so less is moved here.
RAIN = dict(pass_attempts=-1.15, rush_attempts=1.27, passing_yards=-27.1, passing_tds=-.12)
SNOW = dict(pass_attempts=-4.0, rush_attempts=1.9, passing_yards=-40.6, rushing_yards=17.3)
WIND = dict(pass_attempts=-.085, passing_yards=-2.0, passing_tds=-.0145)   # per mph above CALM_MPH
CATCH = dict(rain=-.054, snow=-.076, wind=-.0027)   # relative change in completion rate
FLOORS = dict(pass_attempts=12., rush_attempts=8., passing_yards=60., rushing_yards=20., passing_tds=.2)

LIVE = "live"
# "live": a new sim reads its own weather inputs. A dict: a saved sim replays with the effects it was
# made with. None: a sim saved before this file existed replays without any.
SAVED = ContextVar("weather_effects_saved", default=LIVE)
# Multiplier on every catch chance while a team's players are being handed their numbers.
CATCH_RATE = ContextVar("weather_catch_rate", default=1.)


def _number(value):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return 0.
    return value if np.isfinite(value) else 0.


def conditions(weather):
    """How wet and windy the inputs are. Indoors is always dry and calm."""
    weather = weather or {}
    if weather.get("roof") in ("dome", "closed"):
        return dict(rain=0., snow=0., wind_over=0., weather_game=False)
    wet = min(1., max(0., _number(weather.get("precipitation")) / FULL_RAIN_MM))
    snowing = weather.get("temperature") is not None and _number(weather.get("temperature")) <= SNOW_AT_F
    wind = _number(weather.get("wind"))
    return dict(rain=0. if snowing else wet, snow=wet if snowing else 0.,
                wind_over=min(MAX_WIND_OVER, max(0., wind - CALM_MPH)),
                weather_game=bool(wet >= WEATHER_GAME_WET or wind >= WEATHER_GAME_WIND))


def is_weather_game(weather):
    return conditions(weather)["weather_game"]


def compute(weather):
    """Every shift this game gets, or None when the weather is ordinary."""
    c = conditions(weather)
    if not (c["rain"] or c["snow"] or c["wind_over"] or c["weather_game"]):
        return None
    stats = {}
    for table, amount in ((RAIN, c["rain"]), (SNOW, c["snow"]), (WIND, c["wind_over"])):
        for stat, value in table.items():
            stats[stat] = stats.get(stat, 0.) + SCALE * amount * value
    catch = 1 + SCALE * (c["rain"] * CATCH["rain"] + c["snow"] * CATCH["snow"] + c["wind_over"] * CATCH["wind"])
    return dict(**c, scale=SCALE, model_total=SCALE * c["rain"] * RAIN_MODEL_TOTAL,
                market_total=SCALE * c["rain"] * RAIN_MARKET_TOTAL,
                stats={k: v for k, v in stats.items() if v}, catch_rate=catch)


def current(weather):
    saved = SAVED.get()
    if saved is None or (saved == LIVE and not ENABLED):
        return None
    return compute(weather) if saved == LIVE else dict(saved)


def adjust_projection(prediction, effects):
    """The model's own score, lowered for rain. Both teams give up the same share of their points."""
    shift = (effects or {}).get("model_total", 0.)
    if not shift:
        return prediction
    result = prediction.copy()
    for i, row in result.iterrows():
        total = float(row.projected_total)
        if total <= 0:
            continue
        factor = max(0., total + shift) / total
        home, away = float(row.projected_home_score) * factor, float(row.projected_away_score) * factor
        result.loc[i, ["projected_margin", "projected_total", "projected_home_score", "projected_away_score"]] = [
            home - away, home + away, home, away]
    return result


def adjust_stats(stat_rows, effects):
    """Each team's expected passes, runs and yards, moved before the games are drawn."""
    stats = (effects or {}).get("stats") or {}
    if not stats:
        return stat_rows
    result = stat_rows.copy()
    for stat, shift in stats.items():
        column = "predicted_" + stat
        if column not in result:
            continue
        before = result[column].astype(float)
        # Never push a team below a floor it was already above; a team already under it is left alone.
        result[column] = np.where(before + shift < FLOORS[stat], np.minimum(before, FLOORS[stat]), before + shift)
    return result
