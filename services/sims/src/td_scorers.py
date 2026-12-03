"""Separate TD probabilities and market leans; never use replay scorers as picks."""
import os
import numpy as np
import pandas as pd

CATEGORIES = ("anytime_td", "two_plus_td", "first_td", "last_td")
LABELS = dict(anytime_td="Anytime TD", two_plus_td="2+ TDs",
              first_td="First TD", last_td="Last TD")


def official_probabilities(players, draws):
    rows = []
    n = 0
    for p in players:
        values = draws.get(str(p["player_id"]), {}).get("anytime_td")
        if values is None:
            continue
        values = np.asarray(values)
        n = len(values)
        for category, count in (("anytime_td", 1), ("two_plus_td", 2)):
            rows.append(dict(player_id=str(p["player_id"]), player_name=p["player_name"],
                             team=p["team"], category=category,
                             probability=float(np.mean(values >= count))))
    return dict(probabilities=rows, simulations=n, engine_version=None, other={},
                basis="Anytime/2+ use official rushing + receiving TD draws. First/last await ordered engine sims.")


def ordered_probabilities(official, order, home, away, version):
    """Ordered engine team/situation frequencies × personal matching TD roles."""
    from src.situational_usage import SITUATIONS
    output = {**official["td_scorers"], "probabilities":
              [r for r in official["td_scorers"]["probabilities"] if r["category"] in CATEGORIES[:2]],
              "engine_version":version, "other":{},
              "basis":"Anytime/2+: official TD draws. First/last: ordered engine team/situation frequency × personal TD role; Other includes no TD and unresolved/DST outcomes."}
    for which in ("first", "last"):
        category = which+"_td"
        side, situation, passing = order[which]
        n = len(side)
        totals = {}
        other = float(np.mean(side < 0))
        for team_index, team in enumerate((home, away)):
            active = [p for p in official["players"] if p["team"] == team and not p.get("is_out")]
            for s, key in enumerate((*SITUATIONS,"overall")):
                for pass_td in (0, 1):
                    frequency = float(np.mean((side == team_index) & (situation == s) & (passing == pass_td)))
                    if not frequency:
                        continue
                    field = (("target_share" if pass_td else "carry_share") if key=="overall"
                             else key+("_targets_share" if pass_td else "_carries_share"))
                    weights = np.array([max(0., float(p.get(field, 0.))) for p in active])
                    if not weights.sum():
                        other += frequency
                        continue
                    for p, share in zip(active, weights/weights.sum()):
                        pid = str(p["player_id"])
                        totals[pid] = totals.get(pid, 0.)+frequency*share
        identities = {str(p["player_id"]):p for p in official["players"]}
        for pid, probability in totals.items():
            p = identities[pid]
            output["probabilities"].append(dict(player_id=pid,player_name=p["player_name"],
                team=p["team"],category=category,probability=probability))
        output["other"][category] = other
        if not np.isclose(sum(totals.values())+other, 1., atol=1e-10):
            raise ValueError("TD outcome probabilities do not sum to one")
    return output


def rank(result, quotes):
    from src.simlab_leans import implied
    probabilities = {(r["player_id"],r["category"]):r for r in result.get("td_scorers",{}).get("probabilities",[])}
    latest = {}
    for q in sorted(quotes, key=lambda q:str(q.get("timestamp",""))):
        if q.get("stat") in CATEGORIES:
            latest[(str(q["player_id"]),q["stat"],q["book"])] = q
    ranked = []
    min_ev = float(os.getenv("TD_LEAN_MIN_EV", ".05"))
    min_probability = float(os.getenv("TD_LEAN_MIN_PROBABILITY", ".05"))
    for (pid, category, book), q in latest.items():
        prediction = probabilities.get((pid,category))
        if not prediction:
            continue
        price = q["over_price"]
        raw = implied(price)
        opposite = q.get("under_price")
        fair = raw/(raw+implied(opposite)) if opposite is not None else None
        probability = prediction["probability"]
        profit = price/100 if price > 0 else 100/-price
        ev = probability*profit-(1-probability)
        ranked.append(dict(**prediction, book=book, price=price, implied_probability=raw,
            market_probability=fair, edge=probability-(fair if fair is not None else raw),
            ev=ev, qualified=ev >= min_ev and probability >= min_probability,
            source=q.get("source","API"), timestamp=q.get("timestamp"), label="Lotto",
            market="TD scorers",pick=prediction["player_name"]+" "+LABELS[category],
            stat=category, side="over",line=q.get("line",.5), sim_timestamp=result.get("simmed_at"),
            line_timestamp=q.get("timestamp")))
    return sorted(ranked, key=lambda r:(-r["ev"],-r["probability"],r["player_id"],r["book"]))


def top(rows):
    chosen = {}
    for row in rows:
        if row.get("qualified"):
            chosen.setdefault(row["category"],row)
    return list(chosen.values())


def settle(lean, pbp, *, participated=None):
    """Rush/receiving/return scorer, not passing QB; PAT/2PT and nullified plays excluded."""
    if pbp is None or pbp.empty or participated is None:
        return dict(result="",units=None,settlement_note="Pending complete PBP and participation evidence")
    pid = str(lean["player_id"])
    if pid not in participated:
        return dict(result="V",units=0.,settlement_note="Did not participate")
    if not {"touchdown","td_player_id","two_point_attempt","play_type","play_id"} <= set(pbp):
        return dict(result="",units=None,settlement_note="Pending scorer identity / play evidence")
    td = pbp.loc[pbp.touchdown.eq(1) & pbp.two_point_attempt.ne(1) &
                 pbp.play_type.ne("no_play")].sort_values("play_id")
    if td.td_player_id.isna().any():
        return dict(result="",units=None,settlement_note="Unresolved TD scorer; review required")
    scorers = td.td_player_id.astype(str).tolist()
    category = lean["category"]
    won = (scorers.count(pid) >= (2 if category == "two_plus_td" else 1)
           if category in CATEGORIES[:2] else
           bool(scorers) and scorers[0 if category == "first_td" else -1] == pid)
    price = lean["price"]
    return dict(result="W" if won else "L", units=(price/100 if price>0 else 100/-price) if won else -1.,
                settlement_note="Scorer credited in official PBP; conversions excluded")


def record_summary(rows):
    result, calibration = [], []
    for category in CATEGORIES:
        part = [r for r in rows if r.get("category") == category]
        settled = [r for r in part if r.get("result") in ("W","L")]
        result.append(dict(category=category,wins=sum(r.get("result")=="W" for r in part),
            losses=sum(r.get("result")=="L" for r in part),voids=sum(r.get("result")=="V" for r in part),
            pending=sum(not r.get("result") for r in part),
            units=sum(r.get("units") or 0 for r in part),
            brier_score=float(np.mean([(r["probability"]-(r["result"]=="W"))**2 for r in settled])) if settled else None))
        for bin_id in range(10):
            bucket = [r for r in settled if min(int(r["probability"]*10),9)==bin_id]
            if bucket:
                calibration.append(dict(category=category,bin=f"{bin_id*10}–{(bin_id+1)*10}%",
                    count=len(bucket),predicted=float(np.mean([r["probability"] for r in bucket])),
                    observed=float(np.mean([r["result"]=="W" for r in bucket]))))
    return dict(rows=result,calibration=calibration)
