"""Pure private shadow calculations. No model fitting or official pick writes."""
from __future__ import annotations

import numpy as np
import pandas as pd
from src.simlab_record import number
from src.simlab_leans import empirical, implied, probability

STAT_LABELS = {
    "passing_yards": "Pass Yards", "rushing_yards": "Rush Yards",
    "receiving_yards": "Receiving Yards", "receptions": "Receptions",
    "carries": "Carries", "targets": "Targets", "completions": "Completions",
    "passing_tds": "Pass TDs", "rushing_tds": "Rush TDs",
    "receiving_tds": "Receiving TDs", "anytime_td": "Anytime TD",
}


def devig(a, b):
    if number(a) is None or number(b) is None:
        return None
    pa, pb = implied(a), implied(b)
    return pa/(pa+pb)


def market_snapshot(quotes, consensus, at):
    """Use paired same-book quotes, never synthetic opposite prices."""
    frame = pd.DataFrame(quotes)
    line = {"spread": number(consensus.get("consensus_spread")),
            "total": number(consensus.get("consensus_total")),
            "quoted_at": consensus.get("odds_pull_timestamp")}
    for key in ("home_price", "away_price", "over_price", "under_price",
                "ml_home_price", "ml_away_price", "market_home_win_probability"):
        line[key] = None
    if frame.empty:
        return line
    frame["_at"] = pd.to_datetime(frame.pulled_at, utc=True, errors="coerce")
    frame = frame.loc[frame._at.le(pd.Timestamp(at)) & frame._at.notna()]
    if not frame.empty:
        # A fresh snapshot must not silently acquire stale books from prior pulls.
        frame = frame.loc[frame._at.eq(frame.groupby("market")["_at"].transform("max"))]
        for kind, key in (("spreads", "spread"), ("totals", "total"), ("h2h", "moneyline")):
            part = frame.loc[frame.market.eq(kind)]
            line[key+"_quote_at"] = part._at.max().isoformat() if len(part) else None
    prices = {k: [] for k in line if k.endswith("_price")}
    pairs = []
    for (book, kind), data in frame.groupby(["book", "market"]):
        latest = data.loc[data._at.eq(data._at.max())]
        paired = {r["side"]: r for r in latest.to_dict("records")}
        if kind == "h2h" and {"home", "away"} <= paired.keys():
            h, a = paired["home"], paired["away"]
            p = devig(h["price"], a["price"])
            if p is not None:
                pairs.append(p)
                prices["ml_home_price"].append(float(h["price"]))
                prices["ml_away_price"].append(float(a["price"]))
        elif kind == "spreads" and line["spread"] is not None:
            for side, expected in (("home", -line["spread"]), ("away", line["spread"])):
                row = paired.get(side)
                if row and number(row.get("number")) == expected:
                    prices[side+"_price"].append(float(row["price"]))
        elif kind == "totals" and line["total"] is not None:
            for side in ("over", "under"):
                row = paired.get(side)
                if row and number(row.get("number")) == line["total"]:
                    prices[side+"_price"].append(float(row["price"]))
    # Keep an actually captured valid American price. Numeric averaging across
    # -100/+100 can otherwise fabricate an invalid zero-price "consensus".
    line.update({k: sorted(v, key=implied)[(len(v)-1)//2] if v else None for k, v in prices.items()})
    line["market_home_win_probability"] = float(np.median(pairs)) if pairs else None
    line["price_source"] = "Captured price at lower median implied probability; ML de-vigged per paired book"
    return line


def forecast(margin, total, win, distributions, market, home, away):
    """Spread lines are home-margin thresholds, not signed home handicaps."""
    result = dict(margin=float(margin), total_mean=float(total), home_win_probability=float(win),
                  straight_up=home if win > .5 else away if win < .5 else None)
    for key, value, line, yes, no in (
        ("spread", margin, market.get("spread"), home, away),
        ("total", total, market.get("total"), "Over", "Under"),
    ):
        edge = None if line is None else float(value-line)
        side = yes if edge is not None and edge > 0 else no if edge is not None and edge < 0 else None
        p = None if line is None else probability(distributions.get(key), line, "Over")
        pu = None if line is None else probability(distributions.get(key), line, "Under")
        prefix = "home" if side == home else "away" if side == away else str(side).lower()
        price = number(market.get(prefix+"_price"))
        result[key] = dict(side=side, line=line, edge=None if edge is None else abs(edge),
                           home_or_over_probability=p, under_or_away_probability=pu,
                           probability=p if side == yes else pu if side == no else None,
                           price=price if price is not None else -110, default_price=price is None)
    market_p = market.get("market_home_win_probability")
    edge = None if market_p is None else (win-market_p)*100
    side = home if edge is not None and edge > 0 else away if edge is not None and edge < 0 else None
    price = market.get("ml_home_price" if side == home else "ml_away_price") if side else None
    result["moneyline"] = dict(side=side, price=price, line=None,
        edge=None if edge is None else abs(edge), probability=win if side == home else 1-win if side else None)
    return result


def build(batch, official, market, home, away, version, *, seed):
    draws = batch["draws"]
    margin, total = draws.home_points-draws.away_points, draws.home_points+draws.away_points
    distributions = dict(spread=empirical(margin), total=empirical(total))
    win = float((margin > 0).mean() + .5*(margin == 0).mean())
    shadow = forecast(margin.mean(), total.mean(), win, distributions, market, home, away)
    d = official["lean_distributions"]
    summary = official["summary"]
    team = forecast(summary["projected_margin"], summary["projected_total"],
                    summary["win_probability_home"], d, market, home, away)
    # Mixture probabilities describe the average forecast distribution; headline
    # margin/total and home-win probability are explicit arithmetic averages.
    mixture = {}
    for key in ("spread", "total"):
        def normalized(dist):
            return {v: c/sum(dist["counts"]) for v, c in zip(dist["values"], dist["counts"])}
        a, b = normalized(distributions[key]), normalized(d[key])
        values = sorted(a.keys() | b.keys())
        mixture[key] = dict(values=values, counts=[(a.get(v, 0)+b.get(v, 0))/2 for v in values])
    blend = forecast((shadow["margin"]+team["margin"])/2, (shadow["total_mean"]+team["total_mean"])/2,
                     (win+team["home_win_probability"])/2, mixture, market, home, away)
    players = {}
    for (team_name, pid, role, stat), values in batch["player_arrays"].items():
        players.setdefault(str(pid), {})[stat] = empirical(values)
    for (team_name, pid, stat), values in batch.get("touchdown_arrays", {}).items():
        players.setdefault(str(pid), {})[stat] = empirical(values)
    return dict(engine_version=version, official_version=official["model_version"],
                bundle_id=official["bundle_id"], official_simmed_at=official["simmed_at"],
                seed=seed, sims=len(draws), raw=True, anchored=False, home=home, away=away,
                market=market, forecasts={"Shadow PBP": shadow, "Team Model": team, "Blend": blend},
                players=players, official_players=d.get("players", {}))


def prop_forecast(distribution, line, over_price, under_price):
    if not distribution:
        return dict(status="Unavailable: no distribution in the frozen layer", side=None,
                    over_probability=None, under_probability=None, probability=None, edge=None, price=None)
    over = probability(distribution, line, "Over")
    under = probability(distribution, line, "Under")
    if under_price is None:
        # Anytime TD is commonly Yes-only. Compare only the offered side with
        # its break-even price, explicitly not a fabricated paired de-vig.
        edge = (over-implied(over_price))*100
        return dict(status="Recorded: Yes-only price (not de-vigged)", side="Over" if edge > 1e-9 else None,
                    over_probability=over, under_probability=under, push_probability=max(0., 1-over-under),
                    probability=over, edge=max(0., edge), price=over_price if edge > 1e-9 else None)
    # Compare conditional non-push probabilities with de-vigged two-way prices.
    p = over/(over+under) if over+under else .5
    market_p = devig(over_price, under_price)
    edge = (p-market_p)*100
    side = "Over" if edge > 1e-9 else "Under" if edge < -1e-9 else None
    return dict(status="Recorded", side=side, over_probability=over, under_probability=under,
                push_probability=max(0., 1-over-under), probability=over if side == "Over" else under if side else None,
                edge=abs(edge), price=over_price if side == "Over" else under_price if side else None)


def grade(side, price, actual, line, *, home=None, away=None, market="spread"):
    if side is None or actual is None or price is None:
        return dict(result="Pending" if actual is None else "No bet", units=None)
    difference = actual-(line or 0)
    positive = side in ("Over", home)
    delta = difference if positive else -difference
    outcome = "W" if delta > 1e-9 else "L" if delta < -1e-9 else "P"
    units = (price/100 if price > 0 else 100/-price) if outcome == "W" else -1. if outcome == "L" else 0.
    return dict(result=outcome, units=units)


def clv(pick, market, entry, closing, home):
    if not closing or not pick.get("side"):
        return None
    if market == "moneyline":
        a, b = entry.get("market_home_win_probability"), closing.get("market_home_win_probability")
        return None if a is None or b is None else (b-a)*100*(1 if pick["side"] == home else -1)
    a, b = pick.get("line"), closing.get(market)
    if a is None or b is None:
        return None
    return (b-a)*(1 if pick["side"] in (home, "Over") else -1)
