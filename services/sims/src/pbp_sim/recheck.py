"""Research-only continuation report, including the conditional acceptance gate."""
import copy
import json
import numpy as np
import pandas as pd
from src import config
from src.pbp_sim import training, strength, personnel, context_sources, context_policy, context_coverage
from src.pbp_sim.core import simulate
from src.pbp_sim.anchoring import anchor

OUT=training.DIRECTORY/"continuation"


def stats(frame):
    x,y=frame.raw_points.to_numpy(),frame.reference_points.to_numpy()
    return dict(team_games=len(x),raw_sd=float(x.std(ddof=1)),reference_sd=float(y.std(ddof=1)),
                correlation=float(np.corrcoef(x,y)[0,1]),slope_raw_on_reference=float(np.polyfit(y,x,1)[0]),
                within_three=float((np.abs(x-y)<=3).mean()),
                point_bias=float(np.mean(x-y)),
                passing_yard_bias=float((frame.raw_passing_yards-frame.reference_passing_yards).mean()),
                rushing_yard_bias=float((frame.raw_rushing_yards-frame.reference_rushing_yards).mean()))


def acceptance(week9, historical, eligible_converged):
    """All thresholds must pass; missing or non-finite measurements fail closed."""
    checks = dict(
        week9_within_three=week9["within_three"] >= .8,
        historical_correlation=historical["correlation"] > .8,
        historical_slope=.85 <= historical["slope_raw_on_reference"] <= 1.15,
        historical_point_bias=abs(historical["point_bias"]) <= .5,
        historical_passing_bias=abs(historical["passing_yard_bias"]) <= 5,
        historical_rushing_bias=abs(historical["rushing_yard_bias"]) <= 5,
        eligible_converged=bool(eligible_converged))
    return {k:bool(v) for k,v in checks.items()}


def audit(pack, home, away):
    rows=[]
    for team in (home,away):
        t=pack["teams"][team]
        for key,value in t.get("strength_inputs",{}).items():
            if key not in strength.BASE_FEATURES:continue
            rows.append(dict(team=team,input=key,value=value,source="pre-week ratings",status="used",
                             league_average=t["league_features"][key]))
        for key,value in t.get("strength",{}).items():
            rows.append(dict(team=team,input=key,value=value,league_average=t["league_outcomes"][key],
                source="outcome regression",status="barely moves" if
                abs(value-t["league_outcomes"][key])<.01 else "used"))
        for role,p in t.get("personnel",{}).items():
            for pid,direction,share,mean,n in zip(p["ids"],p["directions"],p["shares"],p["means"],p["sample_sizes"]):
                rows.append(dict(team=team,input=role+":"+pid+":"+direction,value=mean,share=share,
                    league_average=p["league_mean"],sample_size=n,prior_strength=p["alpha"],
                    source="pre-week PBP",status="barely moves" if abs(mean-p["league_mean"])<.05 else "used"))
        for key in ("pass_offset","fumble_rate","efficiency_sigma"):
            rows.append(dict(team=team,input=key,value=t[key],status="used",source="pre-week PBP"))
        for key,value in t.get("context_provenance",{}).items():
            rows.append(dict(team=team,input=key,value=value["value"],
                league_average=t["league_features"][key] if key.startswith("missing_") else value["league"],
                sample_size=value.get("sample_size"),prior_strength=value.get("prior_strength"),
                status=value["status"],source=value.get("source","dated PBP / NGS / PFR")))
        policy=t["policy_context"]
        rows.append(dict(team=team,input="fourth-down go over expected",value=policy["go_offset"],
            league_average=policy["go_league"],sample_size=policy["go_sample"],
            prior_strength=policy["go_alpha"],status="used"))
        for distance,rate in policy["fg_curve"].items():
            rows.append(dict(team=team,input=f"kicker {policy['kicker_id']} FG bin {int(distance)*5}–{int(distance)*5+4}",
                value=rate,league_average=policy["fg_league_curve"][distance],
                sample_size=policy["fg_counts"][distance],prior_strength=policy["fg_alpha"],status="used"))
        cov=t["coverage_context"]
        for kind,value in cov["mix"].items():
            rows.append(dict(team=team,input="opponent "+kind+" coverage",value=value,
                league_average=cov["league"].get(kind,0),prior_strength=cov["alpha"],status="used"))
        rows.append(dict(team=team,input="QB coverage YPA multiplier",value=cov["efficiency_factor"],
                         league_average=1.,status="used"))
        rows.append(dict(team=team,input="QB coverage prior",value=cov["qb_alpha"],
                         status="used" if cov["qb_split_available"] else "used: cold-start overall prior"))
        rows.append(dict(team=team,input="receiver coverage relative weights",value=cov["receiver_factor"],
                         league_average=1.,status="used for within-team allocation; not double-counted in QB YPA"))
    return rows


def run():
    OUT.mkdir(parents=True,exist_ok=True)
    d=strength.dataset();ph=personnel.history()
    model,tuning=strength.fit(d,2026,9)
    profiles,ptuning=personnel.profiles(ph,2026,9)
    base=json.loads((training.DIRECTORY/"kernels_2026_before_week_09.json").read_text())
    base=strength.calibrate_units(base)
    references=json.loads((config.PROJECT_ROOT/"generated-artifacts/pbp-private-baseline/reference_week_9.json").read_text())["results"]
    gaps,records,audits,traces=[],[],[],{}
    for ref in references:
        projection,summary=ref["projection"],ref["summary"]
        rows=[];provenances={}
        for side,opp in (("home","away"),("away","home")):
            row={"team":summary[side+"_team"]}
            for key in strength.BASE_FEATURES:
                prefix=side if key.startswith("own_") else opp
                row[key]=projection[prefix+"_starter_qb_rating"] if key=="own_qb_rating" else projection[prefix+"_"+key.split("_",1)[1]]
            units={(x["team"],x["unit"]):x["missing_index"] for x in ref["availability"]["units"]}
            values,provenance=context_sources.inputs(2026,9,row["team"],summary[opp+"_team"],
                projection[side+"_starter_qb_id"],dict(own_OL=units[(row["team"],"OL")],
                    opp_EDGE=units[(summary[opp+"_team"],"EDGE")],opp_IDL=units[(summary[opp+"_team"],"IDL")]))
            row.update(values)
            row["qb_id"]=projection[side+"_starter_qb_id"]
            provenances[row["team"]]=provenance
            rows.append(row)
        pack=strength.attach(base,model,pd.DataFrame(rows))
        for row in rows: pack["teams"][row["team"]]["personnel"]=profiles.get(row["team"],{})
        home,away=summary["home_team"],summary["away_team"]
        for team,opp in ((home,away),(away,home)):
            pack["teams"][team]["personnel"]=copy.deepcopy(profiles.get(team,{}))
            pack["teams"][team]["context_provenance"]=provenances[team]
            pack["teams"][team]["policy_context"]=context_policy.policies(2026,9)[team]
            context_coverage.apply(pack,team,opp,2026,9)
        targets=[[summary[s+"_"+m+"_mean"] for m in ("passing_yards","rushing_yards","points")] for s in ("home","away")]
        result=anchor(pack,home,away,targets,sims=5000)
        game=summary["game_id"];g=result["gaps"];g.insert(0,"game_id",game);gaps.append(g)
        traces[game]={k:result[k] for k in ("trace","iterations_attempted","best_iteration","multipliers","status")}
        for i,s in enumerate(("home","away")):
            records.append(dict(game_id=game,team=summary[s+"_team"],raw_points=result["raw"]["draws"][s+"_points"].mean(),
                raw_passing_yards=result["raw"]["draws"][s+"_passing_yards"].mean(),
                raw_rushing_yards=result["raw"]["draws"][s+"_rushing_yards"].mean(),
                reference_passing_yards=targets[i][0],reference_rushing_yards=targets[i][1],
                reference_points=targets[i][2],seconds=result["seconds"],raw_seconds=result["raw"]["seconds"]))
        if game in ("2026_09_LV_SF","2026_09_HOU_LAC"):
            a=audit(pack,home,away)
            for r in a:r["game_id"]=game
            audits.extend(a)
        if game=="2026_09_LV_SF":
            swapped=copy.deepcopy(pack);swapped["teams"][home],swapped["teams"][away]=pack["teams"][away],pack["teams"][home]
            other=simulate(swapped,home,away,sims=5000)
            pd.DataFrame([dict(side=s,original=result["raw"]["draws"][s+"_points"].mean(),
                              swapped=other["draws"][s+"_points"].mean()) for s in ("home","away")]).to_csv(OUT/"swap.csv",index=False)
        pd.concat(gaps).to_csv(OUT/"week9_gaps.csv",index=False)
        pd.DataFrame(records).to_csv(OUT/"week9_points.csv",index=False)
        print(game,result["status"],flush=True)
    pd.DataFrame(audits).to_csv(OUT/"wiring.csv",index=False)
    (OUT/"traces.json").write_text(json.dumps(traces))
    (OUT/"tuning.json").write_text(json.dumps(dict(team=tuning,players=ptuning)))
    g=pd.concat(gaps);points=g.loc[g.stat.eq("points")]
    gate=bool(points.eligible.mean()>=.8 and points.loc[points.eligible,"converged"].all())
    report=dict(week9=stats(pd.DataFrame(records)),acceptance_passed=False,
                eligible_team_games=int(points.eligible.sum()),converged_team_games=int(points.converged.sum()),
                downstream_validation="not run: full acceptance evaluation incomplete")
    (OUT/"summary.json").write_text(json.dumps(report,indent=2))
    historical=[]
    for week in sorted(d.loc[d.season.eq(2025),"week"].unique()):
        pack_path=training.DIRECTORY/f"kernels_2025_before_week_{int(week):02d}.json"
        pack=json.loads(pack_path.read_text()) if pack_path.exists() else training.fit(2025,int(week))
        pack=strength.calibrate_units(pack)
        fitted,_=strength.fit(d,2025,int(week));pp,_=personnel.profiles(ph,2025,int(week))
        for game,group in d.loc[d.season.eq(2025)&d.week.eq(week)].groupby("game_id"):
            if len(group)!=2:raise ValueError("Incomplete reference pair")
            use=strength.attach(pack,fitted,group)
            for team in group.team:use["teams"][team]["personnel"]=pp.get(team,{})
            home,away=group.iloc[0].home_team,group.iloc[0].away_team
            for team,opp in ((home,away),(away,home)):
                use["teams"][team]["personnel"]=copy.deepcopy(pp.get(team,{}))
                use["teams"][team]["policy_context"]=context_policy.policies(2025,int(week))[team]
                context_coverage.apply(use,team,opp,2025,int(week))
            result=simulate(use,home,away,sims=1000)
            for s,team in (("home",home),("away",away)):
                historical.append(dict(game_id=game,team=team,raw_points=result["draws"][s+"_points"].mean(),
                    raw_passing_yards=result["draws"][s+"_passing_yards"].mean(),
                    raw_rushing_yards=result["draws"][s+"_rushing_yards"].mean(),
                    reference_passing_yards=float(group.loc[group.team.eq(team),"predicted_passing_yards"].iloc[0]),
                    reference_rushing_yards=float(group.loc[group.team.eq(team),"predicted_rushing_yards"].iloc[0]),
                    reference_points=float(group.loc[group.team.eq(team),"projected_points"].iloc[0]),
                    raw_seconds=result["seconds"]))
        pd.DataFrame(historical).to_csv(OUT/"2025_points.csv",index=False)
        print("2025 week",week,"complete",flush=True)
    report["2025"]=stats(pd.DataFrame(historical))
    report["checks"]=acceptance(report["week9"],report["2025"],points.loc[points.eligible,"converged"].all())
    report["acceptance_passed"]=all(report["checks"].values())
    report["downstream_validation"]="required" if report["acceptance_passed"] else "not run: acceptance gate failed"
    (OUT/"summary.json").write_text(json.dumps(report,indent=2))


if __name__=="__main__":
    run()
