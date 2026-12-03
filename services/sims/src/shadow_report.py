"""Private derived grading. Evidence and official records are never updated."""
from __future__ import annotations

from datetime import datetime, timezone
import pandas as pd
from src.shadow_picks import clv, grade, market_snapshot, number


def select_runs(rows, latest=False):
    selected = {}
    for row in sorted(rows, key=lambda r: (r["recorded_at"], r["id"])):
        if row["kind"] == "final" and row["game_id"] not in selected:
            selected[row["game_id"]] = row
        elif latest and row["game_id"] in selected:
            selected[row["game_id"]] = row
    return list(selected.values())


def closing_market(bundle, game, quotes, now=None):
    from src.simlab_market_data import timeline, history
    from src.prediction_log import kickoff_time
    ko = kickoff_time(game)
    if ko is None or pd.Timestamp(now or datetime.now(timezone.utc)) < pd.Timestamp(ko):
        return None
    points = timeline(history(bundle, quotes), game)
    line = {"consensus_spread": None, "consensus_total": None}
    for point in points:
        for key in ("spread", "total"):
            if point.get(key) is not None:
                line["consensus_"+key] = point[key]
    eligible = [r for r in quotes if r["game_id"] == game.game_id and pd.Timestamp(r["pulled_at"]) < pd.Timestamp(ko)]
    result = market_snapshot(eligible, line, pd.Timestamp(ko)-pd.Timedelta(microseconds=1))
    result["basis"] = "Last observed pre-kickoff consensus; unavailable markets remain missing"
    return result


def game_grades(rows, schedules, closings):
    bets, errors = [], []
    games = schedules.set_index("game_id")
    for row in rows:
        gid = row["game_id"]
        data = row["payload"]
        g = games.loc[gid] if gid in games.index else {}
        home, away = number(g.get("home_score")), number(g.get("away_score"))
        actual_margin = None if home is None or away is None else home-away
        actual_total = None if home is None or away is None else home+away
        for track, forecast in data["forecasts"].items():
            su = forecast["straight_up"]
            winner = data["home"] if actual_margin is not None and actual_margin > 0 else data["away"]
            errors.append(dict(track=track, game_id=gid, week=row["week"],
                margin_error=None if actual_margin is None else abs(forecast["margin"]-actual_margin),
                total_error=None if actual_total is None else abs(forecast["total_mean"]-actual_total),
                su_correct=None if actual_margin in (None, 0) or not su else int(su == winner)))
            for market in ("spread", "total", "moneyline"):
                pick = forecast[market]
                actual = actual_total if market == "total" else actual_margin
                outcome = grade(pick["side"], pick["price"], actual, pick.get("line"),
                                home=data["home"], away=data["away"], market=market)
                side, line = pick["side"], pick.get("line")
                if side is None:
                    label = "No bet"
                elif market == "spread":
                    handicap = -line if side == data["home"] else line
                    label = f"{side} {handicap:+.1f}" if handicap else f"{side} PK"
                elif market == "total":
                    label = f"{side} {line:.1f}"
                else:
                    label = f"{side} {pick['price']:+g}" if pick.get("price") is not None else side
                bets.append(dict(track=track, week=row["week"], game_id=gid, market=market,
                    pick=label, side=pick["side"], line=pick.get("line"), price=pick["price"],
                    probability=pick.get("probability"), edge=pick.get("edge"), **outcome,
                    clv=clv(pick, market, data["market"], closings.get(gid), data["home"]),
                    recorded_at=row["recorded_at"], source=row["kind"]))
    return pd.DataFrame(bets), pd.DataFrame(errors)


def prop_grades(props, actuals, finals):
    rows = []
    for prop in props:
        data = prop["payload"]
        actual = actuals.get((prop["week"], data["player_id"]), {}).get(data["stat"]) if prop["game_id"] in finals else None
        for track, forecast in data["forecasts"].items():
            p = forecast.get("probability")
            push = forecast.get("push_probability", 0)
            outcome = (dict(result="Unavailable", units=None) if forecast["status"].startswith("Unavailable")
                       else grade(forecast.get("side"), forecast.get("price"), actual, data["line"], market="prop"))
            rows.append(dict(track=track, game_id=prop["game_id"], week=prop["week"], stat=data["stat"],
                source=data.get("source", "Manual"), quote_type=data.get("quote_type", "Book"),
                player=data["player_name"], line=data["line"], book=data["book"], actual=actual,
                side=forecast.get("side"), edge=forecast.get("edge"), price=forecast.get("price"),
                probability=None if p is None or push == 1 else p/(1-push),
                **outcome,
                status=forecast["status"], entered_at=prop["entered_at"],
                edge_band=("Unavailable" if forecast.get("edge") is None else
                           "<2 pp" if forecast["edge"] < 2 else "2–5 pp" if forecast["edge"] < 5 else
                           "5–10 pp" if forecast["edge"] < 10 else "10+ pp")))
    return pd.DataFrame(rows)


def summary(frame, groups=("track", "market")):
    result = []
    if frame.empty:
        return pd.DataFrame()
    for group, rows in frame.groupby(list(groups), dropna=False):
        if not isinstance(group, tuple):
            group = (group,)
        settled = rows.loc[rows.result.isin(["W", "L", "P"])]
        counts = settled.result.value_counts()
        stake = len(settled)
        units = float(settled.units.sum()) if stake else None
        result.append(dict(zip(groups, group), record=f"{counts.get('W',0)}-{counts.get('L',0)}-{counts.get('P',0)}",
            bets=stake, pending=int(rows.result.eq("Pending").sum()),
            units=units, roi=None if not stake else units/stake,
            clv=number(rows.clv.mean()) if "clv" in rows else None,
            clv_games=int(rows.clv.notna().sum()) if "clv" in rows else 0))
    return pd.DataFrame(result)


def calibration(frame):
    rows = []
    if frame.empty:
        return pd.DataFrame()
    settled = frame.loc[frame.result.isin(["W", "L"]) & frame.probability.notna()].copy()
    settled["bin"] = pd.cut(settled.probability, [0,.1,.2,.3,.4,.5,.6,.7,.8,.9,1],
                             include_lowest=True)
    for (track, bucket), group in settled.groupby(["track", "bin"], observed=True):
        rows.append(dict(Track=track, Probability_Bin=str(bucket), Bets=len(group),
                         Predicted=group.probability.mean(), Hit_Rate=group.result.eq("W").mean()))
    return pd.DataFrame(rows)
