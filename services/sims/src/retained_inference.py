"""Replay saved official forecasts from their retained availability inputs."""
import copy
import math


class RetainedAvailability:
    """Reuse captured unit indices, not today's recomputed source expectations."""
    def __init__(self, source, official, season, week):
        self.source = source
        self.period = (season, week)
        self.units = {}
        for row in official["availability"]["units"]:
            value = row["missing_index"]
            if value is None or not math.isfinite(value):
                raise ValueError("Retained availability is Unknown: " + row["team"] + " " + row["unit"])
            self.units.setdefault(row["team"], {})[row["unit"]] = value
        from src.availability import MODEL_UNITS
        for team, values in self.units.items():
            missing = set(MODEL_UNITS) - values.keys()
            if missing:
                raise ValueError("Retained availability missing for " + team + ": " + ", ".join(sorted(missing)))

    def __getattr__(self, name):
        return getattr(self.source, name)

    def indices(self, season, week, team, **kwargs):
        result = self.source.indices(season, week, team, **kwargs)
        if (season, week) == self.period and not kwargs.get("historical", True):
            if team not in self.units:
                raise ValueError("Missing retained availability for " + team)
            result.update(self.units[team])
        return result


def retained_bundle(bundle, official):
    """Shallow isolate inference adapters; never change the model bundle or fits."""
    result = dict(bundle)
    layer = RetainedAvailability(bundle["effects"].layer, official, bundle["season"], bundle["week"])
    result["effects"] = copy.copy(bundle["effects"])
    result["effects"].layer = layer
    result["efficiency"] = copy.copy(bundle["efficiency"])
    result["efficiency"].availability_layer = layer
    if bundle["efficiency"].cb_effects is not None:
        result["efficiency"].cb_effects = copy.copy(bundle["efficiency"].cb_effects)
        result["efficiency"].cb_effects.layer = layer
    return result
