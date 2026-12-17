"""Finalize the single round, record failures, then freeze without further fitting."""
import hashlib
import html
import json
from pathlib import Path
import pandas as pd
from src.pbp_sim.flow_training import FLOW_OUT
from src.pbp_sim.phase11b import FROZEN


def run():
    rows=[];third=[];clock=[]
    from src.pbp_sim.final_round import observations
    p=observations()
    live=p.loc[p.play_type.isin(["run","pass","qb_kneel","qb_spike","punt","field_goal"])&
               p.two_point_attempt.ne(1)]
    actual_rows=[]
    for _,g in live.groupby(["game_id","posteam","drive"]):
        scr=g.play_type.isin(["run","pass","qb_kneel","qb_spike"])
        end=g.iloc[-1]
        offensive_td=(g.touchdown.eq(1)&scr&g.interception.ne(1)&g.fumble_lost.ne(1)).any()
        safety=end.play_type in ("run","pass","qb_kneel") and end.yardline_100-end.yards_gained>=100
        outcome=("TD" if offensive_td else "turnover" if (g.interception.eq(1)|g.fumble_lost.eq(1)).any()
            else "safety" if safety else "FG" if g.play_type.eq("field_goal").any()
            else "punt" if g.play_type.eq("punt").any()
            else "downs" if end.down==4 and not end.first_down==1 else "end_half")
        actual_rows.append(dict(plays=int(scr.sum()),yards=float(g.loc[scr].yards_gained.sum()),
            start_own=100-g.iloc[0].yardline_100,three_and_out=int(scr.sum()==3 and outcome=="punt"),outcome=outcome))
    actual=pd.DataFrame(actual_rows)
    for year in (2025,2026):
        entries=json.loads((FLOW_OUT/str(year)/"audit.json").read_text())
        for variant in ("before","after"):
            audits=[e["audit"]["mechanics"] for e in entries if e["variant"]==variant]
            n=sum(a["n"] for a in audits)
            for name in ("plays","yards","start_own","three_and_out"):
                rows.append(dict(season=year,variant=variant,metric=name,
                    engine=sum(a[name] for a in audits)/n,actual_2019_2025=actual[name].mean()))
            outcomes=set(k for a in audits for k in a["outcomes"])
            for name in sorted(outcomes):
                rows.append(dict(season=year,variant=variant,metric="ending_"+name,
                    engine=sum(a["outcomes"].get(name,0) for a in audits)/n,
                    actual_2019_2025=actual.outcome.eq(name).mean()))
            for bucket in range(4):
                attempts=sum(a["third"][bucket][0] for a in audits)
                third.append(dict(season=year,variant=variant,distance_bucket=["1 yard","2–4 yards","5–9 yards","10+ yards"][bucket],
                    attempts=attempts,conversion=sum(a["third"][bucket][1] for a in audits)/attempts))
            for name in audits[0]["clock"]:
                count=sum(a["clock"][name][0] for a in audits)
                clock.append(dict(season=year,variant=variant,situation=name,n=count,
                    seconds=sum(a["clock"][name][1] for a in audits)/max(count,1)))
    frames=dict(drives=pd.DataFrame(rows),third_down=pd.DataFrame(third),clock=pd.DataFrame(clock))
    timed=p.loc[p.play_type.isin(["run","pass","qb_kneel","qb_spike","punt","field_goal","no_play"])&
                p.two_point_attempt.ne(1)].copy()
    timed["elapsed"]=timed.game_seconds_remaining-timed.groupby("game_id").game_seconds_remaining.shift(-1)
    timed=timed.loc[timed.elapsed.between(0,60)&timed.qtr.eq(timed.groupby("game_id").qtr.shift(-1))]
    import numpy as np
    half=np.where(timed.game_seconds_remaining>1800,timed.game_seconds_remaining-1800,timed.game_seconds_remaining)
    actual_masks=dict(incomplete=timed.play_type.eq("pass")&timed.complete_pass.ne(1)&timed.sack.ne(1)&timed.qb_scramble.ne(1),
        out=timed.out_of_bounds.eq(1),
        inbounds_run=timed.play_type.eq("run")&timed.qb_scramble.ne(1)&timed.out_of_bounds.ne(1),
        inbounds_catch=timed.complete_pass.eq(1)&timed.out_of_bounds.ne(1),
        first_down=timed.first_down.eq(1),
        inside_two_minutes=half<=120,hurry_up=(half<=120)&timed.score_differential.le(0))
    frames["clock"]["actual_2019_2025_seconds"]=frames["clock"].situation.map(
        {name:timed.loc[mask,"elapsed"].mean() for name,mask in actual_masks.items()})
    actual_third=pd.read_csv(FLOW_OUT/"final_actual_third.csv")
    frames["third_down"]["actual_2019_2025_conversion"]=frames["third_down"].distance_bucket.map(
        dict(zip(["1 yard","2–4 yards","5–9 yards","10+ yards"],actual_third["mean"])))
    # Explicit comparison to the last candidate, not just the original engine.
    comparisons=[]
    for year in (2025,2026):
        previous=pd.read_csv(FLOW_OUT/"prior-round"/str(year)/"teams.csv").query("variant=='after'")
        current=pd.read_csv(FLOW_OUT/str(year)/"teams.csv").query("variant=='after'")
        for name in current.select_dtypes("number"):
            comparisons.append(dict(season=year,metric=name,previous_candidate=previous[name].mean(),frozen=current[name].mean()))
    frames["candidate_comparison"]=pd.DataFrame(comparisons)
    score=[]
    for year in (2025,2026):
        for label,folder in (("previous_candidate",FLOW_OUT/"prior-round"),("frozen",FLOW_OUT)):
            g=pd.read_csv(folder/str(year)/"games.csv").query("variant=='after'")
            score.append(dict(season=year,variant=label,points=((g.home_points-g.actual_home).abs()+
                (g.away_points-g.actual_away).abs()).mean()/2,margin=(g.margin-g.actual_margin).abs().mean(),
                total=(g.total-g.actual_total).abs().mean()))
    frames["candidate_mae"]=pd.DataFrame(score)
    for name,df in frames.items():df.to_csv(FLOW_OUT/f"final_{name}.csv",index=False)
    FROZEN.mkdir(exist_ok=True)
    raw=(FLOW_OUT/"flow_parameters.json").read_bytes()
    paths=[Path("src/pbp_sim")/f for f in ("core.py","flow_training.py","final_round.py","training.py")]
    if (FROZEN/"manifest.json").exists():
        previous_manifest=json.loads((FROZEN/"manifest.json").read_text())
        assert previous_manifest["parameter_sha256"]==hashlib.sha256(raw).hexdigest(), "Refusing to replace frozen parameters"
        assert previous_manifest["code"]=={str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}, "Refusing to replace frozen physics"
    parameters=json.loads(raw)
    for year in (2025,2026):
        metadata=json.loads((FLOW_OUT/str(year)/"metadata.json").read_text())
        assert metadata["expected_games"]==metadata["completed_games"]
        assert metadata["parameter_sha256"]==hashlib.sha256(json.dumps(parameters,sort_keys=True).encode()).hexdigest()
    (FROZEN/"parameters.json").write_bytes(raw)
    manifest=dict(parameter_sha256=hashlib.sha256(raw).hexdigest(),status="Frozen regardless of realism outcome",
        code={str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in paths},
        selection="One final mechanics fit on 2019–2025 decisions/timing; no final-score fitting",
        evaluation="2025 development; 2026 reused evaluation, not a fresh untouched holdout")
    (FROZEN/"manifest.json").write_text(json.dumps(manifest,indent=2))
    comparison=pd.read_csv(FLOW_OUT/"before_after.csv").query("season==2026")
    limits={"drives":(10.4,11.0),"punts":(3.5,3.9),"touchdowns":(2.2,2.5),
            "fg_attempts":(1.8,2.2),"fourth_attempts":(1.5,1.7),"fg_60plus_attempts":(.015,.045)}
    issues=[]
    for metric,(lo,hi) in limits.items():
        value=float(comparison.loc[comparison.metric.eq(metric),"after"].iloc[0])
        if not lo<=value<=hi:issues.append(f"- {metric.replace('_',' ').title()}: **{value:.3f}**, outside reference band {lo}–{hi}.")
    margins=pd.read_csv(FLOW_OUT/"margins.csv").query("season==2026 and variant=='after'")
    for r in margins.itertuples():
        if abs(r.frequency-r.actual_2023_2025)>.015 or (r.margin==10 and r.frequency>.042):
            issues.append(f"- Margin {r.margin}: **{r.frequency:.1%}**, actual {r.actual_2023_2025:.1%} (flagged reference gap).")
    rz=pd.read_csv(FLOW_OUT/"redzone.csv").query("season==2026 and variant=='after'")
    for r in rz.itertuples():
        if abs(r.td_rate-r.actual_td_rate)>.03:
            issues.append(f"- Inside {r.inside} TD rate: **{r.td_rate:.1%}**, actual {r.actual_td_rate:.1%}.")
    for r in comparison.loc[comparison.metric.str.match(r"fg_.*_attempts")].itertuples():
        if abs(r.after-r.actual_2023_2025)>max(.03,.10*r.actual_2023_2025):
            issues.append(f"- {r.metric.replace('_',' ')}: **{r.after:.3f}**, actual {r.actual_2023_2025:.3f}.")
    coverage=pd.read_csv(FLOW_OUT/"player_coverage.csv").query("season==2026 and variant=='after'")
    for r in coverage.itertuples():
        if r.stat.endswith("yards") and not .75<=r.coverage<=.85:
            issues.append(f"- {r.position} {r.stat.replace('_',' ')} interval coverage: **{r.coverage:.1%}**, outside 75–85% diagnostic band.")
    for r in frames["drives"].query("season==2026 and variant=='after'").itertuples():
        band=.03 if r.metric.startswith("ending_") or r.metric=="three_and_out" else .05*r.actual_2019_2025
        if abs(r.engine-r.actual_2019_2025)>band:
            issues.append(f"- Drive {r.metric.replace('_',' ')}: **{r.engine:.3f}**, actual {r.actual_2019_2025:.3f}.")
    for r in frames["third_down"].query("season==2026 and variant=='after'").itertuples():
        if abs(r.conversion-r.actual_2019_2025_conversion)>.03:
            issues.append(f"- Third down, {r.distance_bucket}: **{r.conversion:.1%}**, actual {r.actual_2019_2025_conversion:.1%}.")
    notes="# Frozen Engine - Private Admin Notes\n\nFrozen after the authorized final round. No more realism tuning in Phase 11b.\n\n"
    notes+="Reference bands are practical diagnostic flags, not fitted targets or statistical acceptance tests.\n\n"+"\n".join(issues or ["No listed aggregate flags; this is not proof of full realism."])
    notes+="\n\n2026 has now been inspected repeatedly: this is a reused check, not an untouched holdout. Unknown availability remains unknown with past-only scenarios. The first Phase 11b viewer uses offline-prepared pre-week inputs and one reproducible past-only availability scenario, not live availability or QB overrides. Onside recoveries and return touchdowns are not fully modeled. Three-and-out is a three-play-punt proxy; penalty-earned first downs are not excluded. Hurry-up uses the late trailing/tied proxy, not every no-huddle situation. Pooled 2019–2025 starting-field-position comparisons span different kickoff rules; that difference alone is not evidence of a bug. Official picks and props remain on their existing models."
    (FROZEN/"admin_notes.md").write_text(notes)
    parts=["<!doctype html><meta charset='utf-8'><title>Final frozen realism round</title>",
           "<style>body{font:15px system-ui;margin:35px;max-width:1300px}table{border-collapse:collapse}td,th{padding:7px;border:1px solid #ddd}</style>",
           "<h1>Final mechanics round - frozen</h1><pre style='white-space:pre-wrap'>"+html.escape(notes)+"</pre>",
           "<p>FG distance = offensive distance to goal + 17 yards. Fine five-yard field-position decision bins replace broad bins; first-half decision timing uses time remaining in that half. Clock fits separate first downs and late trailing/tied situations. NFL first downs do not themselves stop the clock. Out-of-bounds clock restart differs late in each half; timeout decisions now respect those stops.</p>"]
    for name,df in frames.items():parts.extend(["<h2>"+name.replace("_"," ").title()+"</h2>",df.to_html(index=False,float_format=lambda v:f"{v:.4f}")])
    for name in ("kick_geometry","final_actual_third","final_actual_clock","before_after","redzone","margins","totals","player_coverage","score_mae"):
        parts.extend(["<h2>"+name.replace("_"," ").title()+"</h2>",pd.read_csv(FLOW_OUT/f"{name}.csv").to_html(index=False,float_format=lambda v:f"{v:.4f}")])
    parts.append("<p>Drive plays exclude kicks; yards are scrimmage yards, excluding penalty yardage. Three-and-out here means a three-scrimmage-play drive ending in a punt; penalty-earned first downs can make this differ from an official three-and-out statistic. Clock groups overlap; hurry means trailing/tied inside two minutes, not all no-huddle plays. Actual third-down bucket codes 0/1/2/3 correspond to 1/2–4/5–9/10+ yards. Source-vintage limitations from the original validation still apply.</p>")
    (FLOW_OUT/"final_report.html").write_text("\n".join(parts))
    print(notes)


if __name__=="__main__":run()
