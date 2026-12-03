"""Kickoff-specific Open-Meteo inputs; no new weather coefficients or effects."""
from __future__ import annotations

import json
import time
from functools import lru_cache
from urllib.parse import urlencode
from urllib.request import urlopen

import pandas as pd

# Home stadium coordinates, with explicit overrides for neutral-site fixtures.
COORDINATES = {
    "ARI": (33.528, -112.263), "ATL": (33.755, -84.401), "BAL": (39.278, -76.623),
    "BUF": (42.774, -78.787), "CAR": (35.226, -80.853), "CHI": (41.862, -87.617),
    "CIN": (39.095, -84.516), "CLE": (41.506, -81.700), "DAL": (32.748, -97.093),
    "DEN": (39.744, -105.020), "DET": (42.340, -83.046), "GB": (44.501, -88.062),
    "HOU": (29.684, -95.410), "IND": (39.760, -86.164), "JAX": (30.324, -81.638),
    "KC": (39.049, -94.484), "LA": (33.953, -118.339), "LAC": (33.953, -118.339),
    "LV": (36.090, -115.183), "MIA": (25.958, -80.239), "MIN": (44.974, -93.258),
    "NE": (42.091, -71.264), "NO": (29.951, -90.081), "NYG": (40.813, -74.074),
    "NYJ": (40.813, -74.074), "PHI": (39.901, -75.168), "PIT": (40.447, -80.016),
    "SEA": (47.595, -122.332), "SF": (37.403, -121.970), "TB": (27.976, -82.503),
    "TEN": (36.166, -86.771), "WAS": (38.908, -76.865),
}
NEUTRAL_STADIUMS = {
    "wembley": (51.556, -.279), "tottenham": (51.604, -.067),
    "allianz": (48.219, 11.625), "deutsche bank": (50.068, 8.645),
    "olympiastadion": (52.515, 13.239), "santiago bernab": (40.453, -3.689),
    "croke": (53.360, -6.251), "corinthians": (-23.545, -46.474),
    "azteca": (19.303, -99.150),
}


def coordinates(game):
    stadium = str(game.get("stadium", "")).lower()
    for name, coords in NEUTRAL_STADIUMS.items():
        if name in stadium:
            return coords
    if str(game.get("location", "")).lower() == "neutral":
        raise ValueError("Neutral stadium coordinates are not registered; set weather manually")
    return COORDINATES[game["home_team"]]


def stadium_profile(game, schedules=None):
    """Physical roof class from nflverse stadium history, not a future roof guess."""
    roofs = {str(game.get("roof", ""))}
    if schedules is not None:
        same = schedules.loc[schedules.stadium.eq(game.get("stadium"))]
        roofs |= set(same.roof.dropna().astype(str))
    kind = ("retractable" if roofs & {"closed", "open"} else
            "dome" if "dome" in roofs else "outdoor" if "outdoors" in roofs else None)
    if kind is None:
        raise ValueError(f"Roof metadata unavailable for {game.get('stadium')}")
    return {**dict(game), "roof_type": kind,
            "roof": {"retractable": "closed", "dome": "dome", "outdoor": "outdoors"}[kind]}


def defaults(game):
    roof = game.get("roof")
    roof = roof if roof in ("dome", "closed", "open", "outdoors") else "outdoors"
    temp, wind = game.get("temp"), game.get("wind")
    return dict(temperature=70. if pd.isna(temp) else float(temp),
                wind=0. if pd.isna(wind) else float(wind), precipitation=0., roof=roof,
                precipitation_probability=None, roof_type=game.get("roof_type", roof),
                source="Cached schedule; forecast not loaded")


@lru_cache(maxsize=128)
def _hourly(lat, lon, cache_hour):
    query = urlencode(dict(latitude=lat, longitude=lon,
                           hourly="temperature_2m,wind_speed_10m,precipitation,precipitation_probability",
                           temperature_unit="fahrenheit", wind_speed_unit="mph",
                           timezone="UTC", forecast_days=16))
    with urlopen("https://api.open-meteo.com/v1/forecast?" + query, timeout=12) as response:
        return json.load(response)["hourly"]


def forecast(game):
    from src.prediction_log import kickoff_time
    lat, lon = coordinates(game)
    kickoff = kickoff_time(pd.Series(game))
    data = _hourly(lat, lon, int(time.time() // 1800))
    times = pd.to_datetime(data["time"], utc=True)
    if kickoff < times.min() or kickoff >= times.max() + pd.Timedelta(hours=1):
        raise ValueError("Kickoff is outside Open-Meteo's forecast range; enter weather manually")
    index = int(abs(times-pd.Timestamp(kickoff)).argmin())
    temperature, wind = float(data["temperature_2m"][index]), float(data["wind_speed_10m"][index])
    roof = defaults(game)["roof"]
    indoor = roof in ("dome", "closed")
    return dict(temperature=70. if indoor else temperature, wind=0. if indoor else wind,
                precipitation=0. if indoor else float(data["precipitation"][index]),
                precipitation_probability=float(data["precipitation_probability"][index]),
                outside_temperature=temperature, outside_wind=wind,
                roof=roof, roof_type=game.get("roof_type", roof),
                forecast_hour=times[index].isoformat(), latitude=lat, longitude=lon,
                source=f"Open-Meteo kickoff forecast{' · Indoor model inputs' if indoor else ''}")


def kickoff_weather(game, schedules=None):
    try:
        game = stadium_profile(game, schedules)
        from src.prediction_log import kickoff_time
        kickoff = kickoff_time(pd.Series(game))
        if kickoff is None or pd.Timestamp(kickoff) < pd.Timestamp.now(tz="UTC"):
            raise ValueError("Live forecast cannot reconstruct past game weather")
        return forecast(game)
    except Exception:
        result = defaults({**game, "temp": None, "wind": None})
        from src.prediction_log import kickoff_time
        try:
            kickoff = kickoff_time(pd.Series(game))
        except (ValueError, TypeError):
            kickoff = None
        past = kickoff is not None and pd.Timestamp(kickoff) < pd.Timestamp.now(tz="UTC")
        result["source"] = ("Forecast unavailable · Game has started; neutral weather fallback" if past else
                            "Forecast unavailable · Using neutral weather; review or enter manually")
        return result
