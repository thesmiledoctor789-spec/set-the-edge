"""Self-contained private before/after report, including failed targets."""
import json
import numpy as np
import pandas as pd
from src import config
from src.pbp_sim.actual_validation import OUT
from src.pbp_sim.flow_training import FLOW_OUT
from src.engine_coverage import narrow_pbp


def actual_redzone():
    result=[]
    for year in (2023,2024,2025):
        p=narrow_pbp(year,["game_id","season_type","posteam","drive","play_type",
            "yardline_100","pass_touchdown","rush_touchdown","field_goal_result","two_point_attempt"])
        p=p.loc[p.season_type.eq("REG")&p.two_point_attempt.ne(1)&
                p.play_type.isin(["pass","run","punt","field_goal","qb_kneel","qb_spike"])].copy()
        p["td"]=p.pass_touchdown.eq(1)|p.rush_touchdown.eq(1)
        p["fg_attempts"]=p.play_type.eq("field_goal");p["fg_makes"]=p.field_goal_result.eq("made")
        drives=p.groupby(["game_id","posteam","drive"]).agg(
            field=("yardline_100","min"),td=("td","max"),fg_attempts=("fg_attempts","max"),fg_makes=("fg_makes","max"))
        for inside in (10,20):
            selected=drives.loc[drives.field.le(inside)]
            result.append(dict(season=year,inside=inside,entries=len(selected),
                               **{key:int(selected[key].sum()) for key in ("td","fg_attempts","fg_makes")}))
    return pd.DataFrame(result)


def run():
    tables={};scores=[];coverage=[];margins=[];totals=[];fourth=[];redzone=[];clock=[];kickoffs=[]
    actual=pd.read_csv(OUT/"actual_realism_2023_2025.csv")
    actual_games=pd.concat([pd.read_parquet(config.RAW_DIR/f"schedules_{y}.parquet") for y in (2023,2024,2025)])
    actual_games=actual_games.loc[actual_games.game_type.eq("REG")&actual_games.home_score.notna()]
    actual_margin=(actual_games.home_score-actual_games.away_score).abs()
    actual_total=actual_games.home_score+actual_games.away_score
    params=json.loads((FLOW_OUT/"flow_parameters.json").read_text())
    hashes=[]
    for year in (2025,2026):
        folder=FLOW_OUT/str(year);metadata=json.loads((folder/"metadata.json").read_text())
        hashes.append(metadata["parameter_sha256"])
        assert metadata["completed_games"]==metadata["expected_games"]
        assert pd.read_csv(folder/"gaps.csv").empty
        game=pd.read_csv(folder/"games.csv");team=pd.read_csv(folder/"teams.csv")
        player=pd.read_csv(folder/"players.csv")
        # Pair the same pregame-selected observations; never select by actual snaps.
        keys=["game_id","team","player_id","role","stat"]
        valid=player.assign(valid=player["median"].notna()).groupby(keys).valid.all()
        player=player.set_index(keys).loc[valid].reset_index()
        player["position"]=player.role.str.extract(r"^(QB|RB|WR|TE)")[0]
        player["covered"]=player.actual.between(player.p10,player.p90)
        player["error"]=(player["median"]-player.actual).abs()
        pc=player.groupby(["variant","position","stat"]).agg(n=("actual","size"),coverage=("covered","mean"),mae=("error","mean")).reset_index()
        pc.insert(0,"season",year);coverage.append(pc)
        means=team.groupby("variant").mean(numeric_only=True)
        tables[str(year)]=means
        for variant,g in game.groupby("variant"):
            error=dict(points=((g.home_points-g.actual_home).abs()+(g.away_points-g.actual_away).abs())/2,
                       margin=(g.margin-g.actual_margin).abs(),total=(g.total-g.actual_total).abs())
            for metric,values in error.items():
                scores.append(dict(season=year,variant=variant,metric=metric,mae=values.mean(),n=len(g)))
            for n in (1,3,4,6,7,8,10,14):
                margins.append(dict(season=year,variant=variant,margin=n,frequency=g[f"margin_{n}"].mean(),
                                    actual_2023_2025=actual_margin.eq(n).mean()))
            for n in range(0,120,10):
                totals.append(dict(season=year,variant=variant,total_bucket=f"{n}–{n+9}",
                    frequency=g[f"total_{n}_{n+9}"].mean(),actual_2023_2025=actual_total.between(n,n+9).mean()))
            totals.append(dict(season=year,variant=variant,total_bucket="120+",
                frequency=max(0,1-sum(g[f"total_{n}_{n+9}"].mean() for n in range(0,120,10))),
                actual_2023_2025=actual_total.ge(120).mean()))
        for item in json.loads((folder/"audit.json").read_text()):
            variant=item["variant"];a=item["audit"]
            for i,counts in enumerate(a["fourth"]):
                fourth.append(dict(season=year,variant=variant,parent=i,go=counts[0],fg=counts[1],punt=counts[2]))
            for threshold,r in a["redzone"].items():
                redzone.append(dict(season=year,variant=variant,inside=int(threshold),**r))
            for event,(n,seconds) in a["clock"].items():
                clock.append(dict(season=year,variant=variant,event=event,n=n,seconds=seconds))
            if a.get("kickoffs",{}).get("samples",0):
                kickoffs.append(dict(season=year,variant=variant,**a["kickoffs"]))
    assert len(set(hashes))==1,"Parameters changed between development and holdout"
    comparisons=[]
    for year,means in tables.items():
        for metric in ("plays","drives","punts","touchdowns","fg_attempts","fg_makes","fourth_attempts","sacks","scrambles","turnovers"):
            comparisons.append(dict(season=int(year),metric=metric,actual_2023_2025=actual[metric].mean(),
                before=means.loc["before",metric],after=means.loc["after",metric]))
        for distance in ("under30","30_39","40_49","50_59","60plus"):
            for metric in ("attempts","makes"):
                name=f"fg_{distance}_{metric}"
                comparisons.append(dict(season=int(year),metric=name,actual_2023_2025=actual[name].mean(),
                    before=means.loc["before",name],after=means.loc["after",name]))
            made=f"fg_{distance}_makes";attempt=f"fg_{distance}_attempts"
            comparisons.append(dict(season=int(year),metric=f"fg_{distance}_make_rate",
                actual_2023_2025=actual[made].sum()/actual[attempt].sum(),
                before=means.loc["before",made]/means.loc["before",attempt],
                after=means.loc["after",made]/means.loc["after",attempt]))
    frame=pd.DataFrame(comparisons);frame.to_csv(FLOW_OUT/"before_after.csv",index=False)
    pd.concat(coverage).to_csv(FLOW_OUT/"player_coverage.csv",index=False)
    pd.DataFrame(margins).to_csv(FLOW_OUT/"margins.csv",index=False)
    pd.DataFrame(totals).to_csv(FLOW_OUT/"totals.csv",index=False)
    f=pd.DataFrame(fourth).groupby(["season","variant","parent"])[["go","fg","punt"]].sum()
    f=f.div(f.sum(axis=1),axis=0).reset_index()
    observed=pd.read_csv(FLOW_OUT/"actual_fourth_counts.csv")
    observed=observed.loc[observed.season.between(2023,2025)].groupby(["parent","action"]).n.sum().unstack(fill_value=0)
    observed=observed.div(observed.sum(axis=1),axis=0).rename(columns={0:"actual_go",1:"actual_fg",2:"actual_punt"})
    f=f.merge(observed,on="parent")
    f["distance"]=f.parent.map(lambda x:["≤1","2–3","4–6","7–10","11+"][x//6])
    f["field"]=f.parent.map(lambda x:["Inside opponent 10","Opponent 10–20","Opponent 20–35","Opponent 35–50","Own 30–50","Inside own 30"][x%6])
    f.to_csv(FLOW_OUT/"fourth_down.csv",index=False)
    rz=pd.DataFrame(redzone).groupby(["season","variant","inside"])[["entries","td","fg_attempts","fg_makes"]].sum()
    for name in ("td","fg_attempts","fg_makes"):rz[name+"_rate"]=rz[name]/rz.entries
    actual_rz=actual_redzone()
    actual_rz.to_csv(FLOW_OUT/"actual_redzone.csv",index=False)
    ref=actual_rz.groupby("inside")[["entries","td","fg_attempts","fg_makes"]].sum()
    for name in ("td","fg_attempts","fg_makes"):
        rz["actual_"+name+"_rate"]=rz.index.get_level_values("inside").map(ref[name]/ref.entries)
    rz.to_csv(FLOW_OUT/"redzone.csv")
    sc=pd.DataFrame(scores).pivot(index=["season","metric"],columns="variant",values="mae")
    sc["change"]=sc.after-sc.before;sc["over_0_5_regression_limit"]=sc.change>.5
    rng=np.random.default_rng(1102)
    for year in (2025,2026):
        g=pd.read_csv(FLOW_OUT/str(year)/"games.csv")
        errors={}
        for variant,group in g.groupby("variant"):
            group=group.set_index("game_id").sort_index()
            errors[variant]=dict(
                points=((group.home_points-group.actual_home).abs()+(group.away_points-group.actual_away).abs())/2,
                margin=(group.margin-group.actual_margin).abs(),
                total=(group.total-group.actual_total).abs())
        for metric in ("points","margin","total"):
            delta=(errors["after"][metric]-errors["before"][metric]).to_numpy()
            samples=delta[rng.integers(0,len(delta),(2000,len(delta)))].mean(axis=1)
            sc.loc[(year,metric),"paired_bootstrap_low"]=np.quantile(samples,.025)
            sc.loc[(year,metric),"paired_bootstrap_high"]=np.quantile(samples,.975)
    sc.to_csv(FLOW_OUT/"score_mae.csv")
    c=pd.DataFrame(clock).groupby(["season","event"])[["n","seconds"]].sum()
    c["engine_mean_seconds"]=c.seconds/c.n
    references={}
    for key,value in params["clock"].items():
        name=key.removesuffix("_timeout")
        numerator,denominator=references.get(name,(0.,0))
        references[name]=(numerator+value["n"]*value["mean"],denominator+value["n"])
    c["actual_fit_mean_seconds"]=c.index.get_level_values("event").map(
        {key:numerator/denominator for key,(numerator,denominator) in references.items()})
    # Kneel override is a legal 40-second runoff, not an empirical draw;
    # the existing audit captures its precursor draw, so do not misreport it.
    c=c.loc[~c.index.get_level_values("event").str.startswith("kneel")]
    c.to_csv(FLOW_OUT/"clock_sampler.csv")
    k=pd.DataFrame(kickoffs).groupby("season")[["samples","touchbacks","starting_yardline_sum"]].sum()
    k["touchback_rate"]=k.touchbacks/k.samples;k["mean_start_own_yardline"]=100-k.starting_yardline_sum/k.samples
    kickoff_ref=params["kickoffs"]["2025"]
    k["actual_2025_touchback_rate"]=kickoff_ref["touchback_rate"]
    k["actual_2025_mean_start"]=100-float(np.diff([0]+kickoff_ref["cdf"])@np.arange(len(kickoff_ref["cdf"])))
    k.to_csv(FLOW_OUT/"kickoffs.csv")
    def table(x):return x.to_html(index=False,border=0,na_rep="-",float_format=lambda v:f"{v:.3f}")
    status=dict(status="Not acceptance-ready",default_engine_changed=False,
        official_models_changed=False,remaining_failures=[
            "Drives remain above the approximately 10.7 target",
            "Punts increased rather than reaching the actual range",
            "Red-zone TD conversion overcorrected downward",
            "Three-point and seven-point margins became less frequent",
            "60-plus-yard FG attempts increased well above the actual rate"],
        parameter_sha256=hashes[0])
    (FLOW_OUT/"validation_status.json").write_text(json.dumps(status,indent=2))
    body=["<h1>Private typical-game engine: realism revision</h1>",
        "<h2>Verdict: not acceptance-ready</h2><p><strong>This is an opt-in candidate, not the default engine.</strong> "
        "Fourth-down and FG attempt rates and player interval coverage improved. However, drives remain too high, "
        "punts increased, red-zone TD conversion overcorrected downward, key-number margins worsened, "
        "and 60-plus-yard FG attempts became too frequent. "
        "Those failures prevent calling this a completed realism fix. No parameters were changed after inspecting 2026.</p>",
        "<p>Official picks remain on the team model; props remain on the existing player layer. "
        "No team-score targets, anchoring or actual-score MAE objective were used. Before/after are raw simulations.</p>",
        "<h2>Design and boundaries</h2><p>Situational fourth-down decisions, field-conditioned play outcomes, clock, "
        "kickoff field positions, conversions and accepted no-play penalties use 2019–2025 observations. "
        "Player share dispersion and additional game efficiency variation use 2025 only. "
        "2025 Weeks 9–18 are development results, not an untouched holdout. "
        "2026 Weeks 1–8 are the unchanged-parameter check. Each forecast uses 1,000 simulations, "
        "four past-only availability scenarios. Availability remains Unknown. Archived publication vintages "
        "are not certified; player identities and ratings retain the existing pre-week cutoffs.</p>",
        "<p>Fourth-down backoff was selected by chronological decision log loss, not scores. "
        "Player allocation uses game-level Dirichlet shares and mean-one efficiency variation. "
        "The QB spread received one additional 2025-only calibration pass. No 2026 adjustment is permitted.</p>",
        "<h2>Realism before/after</h2>",table(frame),
        "<h2>Fourth-down decisions by situation</h2><p>Entries are proportions of go/FG/punt decisions. "
        "Field is distance from the offense's perspective. Actual reference: 2023–2025. "
        "The fitted policy additionally conditions on score and time; differences in those mixes remain in these grouped comparisons.</p>",table(f),
        "<h2>Red-zone drive conversion</h2><p>One entry per drive and threshold; touchdowns on drives never entering "
        "that threshold are excluded. FG rates are attempts/makes per qualifying drive.</p>",table(rz.reset_index()),
        "<h3>Actual red-zone reference</h3>",table(pd.read_csv(FLOW_OUT/"actual_redzone.csv")),
        "<h2>Key margins</h2><p>Absolute final margins; proportions, not percentages.</p>",table(pd.DataFrame(margins)),
        "<h2>Total-points distribution</h2>",table(pd.DataFrame(totals)),
        "<h2>Player intervals</h2><p>Same pregame-selected paired cohort before/after. Coverage is the fraction of actual "
        "observations inside p10–p90; discrete receptions can exceed 80%. Missing forecasts are not assumed zero.</p>",
        table(pd.concat(coverage)),
        "<h2>Score-MAE regression check</h2><p>Diagnostic only; not used for fitting or model selection. "
        "An observed increase above 0.5 MAE points on any metric is flagged. A flag is a regression, not a pass. "
        "Paired game-bootstrap 95% intervals use 2,000 resamples. Point-estimate guardrails do not establish statistical equivalence.</p>",table(sc.reset_index()),
        "<h2>Clock and kickoff checks</h2><p>Clock distributions exclude period-end censoring and separate timeout "
        "transitions. Incompletions, out-of-bounds plays, sacks, spikes and two-minute behavior use observed game-clock "
        "consumption. A kneel without a defensive timeout uses the legal 40-second runoff, truncated at period boundaries. "
        "The old engine used uniform 4–9 second stopped-clock draws and 28–40 seconds for ordinary inbounds "
        "plays before pace adjustment, without a distinct out-of-bounds event. "
        "Sampler means below are implementation diagnostics against 2019–2025 fitting observations, not independent validation. "
        "Kickoff samples mix observed touchbacks/returns by rule era; they do not explicitly model onside possession changes "
        "or return touchdowns. Sample counts include prospective starting positions and are not kickoff-play counts.</p>",
        table(c.reset_index()),table(k.reset_index()),
        "<h2>Fitted settings</h2><pre>"+json.dumps(params["player_dispersion"],indent=2)+"</pre>"]
    (FLOW_OUT/"report.html").write_text('<!doctype html><html lang="en"><meta charset="utf-8"><title>Engine realism</title><style>body{font:15px/1.5 system-ui;margin:32px;color:#172e36}h1,h2{color:#18515b}table{border-collapse:collapse;font-size:12px}th,td{padding:6px;border-bottom:1px solid #ddd;text-align:left}th{background:#eaf1f3}p{max-width:1050px}</style><body>'+''.join(body)+"</body></html>")
    print(frame.loc[frame.metric.isin(["drives","punts","touchdowns","fg_attempts","fourth_attempts"])].to_string(index=False))
    print(sc.to_string())


if __name__=="__main__":run()
