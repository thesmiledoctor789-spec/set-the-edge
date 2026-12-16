"""Sourced descriptive facts. Missing values remain unavailable."""
from pathlib import Path
import numpy as np
import pandas as pd


QB_RANKED=("time_to_throw","scramble_rate","pressure_rate")


def qb_ranks(q):
    """Each QB row's own rank per stat (None where that row has no value).

    A QB who played for two teams has two rows. Looking the rank up by player
    id read his first row for both, and when that row was blank and the other
    was not, every kit failed with "cannot convert float NaN to integer".
    """
    result={}
    for col in QB_RANKED:
        ranked=q[col].rank(ascending=False,method="min")
        result[col]=[None if pd.isna(v) else int(v) for v in ranked]
    return result


def prepare_facts(bundle,week):
    from src.engine_coverage import narrow_pbp
    from src.engine_intake import cached,join_charting
    season=bundle["season"]
    root=Path(f"data/processed/engine_audit/season_{season}_before_week_{week:02d}")
    q=pd.read_csv(root/"quarterbacks.csv")
    defense=pd.read_csv(root/"team_defense.csv")
    offense=pd.read_csv(root/"team_offense.csv")
    # An empty export (no rows, so no header) means "none available", not a crash.
    def optional(name):
        try:
            return pd.read_csv(root/name)
        except (pd.errors.EmptyDataError,FileNotFoundError):
            print(f"{name} is empty; continuing without those facts",flush=True)
            return pd.DataFrame()
    coverage=optional("coverage_profiles_2026.csv")
    splits=optional("player_coverage_splits.csv")
    rows=[]
    def add(team,subject,label,value,n,source,seasons,unit="",note="",relevance=1,player_id=None):
        if pd.isna(value) or pd.isna(n) or n<=0:return
        rows.append(dict(team=team,subject=subject,label=label,value=float(value),sample_size=float(n),
                         source=source,seasons=seasons,unit=unit,note=note,relevance=float(relevance),
                         player_id=None if player_id is None else str(player_id)))
    ranks=qb_ranks(q)
    for i,r in enumerate(q.to_dict("records")):
        for col,label,den,source,unit in [
            ("time_to_throw","Time To Throw","ngs_attempts","NFL Next Gen Stats passing","seconds"),
            ("scramble_rate","Scramble Rate","dropbacks","nflverse play-by-play","%"),
            ("pressure_rate","Pressure Faced","pfr_pressure_dropbacks","nflverse PFR passing","%")]:
            rank=ranks[col][i]
            add(r["team"],r["player_name"],label,r[col],r[den],source,str(season),unit,
                f"Rank {rank} of {q[col].notna().sum()} observed QBs; through week {week-1}.",2,r["player_id"])
    for r in defense.to_dict("records"):
        for col,label in [("pressure_rate","Defensive Pressure Rate"),("blitz_rate","Defensive Blitz Rate")]:
            add(r["team"],r["team"],label,r[col],r["pfr_pressure_dropbacks"],"nflverse PFR passing, opponent aggregate",str(season),"%",relevance=2)
    for r in coverage.to_dict("records"):
        for col,label in [("man_rate","Man Coverage"),("zone_rate","Zone Coverage"),
                          ("middle_closed_rate","Single High"),("middle_open_rate","Two High")]:
            key="blended_2026_"+col
            rank=int(coverage[key].rank(ascending=False,method="min").loc[coverage.team.eq(r["team"])].iloc[0])
            add(r["team"],r["team"],label,r[key],r["defensive_dropback_proxy_2026"],
                "Owner-uploaded coverage, league-scale calibrated; 2025 participation prior","2025–2026","%",
                f"Rank {rank}/32. Sample is defensive dropback proxy, NOT charted count. Uploaded {r['uploaded_at']}. Other coverage retained.",3)
    p=narrow_pbp(season,["season","week","game_id","play_id","posteam","defteam","play_type",
        "passer_player_id","receiver_player_id","receiver_player_name","pass_attempt","qb_dropback",
        "rush_attempt","qb_kneel","run_location","yards_gained","kick_distance","field_goal_result",
        "kicker_player_id","kicker_player_name"])
    p=p.loc[p.week.lt(week)]
    chart=cached("ftn_charting",season)
    if not chart.empty:
        p=join_charting(p,chart,"ftn")
    for team,g in p.groupby("posteam"):
        attempts=g.loc[g.pass_attempt.eq(1)&g.receiver_player_id.notna()]
        for pid,r in attempts.groupby("receiver_player_id"):
            name=r.receiver_player_name.dropna().iloc[-1] if r.receiver_player_name.notna().any() else str(pid)
            add(team,name,"Target Share",len(r)/max(len(attempts),1),len(attempts),
                "nflverse play-by-play, named targets",str(season),"%","Denominator: named team targets.",2,pid)
            if "ftn__read_thrown" in r:
                observed=pd.to_numeric(r["ftn__read_thrown"],errors="coerce").dropna()
                team_reads=pd.to_numeric(attempts["ftn__read_thrown"],errors="coerce").dropna()
                first_reads=int(team_reads.eq(1).sum())
                add(team,name,"First-Read Target Share",observed.eq(1).sum()/max(first_reads,1),first_reads,
                    "FTN charting read thrown",str(season),"%","Share of named team first-read targets, not all-route first-read opportunity share.",2,pid)
        for pid,r in g.loc[g.qb_dropback.eq(1)].groupby("passer_player_id"):
            col="ftn__is_play_action"
            if col in r:
                observed=pd.to_numeric(r[col],errors="coerce").dropna()
                name=q.loc[q.player_id.eq(pid),"player_name"]
                add(team,name.iloc[0] if len(name) else str(pid),"Play-Action Rate",observed.mean(),len(observed),
                    "FTN charting",str(season),"%",player_id=pid)
        for direction,r in g.loc[g.rush_attempt.eq(1)&g.qb_kneel.ne(1)].groupby("run_location"):
            add(team,team,"Rushing YPC "+str(direction),r.yards_gained.mean(),len(r),"nflverse play-by-play",str(season),"yards",relevance=1)
        kicks=g.loc[g.play_type.eq("field_goal")&g.kick_distance.notna()]
        if len(kicks):
            pid=kicks.kicker_player_id.dropna().iloc[-1]
            kicks=kicks.loc[kicks.kicker_player_id.eq(pid)]
            name=kicks.kicker_player_name.dropna().iloc[-1] if kicks.kicker_player_name.notna().any() else str(pid)
            add(team,name,"Longest FG Made",kicks.loc[kicks.field_goal_result.eq("made"),"kick_distance"].max(),len(kicks),
                "nflverse play-by-play",str(season),"yards","Observed range, not a guarantee.",player_id=pid)
            for low,high in [(0,29),(30,39),(40,49),(50,59),(60,99)]:
                k=kicks.loc[kicks.kick_distance.between(low,high)]
                add(team,name,f"FG Accuracy {low}–{high}",k.field_goal_result.eq("made").mean(),len(k),
                    "nflverse play-by-play",str(season),"%",player_id=pid)
    for r in defense.to_dict("records"):
        for direction in ("left","middle","right"):
            add(r["team"],r["team"],"Allowed YPC "+direction,r["yards_per_carry_"+direction],
                r["carries_"+direction],"nflverse play-by-play",str(season),"yards")
    for r in offense.to_dict("records"):
        add(r["team"],r["team"],"Fourth-Down Go Rate Above Expected",r["fourth_down_go_rate_minus_expected"],
            r["fourth_down_opportunities"],"nflverse decisions, situation-matched historical expectation",str(season),
            "percentage points","Descriptive observed tendency, not a new engine fit.",2)
    # Split IDs link to this game's roster at rendering time.
    for r in splits.to_dict("records"):
        add(None,r["player_name"],r["metric"]+" vs "+r["coverage"],
            r["shrunk_yards_per_opportunity"],r["opportunities"],"nflverse participation coverage + PBP",
            "2022–2025","yards",f"Shrunk with {r['shrinkage_pseudo_opportunities']:g} prior opportunities.",3,r["player_id"])
    from src import simlab_store
    return simlab_store.safe_json(rows)


def catalog(package,official,minimum=30,hide_small=False):
    teams={official["summary"]["home_team"],official["summary"]["away_team"]}
    players={str(p["player_id"]):p for p in official["players"] if not p.get("is_out",False)}
    selected=[]
    for original in package["facts"]:
        row=dict(original);pid=row.get("player_id")
        if pid and pid in players:
            row["team"]=players[pid]["team"];row["subject"]=players[pid]["player_name"]
        elif pid:
            # Kickers are outside the current player layer but remain team facts.
            if not row["label"].startswith(("FG Accuracy","Longest FG")):continue
        if row["team"] not in teams:continue
        small=row["sample_size"]<minimum
        if small and hide_small:continue
        row["small_sample"]=small
        value=row["value"]
        row["display"]=f"{100*value:.1f}%" if row["unit"]=="%" else f"{100*value:+.1f} pp" if row["unit"]=="percentage points" else f"{value:.2f} {row['unit']}"
        relevance=row["relevance"]
        if pid in players:
            p=players[pid]
            relevance+=min(2.,float(p.get("snap_share",0))*2)
            if p.get("is_starting_qb"):relevance+=1.
        if row["label"].startswith("Rushing YPC "):
            direction=row["label"].split()[-1];opp=next(t for t in teams if t!=row["team"])
            other=next((f for f in package["facts"] if f["team"]==opp and f["label"]=="Allowed YPC "+direction),None)
            if other:
                row["display"]+=f" vs {opp} {other['value']:.2f} allowed"
                row["note"]+=f" Opponent allowed sample n={other['sample_size']:g}; same source/season."
                relevance+=abs(row["value"]-other["value"])
        if " vs " in row["label"]:
            opp=next(t for t in teams if t!=row["team"])
            cov="Zone Coverage" if "zone" in row["label"] else "Man Coverage"
            mix=next((f["value"] for f in package["facts"] if f["team"]==opp and f["label"]==cov),0)
            relevance+=4*mix
        row["relevance"]=relevance+(0 if small else .5)
        selected.append(row)
    selected.sort(key=lambda r:-r["relevance"])
    # Diverse matchup suggestions, not seven low-usage players with one split.
    suggested=[];groups=set()
    def category(row):
        label=row["label"]
        if "Coverage" in label or label in ("Single High","Two High"):return "coverage"
        if "YPC" in label:return "run"
        if label.startswith(("FG","Longest")):return "kicking"
        if label.startswith("Fourth"):return "fourth"
        if row.get("player_id") in players and players[row["player_id"]]["position"]=="QB":return "QB"
        if label.startswith("Defensive"):return "defense"
        return "receiver"
    for row in selected:
        group=category(row)
        if group not in groups:
            suggested.append(row);groups.add(group)
        if len(suggested)==7:break
    for row in selected:
        if len(suggested)==7:break
        if row not in suggested:suggested.append(row)
    return selected,suggested
