"""As-of empirical kernels for the independent play-by-play beta.

No official model is fitted, loaded, written or published by this module.
"""
from datetime import datetime, timezone
from pathlib import Path
import json

import numpy as np
import pandas as pd

from src import config
from src.engine_coverage import narrow_pbp
from src.engine_intake import cached, join_charting
from src.engine_tables import num, scrimmage

DIRECTORY = config.PROCESSED_DIR / "pbp_beta"
COLUMNS = """game_id play_id season week season_type posteam defteam play_type no_play
two_point_attempt qb_dropback pass_attempt rush_attempt qb_scramble qb_kneel qb_spike
down ydstogo yardline_100 score_differential game_seconds_remaining qtr no_huddle
pass_oe passer_player_id passer_player_name receiver_player_id receiver_player_name
rusher_player_id rusher_player_name complete_pass passing_yards air_yards yards_after_catch
yards_gained sack interception fumble_lost penalty penalty_team penalty_yards
kick_distance field_goal_result kicker_player_id kicker_player_name return_yards touchback
run_location out_of_bounds""".split()


def situation(down, distance, yardline, clock, margin):
    """Fixed situational bins, shared by fitting and inference."""
    return (np.asarray(down).astype(int).clip(1, 4)-1)*120 + (
        np.digitize(distance, [2, 5, 10])*30 +
        np.digitize(yardline, [20, 40, 60])*6 +
        (np.asarray(clock) <= 120).astype(int)*3 +
        np.digitize(margin, [-3, 4]))


def history(season, week):
    frames = []
    for year in range(2018, season+1):
        p = narrow_pbp(year, COLUMNS)
        if p.empty:
            raise ValueError(f"Missing {year} PBP; no silent training fallback")
        p = p.loc[p.season_type.eq("REG")]
        if year == season:
            p = p.loc[p.week.lt(week)]
        if p.empty:
            continue
        if year <= 2025:
            chart = cached("participation", year)
            if not chart.empty:
                chart = chart[[c for c in ("nflverse_game_id", "play_id", "was_pressure",
                    "time_to_throw", "defense_man_zone_type", "defense_coverage_type") if c in chart]]
                p = join_charting(p, chart, "part")
        if year >= 2022:
            chart = cached("ftn_charting", year)
            if not chart.empty:
                chart = chart[[c for c in ("nflverse_game_id", "nflverse_play_id",
                                           "read_thrown", "is_throw_away", "n_defense_box") if c in chart]]
                p = join_charting(p, chart, "ftn")
        frames.append(p)
    result = pd.concat(frames, ignore_index=True)
    assert ((result.season < season) | ((result.season == season) & (result.week < week))).all()
    result["weight"] = np.where(result.season.eq(season), 3., 1.)
    return result


def mean(frame, column, fallback=0):
    values = num(frame, column)
    good = values.notna()
    return float(np.average(values.loc[good], weights=frame.loc[good, "weight"])) if good.any() else float(fallback)


def histogram(frame, column, low, high):
    values = num(frame, column)
    good = values.notna()
    if not good.any():
        raise ValueError(f"No observed distribution for {column}")
    counts = np.bincount(np.rint(values.loc[good]).astype(int).clip(low, high)-low,
                         weights=frame.loc[good, "weight"], minlength=high-low+1)
    return {"low":low, "cdf":(counts.cumsum()/counts.sum()).tolist()}


def fit(season=2026, week=9):
    p = history(season, week)
    calls = p.loc[p.season.ge(2019) & p.play_type.isin(["pass","run","punt","field_goal"]) &
                  num(p,"no_play").ne(1) & num(p,"qb_kneel").ne(1) & num(p,"qb_spike").ne(1) &
                  num(p,"down").notna() & num(p,"yardline_100").notna()].copy()
    calls["cell"] = situation(num(calls,"down"), num(calls,"ydstogo"),
                             num(calls,"yardline_100"), num(calls,"game_seconds_remaining"),
                             num(calls,"score_differential").fillna(0))
    calls["action"] = np.where(num(calls,"qb_dropback").eq(1), "pass",
                              np.where(calls.play_type.eq("run"),"run",calls.play_type))
    actions = ["pass","run","punt","field_goal"]
    observed = calls.pivot_table(index="cell",columns="action",values="weight",aggfunc="sum",fill_value=0)
    # Prior by down, not a fixed fourth-down policy or future observations.
    policy = np.zeros((480,4))
    down_priors = {}
    for down, group in calls.groupby("down"):
        prior = group.groupby("action").weight.sum().reindex(actions,fill_value=0).to_numpy(float)
        down_priors[int(down)] = prior/prior.sum()
    for cell in range(480):
        prior = down_priors[cell//120+1]
        counts = observed.loc[cell].reindex(actions,fill_value=0).to_numpy(float) if cell in observed.index else np.zeros(4)
        policy[cell] = (counts+40*prior)/(counts.sum()+40)
    live = p.loc[scrimmage(p) & num(p,"qb_kneel").ne(1) & num(p,"qb_spike").ne(1)]
    db = live.loc[num(live,"qb_dropback").eq(1)]
    runs = live.loc[num(live,"rush_attempt").eq(1) & num(live,"qb_scramble").ne(1)]
    complete = db.loc[num(db,"complete_pass").eq(1)]
    pressured = num(db,"part__was_pressure")
    pressure_effects = {}
    for label, selected in (("pressure",db.loc[pressured.eq(1)]),("clean",db.loc[pressured.eq(0)])):
        if selected.empty:
            raise ValueError(f"No historical {label} observations")
        pressure_effects[label] = {key:mean(selected,key) for key in
            ("sack","qb_scramble","complete_pass","interception","ftn__is_throw_away")}
        pressure_effects[label]["observed_dropbacks"] = len(selected)
    marginal = {key:mean(db,key) for key in
                ("sack","qb_scramble","complete_pass","interception","ftn__is_throw_away")}
    # Pressure-labelled participation is not a representative sample of every
    # PBP outcome (especially sacks). Preserve its conditional RELATIVE effect,
    # while calibrating the mixture to complete PBP marginal event frequencies.
    pressure_rate = float(pressured.dropna().mean())
    for key in marginal:
        mixture = pressure_rate*pressure_effects["pressure"][key] + (
            1-pressure_rate)*pressure_effects["clean"][key]
        if mixture > 0:
            for label in ("pressure","clean"):
                pressure_effects[label][key] *= marginal[key]/mixture
    players = {}
    for kind, idcol, namecol, selected in (
        ("receiver","receiver_player_id","receiver_player_name",db.loc[num(db,"pass_attempt").eq(1)]),
        ("rusher","rusher_player_id","rusher_player_name",runs),
        ("qb","passer_player_id","passer_player_name",db)):
        league_yards = mean(selected,"yards_gained")
        league_complete = mean(selected,"complete_pass")
        league_air = mean(selected,"air_yards")
        league_yac = mean(selected,"yards_after_catch")
        for pid,g in selected.dropna(subset=[idcol]).groupby(idcol):
            n = float(g.weight.sum())
            last = g.sort_values(["season","week"]).iloc[-1]
            record = players.setdefault(str(pid),{})
            last_seen = int(last.season)*100+int(last.week)
            if last_seen >= record.get("last_seen",0):
                record.update(name=str(last[namecol]),team=str(last.posteam),last_seen=last_seen)
            record[kind] = dict(opportunities=len(g),
                yards=(n*mean(g,"yards_gained")+100*league_yards)/(n+100),
                complete_rate=(n*mean(g,"complete_pass")+100*league_complete)/(n+100),
                air_yards=(n*mean(g,"air_yards")+100*league_air)/(n+100),
                yac=(n*mean(g,"yards_after_catch")+100*league_yac)/(n+100),
                first_read_share=mean(g.assign(first_read=num(g,"ftn__read_thrown").eq(1).where(
                    num(g,"ftn__read_thrown").notna())), "first_read", 0),
                sack_rate=(n*mean(g,"sack")+100*marginal["sack"])/(n+100),
                scramble_rate=(n*mean(g,"qb_scramble")+100*marginal["qb_scramble"])/(n+100))
            raw = g.get("part__defense_man_zone_type",pd.Series("",index=g.index)).fillna("").str.upper()
            for coverage in ("man","zone"):
                group = g.loc[raw.isin([coverage.upper(),coverage.upper()+"_COVERAGE"])]
                m = float(group.weight.sum())
                record[kind][coverage+"_yards"] = (
                    m*mean(group,"yards_gained")+200*record[kind]["yards"])/(m+200)
    fg = p.loc[p.play_type.eq("field_goal") & num(p,"kick_distance").notna()].copy()
    fg["made"] = fg.field_goal_result.eq("made").astype(float)
    fg["distance_bin"] = (num(fg,"kick_distance")//5).astype(int)
    fg_rate = {str(i): (float(g.loc[g.made.eq(1),"weight"].sum())+2*mean(fg,"made")) /
               (float(g.weight.sum())+2) for i,g in fg.groupby("distance_bin")}
    teams = {}
    for team,g in live.groupby("posteam"):
        recent = g.loc[g.season.eq(season)]
        if recent.empty:
            recent = g.loc[g.season.eq(season-1)]
        n = len(recent)
        w = n/(n+250)
        games = recent.groupby("game_id").yards_gained.mean()
        teams[team] = dict(pass_offset=w*(mean(recent,"pass_oe")/100),
            no_huddle=w*mean(recent,"no_huddle")+(1-w)*mean(live,"no_huddle"),
            fumble_rate=w*mean(recent,"fumble_lost")+(1-w)*mean(live,"fumble_lost"),
            efficiency_sigma=float(np.clip(games.std()/max(games.mean(),1), .02,.25)) if len(games)>1 else .1,
            run_direction={str(k):float(v) for k,v in recent.loc[num(recent,"rush_attempt").eq(1),
                "run_location"].value_counts(normalize=True).items()},
            source_games=int(recent.game_id.nunique()))
    pack = dict(schema=1, status="training kernels only; simulation engine not validated",
        season=season,before_week=week,generated_at=datetime.now(timezone.utc).isoformat(),
        max_training_season=int(p.season.max()),max_training_week=int(p.loc[p.season.eq(p.season.max()),"week"].max()),
        timing_limit="Game-week as-of filtering; revised source files are not archived publication-time snapshots",
        play_call_training_start=2019,pressure_training_start=2018,current_season_weight=3,
        actions=actions,policy=policy.tolist(),teams=teams,players=players,
        pressure_effects=pressure_effects,marginal_event_rates=marginal,
        pressure_rate=pressure_rate,
        yards=dict(air=histogram(complete,"air_yards",-10,70),
                   yac=histogram(complete,"yards_after_catch",-10,90),
                   rush=histogram(runs,"yards_gained",-15,99),
                   sack=histogram(db.loc[num(db,"sack").eq(1)],"yards_gained",-30,0),
                   scramble=histogram(db.loc[num(db,"qb_scramble").eq(1)],"yards_gained",-10,80)),
        field_goal_rates=fg_rate)
    DIRECTORY.mkdir(parents=True,exist_ok=True)
    target = DIRECTORY/f"kernels_{season}_before_week_{week:02d}.json"
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(pack, allow_nan=False))
    temporary.replace(target)
    return pack


if __name__ == "__main__":
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season",type=int,default=2026)
    parser.add_argument("--week",type=int,default=9)
    args=parser.parse_args()
    pack=fit(args.season,args.week)
    print(json.dumps({k:pack[k] for k in ("status","season","before_week","max_training_season","max_training_week")}))
