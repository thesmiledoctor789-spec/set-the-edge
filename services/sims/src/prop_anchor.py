"""Player numbers lean on the market's team scoring.

The game model's own score is what the picks are made from, and that does not
change. But when the model and the market disagree on how many points a team
scores, the market has been much closer: over 1,736 walk-forward games
(2019-2026) only about a seventh of the model's gap showed up on the field.
Player props and TD chances built on the model's score inherit that gap for
every player on the team. So the player step runs on the same simulated games,
re-drawn so each team's average points sit at the market's number plus a small
part (`WEIGHT`) of the model's disagreement. Yards, plays and touchdowns move
with the points because whole simulated games are re-drawn, not edited.
"""
import os
from contextvars import ContextVar

import numpy as np

# Share of the model's disagreement with the market that player numbers keep. 0 = market team scoring,
# 1 = the model's own (the behaviour before this file). PROP_MARKET_WEIGHT=off turns the anchor off.
_SETTING = os.getenv("PROP_MARKET_WEIGHT", "0.15").strip().lower()
ENABLED = _SETTING not in ("off", "1", "1.0")
WEIGHT = 0.15 if not ENABLED else min(1., max(0., float(_SETTING)))
MIN_EFFECTIVE_DRAWS = 1500
LIVE = "live"
# "live": a new sim anchors to the current market. A dict: a saved sim replays with the anchor it was
# made with. None: a sim saved before the anchor existed replays without one.
SAVED = ContextVar("prop_anchor_saved", default=LIVE)


def targets(draws, spread, total, weight=None, weather=None):
    """Each team's anchored average points, or None when there is no usable market.

    `weather` is this game's src/weather_effects result. In a weather game none of the model's
    disagreement is kept (the market has the forecast; the model's gap there is mostly weather it
    cannot see), and in rain both teams sit a little under the market, which has run high in rain.
    """
    weight = WEIGHT if weight is None else weight
    weather = weather or {}
    if weather.get("weather_game"):
        weight = 0.
    try:
        spread, total = float(spread), float(total)
    except (TypeError, ValueError):
        return None
    if not (np.isfinite(spread) and np.isfinite(total)) or total <= 0:
        return None
    model = dict(home=float(draws.home_points.mean()), away=float(draws.away_points.mean()))
    market = dict(home=(total + spread) / 2, away=(total - spread) / 2)  # spread is the home team's expected margin
    shift = float(weather.get("market_total") or 0.)
    if shift:
        factor = max(0., total + shift) / total
        market = {side: points * factor for side, points in market.items()}
    return dict(spread=spread, total=total, weight=weight, model=model, market=market, weather_shift=shift,
                home=market["home"] + weight * (model["home"] - market["home"]),
                away=market["away"] + weight * (model["away"] - market["away"]))


def redraw(draws, anchor, seed):
    """The same simulated games, drawn again with odds that put each team's average points on target."""
    points = np.column_stack([draws.home_points.to_numpy(float), draws.away_points.to_numpy(float)])
    centre, scale = points.mean(axis=0), np.maximum(points.std(axis=0), 1e-9)
    z = (points - centre) / scale
    want = (np.array([anchor["home"], anchor["away"]]) - centre) / scale
    for _ in range(8):  # back off toward the model if the market is too far for the draws to reach
        theta, weights = np.zeros(2), np.full(len(z), 1 / len(z))
        for _ in range(50):
            mean = weights @ z
            if np.abs(mean - want).max() < 1e-6:
                break
            cov = (z * weights[:, None]).T @ z - np.outer(mean, mean)
            theta = theta + np.linalg.solve(cov + 1e-9 * np.eye(2), want - mean)
            logw = z @ theta
            weights = np.exp(logw - logw.max())
            weights /= weights.sum()
        if 1 / np.square(weights).sum() >= MIN_EFFECTIVE_DRAWS:
            break
        want = want / 2
    rng = np.random.default_rng(seed)
    picked = np.sort(rng.choice(len(z), size=len(z), replace=True, p=weights))
    result = draws.iloc[picked].reset_index(drop=True)
    if "simulation" in result:
        result["simulation"] = np.arange(len(result), dtype=result["simulation"].dtype)
    return result


def apply(draws, spread, total, seed, weather=None):
    """(draws for the player step, what was done). Unchanged draws and None when no anchor applies."""
    saved = SAVED.get()
    if saved is None or (saved == LIVE and not ENABLED):
        return draws, None
    anchor = targets(draws, spread, total, weather=weather) if saved == LIVE else dict(saved)
    if anchor is None:
        return draws, None
    result = redraw(draws, anchor, seed)
    anchor["reached"] = dict(home=float(result.home_points.mean()), away=float(result.away_points.mean()))
    return result, anchor
