"""Pure presentation helpers retained independently of the retired UI."""
import re
import pandas as pd


def spread(home, away, margin):
    if margin is None or pd.isna(margin):
        return "-"
    if abs(float(margin)) < .05:
        return "PK"
    return f"{home if float(margin) > 0 else away} -{abs(float(margin)):.1f}"


def parse_spread(value, home, away):
    text = value.strip().upper()
    if not text:
        return None
    if text == "PK":
        return 0.
    match = re.fullmatch(r"([A-Z]{2,3})\s+-([0-9]+(?:\.[0-9]+)?)", text)
    if not match or match[1] not in (home, away):
        raise ValueError(f"Use {home} -3.5, {away} -3.5 or PK.")
    return float(match[2]) * (1 if match[1] == home else -1)
