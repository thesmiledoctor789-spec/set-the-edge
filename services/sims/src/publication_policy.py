"""Pure publication policy. No model fitting, inference, lock writes or I/O.

A contract retains its grading entry until an authorized side change. Current
quotes/projections are separate. Existing publications are never edited.
"""
import copy
import math
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

CT = ZoneInfo("America/Chicago")


def number(v):
    try:
        x = float(v)
        return x if math.isfinite(x) else None
    except (ValueError, TypeError):
        return None


def instant(v):
    return datetime.fromisoformat(str(v).replace("Z", "+00:00"))


def release_at(kickoff):
    """Tuesday preceding the NFL slate; Monday belongs to the prior Tuesday."""
    local = instant(kickoff).astimezone(CT)
    day = local.date() - timedelta(days=(local.weekday()-1) % 7)
    return datetime.combine(day, time(8), CT).astimezone(timezone.utc)


# Sims that carry late news: an automatic news re-sim, or one the owner started.
LATE_STAGES = ("news", "admin")


def freeze_at(payload, config):
    """When this publication stops changing.

    Scheduled updates and line moves stop `freeze_hours` before kickoff. A news
    re-sim (inactives and weather arrive inside that window) and a re-run the
    owner starts may publish until `news_cutoff_minutes` before kickoff.
    """
    kickoff = instant(payload["kickoff"])
    normal = kickoff - timedelta(hours=config.get("freeze_hours", 2))
    if payload.get("source_stage") in LATE_STAGES:
        return max(normal, kickoff - timedelta(minutes=config.get("news_cutoff_minutes", 20)))
    return normal


def news_cutoff_at(kickoff, config):
    """The last moment a news re-sim may start or publish for this kickoff."""
    return freeze_at(dict(kickoff=kickoff, source_stage="news"), config)


def implied(price):
    x = number(price)
    if x is None or abs(x) < 100:
        return None
    return -x/(100-x) if x < 0 else 100/(100+x)


def market_probability(line, sigma=None):
    retained = number(line.get("market_home_probability"))
    if retained is not None:
        return retained, line.get("probability_source", "De-vigged moneyline")
    hp, ap = implied(line.get("home_moneyline")), implied(line.get("away_moneyline"))
    if hp is not None and ap is not None:
        return hp/(hp+ap), "De-vigged moneyline"
    m, sd = number(line.get("spread")), number(sigma)
    if m is not None and sd is not None and sd > 0:
        return .5*(1+math.erf(m/(sd*math.sqrt(2)))), "Spread-implied estimate"
    return None, "Market probability unavailable"


WINNER_LEAN, WINNER_STRONG = 60, 70  # sim win %, as shown on the card


def winner_tag(probability):
    """Winner confidence from the sim's win % for the picked side alone.

    The market price plays no part. The whole percent shown on the card is
    compared, so a pick displayed as 70% is never tagged Lean.
    """
    p = number(probability)
    if p is None:
        return "close"
    shown = int(p*100+.5)
    return "strong" if shown >= WINNER_STRONG else "lean" if shown >= WINNER_LEAN else "close"


def material_changes(old, new, config):
    a, b = old.get("conditions", {}), new.get("conditions", {})
    reasons = []
    qa, qb = a.get("qbs", {}), b.get("qbs", {})
    if any(qa.get(t) and qb.get(t) and qa[t] != qb[t] for t in qa.keys() & qb.keys()):
        reasons.append("Starting quarterback changed")
    # Unknown indices never stand in for zero missing starters.
    ua, ub = a.get("unit_indices", {}), b.get("unit_indices", {})
    if any(number(ua[k]) is not None and number(ub[k]) is not None and
           abs(float(ub[k])-float(ua[k])) >= config.get("availability_change", .15)
           for k in ua.keys() & ub.keys()):
        reasons.append("Material starter availability change")
    wa, wb = a.get("weather", {}), b.get("weather", {})
    if wa.get("roof") and wb.get("roof") and wa["roof"] != wb["roof"]:
        reasons.append("Roof changed")
    x, y = number(wa.get("wind")), number(wb.get("wind"))
    if x is not None and y is not None and abs(x-y) >= config.get("wind_change_mph", 5):
        reasons.append("Material wind change")
    from src.weather_effects import is_weather_game
    if wa.get("roof") and wb.get("roof") and is_weather_game(wa) != is_weather_game(wb):
        reasons.append("Rain or wind forecast changed")
    return reasons


def label(market, side, line):
    if market == "winner":
        return side
    if market == "total":
        return f"{side} {line:g}" if line is not None else "Stored pick unavailable"
    return f"{side} {line:+g}" if line is not None else "Stored pick unavailable"


def selections(p, *, retained=False, as_of=None):
    s, q = p.get("summary", {}), p.get("published_line", {})
    m, t, spread, total = map(number, (s.get("projected_margin"), s.get("projected_total"), q.get("spread"), q.get("total")))
    prob = number(s.get("win_probability_home"))
    home, away = p["home_team"], p["away_team"]
    saved = p.get("published_pick") or p.get("locked_pick") or p.get("grade") or {}
    side = home if m is not None and spread is not None and m >= spread else away
    handicap = (-spread if side == home else spread) if spread is not None else None
    direction = "Over" if t is not None and total is not None and t >= total else "Under"
    winner = home if (prob is not None and prob >= .5) or (prob is None and (m or 0) >= 0) else away
    if retained:
        side = saved.get("ats_pick_team") or str(saved.get("ats_pick", "")).split(" ")[0] or None
        handicap = number(saved.get("ats_handicap"))
        if handicap is None and saved.get("ats_pick"):
            handicap = number(saved["ats_pick"].split()[-1].replace("PK", "0"))
        ou = str(saved.get("ou_pick", "")).split()
        direction, total = (ou[0], number(ou[-1])) if ou else (None, None)
        winner = saved.get("winner_pick") or winner
    choices = {
        "spread": dict(side=side, line=handicap, price=saved.get("ats_price") if retained else q.get("home_price" if side == home else "away_price")),
        "total": dict(side=direction, line=total, price=saved.get("ou_price") if retained else q.get("over_price" if direction == "Over" else "under_price")),
        "winner": dict(side=winner, line=None, price=q.get("home_win_price" if winner == home else "away_win_price", q.get("home_moneyline" if winner == home else "away_moneyline"))),
    }
    if not retained:
        from src.market_quality import quote_check
        for market, key in (("spread", "home" if side == home else "away"),
                            ("total", direction.lower())):
            best = q.get("best_available", {}).get(key)
            if not best:
                continue
            quote = dict(best, number=best.get("line"), market="spreads" if market == "spread" else "totals")
            ok, _, age = quote_check(quote, choices[market]["line"],
                                     as_of or p.get("published_at") or datetime.now(timezone.utc))
            if ok and best.get("book"):
                choices[market].update(line=best["line"], price=best.get("price"), book=best["book"],
                    quote_age_minutes=age, source_updated_at=best["source_updated_at"],
                    quoted_at=best.get("quoted_at"), consensus_line=best.get("consensus_line"))
    return choices


def transition(candidate, previous, now, config):
    """Return a new version, or None at/after freeze. Never mutate arguments."""
    if now >= freeze_at(candidate, config):
        return None
    p = copy.deepcopy(candidate)
    if previous and previous.get("first_line"):
        p["first_line"] = copy.deepcopy(previous["first_line"])
    if any(number(p.get("summary",{}).get(k)) is None for k in ("projected_margin","projected_total","win_probability_home")) or any(number(p.get("published_line",{}).get(k)) is None for k in ("spread","total")):
        raise ValueError("Publication needs a completed simulation and captured spread/total lines.")
    choices = selections(p, retained=not previous and bool(p.get("locked_pick") or p.get("grade")), as_of=now)
    old_contract = (previous or {}).get("pick_contract", {})
    old_choices = selections(previous, retained=True) if previous and not old_contract else {}
    reasons = material_changes(previous, p, config) if previous else []
    s, q = p.get("summary", {}), p.get("published_line", {})
    mp, _ = market_probability(q, p.get("margin_sigma"))
    edges = {
        "spread": (number(s.get("projected_margin")), number(q.get("spread"))),
        "total": (number(s.get("projected_total")), number(q.get("total"))),
        "winner": (number(s.get("win_probability_home")), mp),
    }
    thresholds = {"spread": config.get("spread_flip_points", 1.5), "total": config.get("total_flip_points", 2), "winner": config.get("winner_flip_probability", .06)}
    contracts = {}
    for market, choice in choices.items():
        prior = copy.deepcopy(old_contract.get(market) or old_choices.get(market))
        if prior and prior.get("side"):
            prior.setdefault("entered_at", previous.get("published_at"))
            prior.setdefault("first", {**prior})
            x, y = edges[market]
            changed = choice["side"] != prior["side"]
            if config.get("follow_model", True):
                # The pick is always the side the current model has against the
                # current line. No news or minimum edge is needed to change it.
                authorized = changed and (market == "winner" or (x is not None and y is not None))
            else:
                authorized = changed and bool(reasons) and x is not None and y is not None and abs(x-y) >= thresholds[market]
                # The candidate must favor its proposed team versus the moneyline too.
                if market == "winner" and authorized:
                    authorized = (x-y > 0) == (choice["side"] == p["home_team"])
            if authorized:
                contracts[market] = dict(choice, entered_at=now.isoformat(), first=prior["first"],
                    changed_at=now.isoformat(), was=label(market, prior["side"], prior.get("line")), triggers=reasons)
            else:
                contracts[market] = prior
        else:
            entry = dict(choice, entered_at=now.isoformat())
            contracts[market] = dict(entry, first=copy.deepcopy(entry))
    p.update(pick_contract=contracts, publication_policy=17, published_at=now.isoformat(),
             public_week_at=release_at(p["kickoff"]).isoformat(), freeze_at=freeze_at(p,config).isoformat(),
             change_triggers=reasons)
    sp, ou, win = (contracts[k] for k in ("spread", "total", "winner"))
    p["published_pick"] = dict(ats_pick=label("spread",sp["side"],sp["line"]), ats_pick_team=sp["side"],
        ats_handicap=sp["line"], ats_price=sp["price"], ou_pick=label("total",ou["side"],ou["line"]),
        ou_price=ou["price"], winner_pick=win["side"])
    return p
