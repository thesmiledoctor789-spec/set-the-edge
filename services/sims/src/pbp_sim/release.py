"""Explicit authorized engine revision; the original frozen manifest is immutable."""
ENGINE_VERSION = "pbp-situational-v1.1"
# Trace-only special-teams/timeout observation; same-seed parity is tested.
APPROVED_CORE_SHA256 = "822edc0c828228c7effedea7ed04a9a759df9df35635b98b43f4272452238743"
BASE_PARAMETER_SHA256 = "0e2c333df3261989a249730a1bf538878010f6c56b1a6bdb24af74e244af1e10"


def engine_version():
    return ENGINE_VERSION + "+" + APPROVED_CORE_SHA256[:12]
