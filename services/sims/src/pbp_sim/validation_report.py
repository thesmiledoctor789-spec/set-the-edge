"""Build a private, self-contained report from completed validation files."""
import json
from html import escape
import pandas as pd
from src import config
from src.pbp_sim.actual_validation import OUT


def player_summaries():
    path=OUT/"player_games.csv"
    if not path.exists():return
    frame=pd.read_csv(path);rows=[]
    for population,selected in (("all_bounded_candidates",frame),
                                 ("converged_only",frame.loc[frame.converged])):
        for (year,role,stat),g in selected.groupby(["season","role","stat"]):
            paired=g.loc[g.engine_median.notna()&g.baseline_median.notna()&g.actual.notna()]
            for model in ("engine","baseline"):
                rows.append(dict(population=population,season=year,role=role,stat=stat,model=model,
                    selected=len(g),n=len(paired),forecast_coverage=len(paired)/len(g),
                    mae=(paired[model+"_median"]-paired.actual).abs().mean(),
                    coverage=(paired.actual.ge(paired[model+"_p10"])&paired.actual.le(paired[model+"_p90"])).mean(),
                    converged_fraction=g.converged.mean()))
    pd.DataFrame(rows).to_csv(OUT/"player_metrics.csv",index=False)


def run():
    scores=pd.read_csv(OUT/"scores.csv")
    games=pd.read_csv(OUT/"holdout_games.csv")
    from src.pbp_sim.availability_sensitivity import run as sensitivity
    sensitivity_counts,sensitivity_scores=sensitivity()
    def table(frame):
        return frame.to_html(index=False,border=0,na_rep="-",float_format=lambda x:f"{x:.3f}")
    body=["<h1>Sunday Ledger - private actual-results validation</h1>",
        "<p>The engine calibration is frozen. This report does not change official picks, grading or public pages.</p>",
        "<h2>Holdout design</h2><p>2025 Weeks 9–18: 151 games. 2026 Weeks 1–8: 121 games. "
        "Each raw forecast uses 1,000 simulations: four past-only availability scenarios of 250 draws. "
        "Unknown availability remains Unknown, not zero absences. Historical target-game participation "
        "is excluded from forecast availability. Past-game zero-snap observations may inform subsequent priors.</p>"
        "<p>QB identities and ratings use pre-week snapshots. Current-season coverage uploads are not used "
        "retroactively. Realized kickoff weather is withheld. Fitting uses prior seasons/weeks, with unchanged "
        "algorithms. This is event-cutoff walk-forward evaluation; historical API publication-vintage snapshots "
        "are not available to certify the exact release time of every statistic.</p>",
        "<h2>Points, margin and total MAE</h2>",
        table(scores[["cohort","model","games","points_mae","margin_mae","total_mae"]]),
        "<p>Points MAE averages both team-score errors. Closing implied team scores are (total ± spread)/2. "
        "The blend averages engine and team-model margin/total forecasts; it is not fitted.</p>",
        "<h2>ATS and over/under</h2><p>Selection follows forecast minus closing line; zero edges are no-bets. "
        "Wilson intervals are 95%, expressed in percent, and exclude pushes. The closing line itself has no "
        "directional edge against itself, so its 0–0 entries mean not applicable.</p>",
        table(scores[["cohort","model","ATS_wins","ATS_losses","ATS_pushes","ATS_wilson_low","ATS_wilson_high",
                      "OU_wins","OU_losses","OU_pushes","OU_wilson_low","OU_wilson_high"]]),
        "<h2>Win-probability calibration</h2><p>Actual ties are excluded consistently. Closing probabilities "
        "are de-vigged two-sided moneylines. Engine probabilities count simulated ties as half a win. "
        "Team probability methods are inventoried below; the blend was requested for margin/total only.</p>",
        table(scores[["cohort","model","prob_games","brier"]]),
        table(games.groupby(["cohort","team_probability_method"]).size().rename("games").reset_index()),
        table(pd.read_csv(OUT/"calibration.csv")),
        "<h2>Realism</h2><p>This is a posterior-predictive realism diagnostic: the current Week 9 raw engine "
        "(15 games, 5,000 simulations each) versus pooled actual 2023–2025 regular-season games. It is not "
        "a matched-schedule retrospective simulation of those three seasons. A separate matched 2025 "
        "Weeks 9–18 comparison is included from the actual holdout simulations. Counts are per team-game; "
        "margin frequencies use absolute final margins. No settings were tuned after this comparison.</p>",
        table(pd.read_csv(OUT/"realism.csv").pivot(index="metric",columns="population",values="value").reset_index())]
    body+=["<h2>Sensitivity: exclude Unknown pregame availability</h2>",
        "<p>This second holdout view excludes games recorded as Unknown, including games evaluated with "
        "past-only availability scenarios. Missing status is also excluded conservatively. No scenarios "
        "or complete postgame rosters are reclassified as known pregame availability.</p>",
        table(sensitivity_counts),
        "<p>In this completed run all 272 games were classified Unknown. None remain. Consequently MAE, "
        "calibration, ATS/O/U records, Wilson intervals and player accuracy on this subset are not estimable. "
        "A blank metric is not a zero error or a 0–0 betting record. This does not establish robustness "
        "on known-availability games; that requires qualifying archived pregame availability inputs.</p>",
        table(sensitivity_scores)]
    anchors=pd.read_csv(OUT/"week9_anchoring.csv")
    point=anchors.loc[anchors.stat.eq("points")]
    body+=["<h2>Week 9 anchoring</h2>",
        f"<p>{int(point.converged.sum())}/{int(point.eligible.sum())} eligible team-games converged; "
        f"{len(point)-int(point.eligible.sum())} team-games were ineligible. Bounds remain 0.75–1.25. "
        "A successful eligible side does not mean both sides of the game converged.</p>",table(anchors)]
    if (OUT/"player_metrics.csv").exists():
        player_rows=pd.read_csv(OUT/"player_games.csv")
        body+=["<h2>Player comparison against actuals</h2>",
            f"<p>{player_rows.game_id.nunique()} games; {len(player_rows)} selected player-stat forecasts; "
            f"{int(player_rows.engine_median.isna().sum())} engine stat forecasts were not emitted. "
            "These are reported as unavailable, not assumed to be zero.</p>",
            "<p>Both models use the same pregame meaningful-player cohort. "
            "MAE uses projected medians. Metrics use paired available forecasts; selected counts and forecast coverage expose missing engine "
            "lines. No selection uses actual snaps. Engine results include bounded candidates that failed "
            "convergence: all-candidate and converged-only tables are separate, and failures are not called anchored. "
            "Original player-layer priors, dispersion and QB exit/start settings are unchanged. "
            "CB adjustments use expected past-only unit indices. Injury statuses use prior reports/reserve rosters.</p>",
            table(pd.read_csv(OUT/"player_metrics.csv"))]
        gaps=pd.read_csv(OUT/"player_gaps.csv")
        body+=["<h3>Player evaluation gaps</h3>",table(gaps)]
    meta=json.loads((OUT/"demo_metadata.json").read_text())
    dist=pd.read_csv(OUT/"demo_score_team_distribution.csv").rename(columns={"Unnamed: 0":"stat"})
    players=pd.read_csv(OUT/"demo_player_lines.csv")
    roster=pd.read_parquet(config.RAW_DIR/"weekly_rosters_2026.parquet")
    roster=roster.loc[roster.week.lt(9)].sort_values("week").drop_duplicates("gsis_id",keep="last")
    name=next((c for c in ("full_name","player_name","football_name") if c in roster),None)
    if name:players["name"]=players.player_id.map(roster.set_index("gsis_id")[name])
    players.to_csv(OUT/"demo_player_lines_named.csv",index=False)
    body+=["<h2>LV @ SF: 5,000-simulation bounded candidate</h2>",
        f"<p>Core run: {meta['seconds']:.2f} seconds in the workspace, not deployment-verified. "
        "Check side-specific convergence above. The example is not a locked pick.</p>",
        table(dist[["stat","mean","std","10%","50%","90%"]]),
        "<h3>Largest yardage lines</h3>",
        table(players.loc[players.stat.isin(["passing_yards","receiving_yards","rushing_yards"])]
              .sort_values(["team","mean"],ascending=[True,False]).groupby("team").head(12)),
        "<h3>Play-log preview</h3>",table(pd.read_csv(OUT/"demo_play_log.csv").head(35)),
        "<h2>Input audit and source limitations</h2><p>QB completion, scramble and time-to-throw; team PFR "
        "pressure/blitz; OL/EDGE/IDL availability; man/zone/other coverage and player splits; fourth-down "
        "go-over-expected; and individual kicker curves (last observed pre-cutoff kicker) are wired. League values are shrinkage/cold-start "
        "priors, not blanket replacements. Shell mix is not a separate scheme effect; the fourth-down "
        "tendency is not a complete clock/score-aware coaching model.</p>"
        "<p>The cached PFR feed used here contains only one Week 8 game. The roster cache formerly stopped "
        "at Week 7; its update now supplies all 28 Week 8 team snapshots. Fixed games: CAR–GB, BAL–BUF, "
        "TEN–CIN, ARI–DAL, MIN–DET, IND–JAX, LV–NYJ, CLE–PIT, ATL–TB, LAC–LA, KC–DEN, NE–MIA, "
        "PHI–WAS, CHI–SEA. Complete historical rosters do not turn postgame participation into pregame "
        "injury reports.</p>"]
    wiring=config.PROCESSED_DIR/"pbp_beta/conversion-evaluation/wiring.csv"
    body.append(table(pd.read_csv(wiring)))
    html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Private NFL validation</title><style>body{font:15px/1.5 system-ui;margin:32px;color:#162932}h1,h2{color:#154d58}p{max-width:1050px}table{border-collapse:collapse;font-size:12px;margin:18px 0}td,th{text-align:left;padding:6px;border-bottom:1px solid #d9e1e5}th{background:#edf3f5}h2{margin-top:34px}</style><body>'+''.join(body)+"</body></html>"
    (OUT/"report.html").write_text(html)


if __name__=="__main__":run()
