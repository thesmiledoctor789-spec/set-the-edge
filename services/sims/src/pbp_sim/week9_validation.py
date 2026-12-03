"""Private bounded Week 9 anchoring and instrumented demonstration."""
import json
import numpy as np
import pandas as pd
from src import config
from src.pbp_sim import strength,personnel,training,context_sources
from src.pbp_sim.actual_validation import OUT,decorate
from src.pbp_sim.anchoring import anchor
from src.pbp_sim.core import simulate
from src.engine_coverage import narrow_pbp


def actual_realism():
    rows=[]
    for year in (2023,2024,2025):
        p=narrow_pbp(year,["game_id","season_type","posteam","play_type","qb_dropback",
            "qb_scramble","sack","punt_attempt","field_goal_attempt","field_goal_result",
            "kick_distance","down","interception","fumble_lost","pass_touchdown","rush_touchdown",
            "drive","total_home_score","total_away_score","two_point_attempt"])
        # Conversion attempts are not official offensive plays/attempts.
        p=p.loc[p.season_type.eq("REG")&p.play_type.ne("no_play")&
                p.two_point_attempt.ne(1)]
        schedules=pd.read_parquet(config.RAW_DIR/f"schedules_{year}.parquet").set_index("game_id")
        for (game,team),g in p.groupby(["game_id","posteam"]):
            live=g.play_type.isin(["pass","run","qb_kneel","qb_spike"])
            row=dict(game_id=game,season=year,team=team,plays=int(live.sum()),dropbacks=g.qb_dropback.sum(),
                sacks=g.sack.sum(),scrambles=g.qb_scramble.sum(),punts=g.punt_attempt.sum(),
                fg_attempts=g.field_goal_attempt.sum(),fg_makes=g.field_goal_result.eq("made").sum(),
                fourth_attempts=(live&g.down.eq(4)).sum(),turnovers=g.interception.sum()+g.fumble_lost.sum(),
                drives=g.drive.nunique(),touchdowns=g.pass_touchdown.sum()+g.rush_touchdown.sum())
            final=schedules.loc[game]
            margin=abs(final.home_score-final.away_score)
            for n in (3,7,10):row[f"margin_{n}"]=float(margin==n)
            for label,lo,hi in (("under30",0,30),("30_39",30,40),("40_49",40,50),("50_59",50,60),("60plus",60,200)):
                mask=g.kick_distance.ge(lo)&g.kick_distance.lt(hi)&g.field_goal_attempt.eq(1)
                row["fg_"+label+"_attempts"]=int(mask.sum())
                row["fg_"+label+"_makes"]=int((mask&g.field_goal_result.eq("made")).sum())
            rows.append(row)
    result=pd.DataFrame(rows);result.to_csv(OUT/"actual_realism_2023_2025.csv",index=False)
    return result


def run(demo_only=False):
    OUT.mkdir(parents=True,exist_ok=True)
    d=strength.dataset();model,_=strength.fit(d,2026,9)
    pp,_=personnel.profiles(personnel.history(),2026,9)
    base=strength.calibrate_units(json.loads((training.DIRECTORY/"kernels_2026_before_week_09.json").read_text()))
    refs=json.loads((config.PROJECT_ROOT/"generated-artifacts/pbp-private-baseline/reference_week_9.json").read_text())["results"]
    gaps=[];means=[]
    for ref in refs:
        summary,projection=ref["summary"],ref["projection"];rows=[]
        if demo_only and summary["game_id"]!="2026_09_LV_SF":continue
        home,away=summary["home_team"],summary["away_team"]
        units={(u["team"],u["unit"]):u["missing_index"] for u in ref["availability"]["units"]}
        for side,opp in (("home","away"),("away","home")):
            row=dict(team=summary[side+"_team"],qb_id=projection[side+"_starter_qb_id"])
            for key in strength.BASE_FEATURES:
                if key=="own_qb_rating":row[key]=projection[side+"_starter_qb_rating"]
                elif key=="own_qb_delta":row[key]=projection[side+"_qb_delta"]
                else:
                    owner,name=key.split("_",1);row[key]=projection[(side if owner=="own" else opp)+"_"+name]
            values,_=context_sources.inputs(2026,9,row["team"],summary[opp+"_team"],row["qb_id"],
                dict(own_OL=units[(row["team"],"OL")],opp_EDGE=units[(summary[opp+"_team"],"EDGE")],
                     opp_IDL=units[(summary[opp+"_team"],"IDL")]))
            row.update(values);rows.append(row)
        pack=decorate(base,model,pd.DataFrame(rows),pp,2026,9,home,away)
        targets=[[summary[s+"_"+metric+"_mean"] for metric in ("passing_yards","rushing_yards","points")] for s in ("home","away")]
        result=anchor(pack,home,away,targets,sims=5000)
        g=result["gaps"];g.insert(0,"game_id",summary["game_id"]);gaps.append(g)
        raw=result["raw"]["draws"];margin=raw.home_points-raw.away_points
        for side,team in (("home",home),("away",away)):
            means.append(dict(game_id=summary["game_id"],team=team,
                **{c.removeprefix(side+"_"):raw[c].mean() for c in raw if c.startswith(side+"_")},
                **{f"margin_{n}":margin.abs().eq(n).mean() for n in (3,7,10)}))
        if summary["game_id"]=="2026_09_LV_SF":
            full=simulate(pack,home,away,sims=5000,efficiency_multipliers=result["multipliers"],collect_players=True)
            full["draws"].describe(percentiles=[.1,.5,.9]).T.to_csv(OUT/"demo_score_team_distribution.csv")
            full["players"].to_csv(OUT/"demo_player_lines.csv",index=False)
            full["play_log"].to_csv(OUT/"demo_play_log.csv",index=False)
            (OUT/"demo_metadata.json").write_text(json.dumps(dict(game_id=summary["game_id"],
                sims=5000,seconds=full["seconds"],converged=result["converged"],
                multipliers=result["multipliers"],status="bounded candidate; check convergence, not an official pick")))
            if demo_only:return
        pd.concat(gaps).to_csv(OUT/"week9_anchoring.csv",index=False)
        print(summary["game_id"],result["converged"],flush=True)
    predicted=pd.DataFrame(means);predicted.to_csv(OUT/"week9_realism_means.csv",index=False)
    actual=actual_realism()
    write_realism(predicted,actual)


def write_realism(predicted,actual):
    records=[]
    populations=[("actual_2023_2025",actual),("week9_predictive",predicted)]
    holdouts=OUT/"team_means.csv"
    if holdouts.exists():
        raw=pd.read_csv(holdouts);raw=raw.loc[raw.season.eq(2025)]
        matched=actual.loc[actual.game_id.isin(raw.game_id)]
        if len(matched)!=len(raw):raise ValueError("Incomplete matched realism cohort")
        populations.extend([("actual_2025_holdout",matched),("engine_2025_holdout",raw)])
    for label,frame in populations:
        for key in ["plays","sacks","scrambles","punts","fg_attempts","fg_makes","fourth_attempts","turnovers","drives","touchdowns",
                    "margin_3","margin_7","margin_10"]+[c for c in actual if c.startswith("fg_") and c not in ("fg_attempts","fg_makes")]:
            records.append(dict(population=label,metric=key,value=frame[key].mean()))
        records.append(dict(population=label,metric="pass_rate",value=frame.dropbacks.sum()/frame.plays.sum()))
    pd.DataFrame(records).to_csv(OUT/"realism.csv",index=False)


if __name__=="__main__":run()
