"""Display-only prop rankings and kickoff-version accounting; never runs inference."""
from datetime import datetime, timezone
import pandas as pd
from src.simlab_leans import probability, implied, number
from src.td_scorers import rank as td_rank

ROLE_RULE = "Starter = projected snap share ≥60% or depth-chart starter."


def role(player):
    snap = number(player.get("projected_snap_share"))
    depth = number(player.get("depth_rank"))
    if player.get("depth_chart_starter") is True or depth == 1 or (snap is not None and snap >= .6):
        return "Starter"
    return "Backup" if snap is not None or depth is not None else "Unknown"


def rank(game, result, quotes, *, include_subthreshold=False):
    people = {str(p["player_id"]):p for p in result.get("players",[])}
    latest = {}
    for quote in sorted(quotes,key=lambda q:str(q.get("timestamp",""))):
        latest[(str(quote["player_id"]),quote["stat"],quote["book"])] = quote
    rows = []
    for quote in latest.values():
        dist = result.get("lean_distributions",{}).get("players",{}).get(str(quote["player_id"]),{}).get(quote["stat"])
        if not dist or quote.get("under_price") is None:
            continue
        over, under = implied(quote["over_price"]), implied(quote["under_price"])
        push = 1-probability(dist,quote["line"],"Over")-probability(dist,quote["line"],"Under")
        for side, market, price in (("over",over/(over+under),quote["over_price"]),
                                    ("under",under/(over+under),quote["under_price"])):
            prob=probability(dist,quote["line"],side.title())
            edge=(prob/(1-push) if push<1 else 0)-market
            profit=price/100 if price>0 else 100/-price
            rows.append(dict(quote,side=side,price=price,probability=prob,probability_edge=edge,
                             ev=prob*profit-(1-prob-push),qualified=edge+1e-12>=.05,
                             strength="Strong" if edge>=.15 else "Lean" if edge>=.10 else "Slight"))
    rows.extend(td_rank(result,quotes))
    best={}
    for row in sorted(rows,key=lambda r:(r.get("ev") or 0),reverse=True):
        key=(str(row["player_id"]),row["stat"],row["side"])
        if include_subthreshold:
            key=(*key,row.get("book"),row.get("line"))
        if not include_subthreshold and not row.get("qualified"):
            continue
        if key in best:
            continue
        person=people.get(str(row["player_id"]),{})
        team=person.get("team",row.get("team"))
        kickoff=game.get("kickoff") or game.get("kickoff_utc")
        if not kickoff:
            from src.prediction_log import kickoff_time
            kickoff=kickoff_time(game)
        best[key]=dict(row,game_id=game["game_id"],season=int(game["season"]),week=int(game["week"]),
            player_name=person.get("player_name",row.get("player_name")),team=team,
            home_team=game["home_team"],away_team=game["away_team"],
            opponent=game["away_team"] if team==game["home_team"] else game["home_team"],
            kickoff=str(kickoff) if kickoff else None,position=person.get("position"),
            role=role(person),status="open",tier="Unlocked",
            probability_edge=row.get("probability_edge",row.get("edge")),
            strength=row.get("strength","Strong" if (row.get("edge") or 0)>=.15 else "Lean" if (row.get("edge") or 0)>=.10 else "Slight"))
    return list(best.values())


def played_teams(finals):
    """Teams whose final player stats have arrived (rows saved before this field have none)."""
    return {f.get("team") for f in finals.values() if isinstance(f,dict) and f.get("team")}


def settle(rows, finals, game):
    """Reuse existing TD grading and numeric over/under settlement, at saved price."""
    output=[]
    for saved in rows:
        row=dict(saved,result="",units=None,risk=None)
        over=number(game.get("home_score")) is not None and number(game.get("away_score")) is not None
        if over:
            row["status"]="final"
        if row.get("category") or row["stat"] in ("anytime_td","first_td","last_td","two_plus_td"):
            from src.td_settlement import grade
            category=row.get("category",row["stat"])
            row.update(grade(game,dict(row,category=category)))
            scored=number((finals.get(str(row["player_id"])) or {}).get("touchdowns"))
            if not row["result"] and over and scored is not None and category in ("anytime_td","two_plus_td"):
                # The play-by-play file is only rebuilt once a week. Until then his own
                # stat line settles it, the way props settle: ESPN's box score minutes
                # after the game, nflverse a few hours later. A player with no stat
                # line stays pending; only the play-by-play and snaps can void him.
                row["result"]="W" if scored>=(2 if category=="two_plus_td" else 1) else "L"
                row["settlement_note"]="Graded from his final stat line"
        else:
            stats=finals.get(str(row["player_id"]))
            actual=number((stats or {}).get(row["stat"]))
            if actual is not None:
                diff=actual-row["line"]
                row["result"]="P" if diff==0 else "W" if (diff>0)==(row["side"]=="over") else "L"
            elif stats is None and row.get("status")=="final" and row.get("team") in played_teams(finals):
                # The game is final and his team's stats are in, but he has no
                # stat line: he did not play. Like a sportsbook, no action.
                row["result"]="V"
                row["settlement_note"]="Did not play: no action"
        price=number(row.get("price"))
        if row["result"] in ("W","L","P","V") and price is not None:
            row["risk"]=0 if row["result"]=="V" else 1
            row["units"]=(price/100 if price>0 else 100/-price) if row["result"]=="W" else -1 if row["result"]=="L" else 0
            row["status"]="final"
        output.append(row)
    return output


def summarize(rows):
    w=sum(r.get("result")=="W" for r in rows);l=sum(r.get("result")=="L" for r in rows)
    p=sum(r.get("result")=="P" for r in rows)
    settled=[r for r in rows if r.get("units") is not None and r.get("risk") is not None]
    risk=sum(r["risk"] for r in settled);units=sum(r["units"] for r in settled)
    return dict(w=w,l=l,p=p,pending=sum(not r.get("result") for r in rows),
        hit_rate=w/(w+l) if w+l else None,units=units if settled else None,
        roi=units/risk if risk else None)


def segments(rows):
    definitions=[("Starters",lambda r:r.get("role")=="Starter"),("Backups",lambda r:r.get("role")=="Backup"),
        ("Overs",lambda r:r.get("side")=="over"),("Unders",lambda r:r.get("side")=="under"),
        ("Receiving",lambda r:r.get("stat") in ("receiving_yards","receptions")),
        ("Rushing",lambda r:r.get("stat") in ("rushing_yards","rushing_attempts")),
        ("Passing",lambda r:r.get("stat") in ("passing_yards","passing_attempts","completions","interceptions","passing_tds")),
        ("TDs",lambda r:r.get("stat") in ("anytime_td","first_td","last_td","two_plus_td")),
        ("Combos",lambda r:r.get("stat") in ("rush_rec_yards","pass_rush_yards")),
        ("Unknown role",lambda r:r.get("role") not in ("Starter","Backup"))]
    return [dict(label=label,**summarize([r for r in rows if predicate(r)])) for label,predicate in definitions]
