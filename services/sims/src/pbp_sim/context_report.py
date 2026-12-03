"""Self-contained private acceptance report; does not publish anything."""
import argparse
import html
import json
from pathlib import Path
import pandas as pd


def write_report(directory):
    path=Path(directory)
    summary=json.loads((path/"summary.json").read_text())
    baseline=json.loads((path.parent/"bias-baseline/summary.json").read_text())
    metrics=["raw_sd","reference_sd","correlation","slope_raw_on_reference",
             "point_bias","passing_yard_bias","rushing_yard_bias","within_three"]
    comparison=pd.DataFrame({
        "Metric":metrics,
        "2025 baseline":[baseline["2025"][k] for k in metrics],
        "2025 current":[summary["2025"][k] for k in metrics],
        "Week 9 current":[summary["week9"][k] for k in metrics]})
    checks=pd.DataFrame(list(summary["checks"].items()),columns=["Check","Passed"])
    wiring=pd.read_csv(path/"wiring.csv")
    wiring["status"]=wiring.status.replace({"barely moves":"Used; near league mean"})
    tuning=json.loads((path/"tuning.json").read_text())
    def table(frame):
        return frame.to_html(index=False,border=0,float_format=lambda x:f"{x:.4f}",na_rep="—")
    body=f"""<h1>Private PBP acceptance recheck</h1>
    <p><strong>Acceptance: {"PASS" if summary["acceptance_passed"] else "FAIL"}.</strong>
    {html.escape(summary["downstream_validation"])}.</p>
    <h2>Raw results</h2>{table(comparison)}{table(checks)}
    <p>2025: 544 team-games, 1,000 draws per game. Week 9: 30 team-games,
    5,000 draws per game. Within-three values are fractions. Bias = raw minus reference.
    Raw means are measured before anchoring.</p>
    <h2>Swap test</h2>{table(pd.read_csv(path/"swap.csv"))}
    <h2>Estimation and boundaries</h2>
    <p>Penalties use chronological opportunity-weighted observed-play losses.
    Week 9 tuning uses 2023–2025; 2025 forecasts tune on 2023–2024.
    Reference-model points were not fitting targets. Original fitted models,
    official picks, grading and public pages are unchanged.</p>
    <p>Neutral pace is measured, not assumed. QB completion, scramble and time
    to throw; PFR pressure/blitz; Phase 8 OL/EDGE/IDL absences; coverage;
    fourth-down choices; and kicker curves are wired into the private engine.
    Conversion residuals change sampled gain probabilities, not final scores.</p>
    <p>QB coverage YPA controls the team matchup factor. Receiver coverage YPT
    controls relative receiver weights without double-counting the team factor.
    Coverage player splits use pre-cutoff 2022–2025 participation. Historical
    runs never consume the private 2026 coverage upload.</p>
    <h2>Source limitations</h2>
    <p>The refreshed 2026 PFR feed still contains only one Week 8 game; most
    teams' pressure/blitz samples end earlier. Missing training joins are excluded,
    not assigned zero absences. Historical availability uses the approved
    zero-snap proxy, not archived injury reports. Fourth-down expectations
    condition on distance and field position, not a complete clock/score policy.
    Man/zone/other are wired; shell mix is not a separate scheme effect.</p>
    <h2>Selected outcome penalties</h2>
    {table(pd.DataFrame(list(tuning["team"]["alphas"].items()),columns=["Outcome","Penalty"]))}
    <h2>LV @ SF and HOU @ LAC wiring</h2>
    <p>“Near league mean” still means used. N and prior strengths describe the
    corresponding source estimates; cold-start player splits use overall priors.
    Field-goal bins are five-yard distance intervals.</p>{table(wiring)}"""
    document="""<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Private PBP acceptance recheck</title>
    <style>body{font:15px/1.5 system-ui;margin:32px;color:#172431}
    h1,h2{color:#133c47}table{border-collapse:collapse;max-width:100%;font-size:13px}
    th,td{text-align:left;padding:7px;border-bottom:1px solid #d9e2e6}
    th{background:#eaf1f3}p{max-width:1050px}h2{margin-top:32px}</style>
    <body>"""+body+"</body></html>"
    out=path/"report.html";out.write_text(document)
    return out


if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("directory")
    print(write_report(parser.parse_args().directory))
