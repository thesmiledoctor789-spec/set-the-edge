"""Private inference orchestration. No writes, fitting, locks, or publication."""
import copy
import hashlib
import json
import time
import numpy as np
import pandas as pd
from src import simlab
from src.pbp_sim import strength
from src.pbp_sim.phase11b import FROZEN,parameters
from src.pbp_sim.core import simulate
from src.pbp_sim.story_selection import select,conditions,highlights,LABEL
from src.pbp_sim.story_facts import catalog


def fingerprint(inputs):
    return hashlib.sha256(json.dumps(inputs,sort_keys=True,default=str).encode()).hexdigest()


def current_pack(package,game,official):
    b=package["bundle"];home,away=game.home_team,game.away_team
    file=FROZEN/"inputs"/f"kernels_{b['season']}_before_week_{b['week']:02d}_{home}_{away}.json"
    # Deployment kits carry the verified frozen kernel in their private runtime
    # resource release. Never refit the frozen engine to generate a weekly kit.
    pack=copy.deepcopy(package["kernel"]) if "kernel" in package else json.loads(file.read_text())
    projection=official["projection"]
    ratings=b["ratings"].set_index(["season","as_of_week","team"])
    units={(r["team"],r["unit"]):r["missing_index"] for r in official["availability"]["units"]}
    rows=[];warnings=[]
    for side,team,opp in (("home",home,away),("away",away,home)):
        own=ratings.loc[(b["season"],b["week"],team)];defense=ratings.loc[(b["season"],b["week"],opp)]
        people=simlab.roster(b,team)
        if people.empty:raise ValueError(f"{team}: availability is Unknown; refusing zero-absence substitution")
        qb=official["inputs"]["qbs"][team]
        match=people.loc[people.player_name.eq(qb)&people.position.eq("QB")]
        if len(match)!=1:raise ValueError("Current QB identity cannot be uniquely resolved")
        pid=str(match.iloc[0].player_id)
        row=dict(team=team,qb_id=pid,own_off_pass=own.off_pass,opp_def_pass=defense.def_pass,
            own_off_rush=own.off_rush,opp_def_rush=defense.def_rush,
            own_qb_delta=projection[side+"_qb_delta"],own_qb_rating=projection[side+"_starter_qb_rating"],
            own_success_rate=own.success_rate,opp_success_rate=defense.success_rate,
            own_neutral_pass_rate=own.neutral_pass_rate,own_plays_per_game=own.plays_per_game)
        for key in ("qb_completion","qb_scramble","qb_ttt","off_pressure","def_pressure","def_blitz"):
            ctx=package["context"][key]
            identity=pid if key.startswith("qb_") else team if key=="off_pressure" else opp
            row[key]=float(ctx["values"].get(identity,ctx["league"]))
            if identity not in ctx["values"]:warnings.append(f"{team} {key}: league default, no identity-matched sample.")
        for feature,t,u in (("missing_OL",team,"OL"),("missing_EDGE",opp,"EDGE"),("missing_IDL",opp,"IDL")):
            value=units.get((t,u))
            if value is None or not np.isfinite(value):raise ValueError(f"{t} {u} availability Unknown")
            row[feature]=float(value)
        rows.append(row)
    pack=strength.attach(pack,package["heads"],pd.DataFrame(rows))
    for team,opp in ((home,away),(away,home)):
        t=pack["teams"][team]
        t["personnel"]=copy.deepcopy(package["personnel"].get(team,{}))
        players={str(p["player_id"]):p for p in official["players"] if p["team"]==team}
        for role,profile in t["personnel"].items():
            weights=[]
            for pid,weight in zip(profile["ids"],profile["shares"]):
                p=players.get(str(pid))
                out=p is None or p.get("is_out",False) or (p.get("position")=="QB" and str(pid)!=t["qb_id"])
                multiplier=next((float(o.get("share_multiplier",1)) for o in official["inputs"].get("players",[])
                                 if o["team"]==team and p and o["player_name"]==p["player_name"]),1.)
                weights.append(0. if out else weight*multiplier)
            if not sum(weights):raise ValueError(f"{team}: no observed {role} profile for current active players")
            # Apply reductions through the same position-first transfer policy
            # as official allocations, retaining directional weights per player.
            from src.player_availability import redistribute, ALLOC_SHARES
            ids = list(dict.fromkeys(str(pid) for pid in profile["ids"]))
            raw = np.asarray(profile["shares"], float)
            active_raw = []
            for pid in ids:
                p = players.get(pid)
                out = p is None or p.get("is_out", False) or (
                    p.get("position") == "QB" and pid != str(t["qb_id"]))
                multiplier = next((float(o.get("share_multiplier", 1.)) for o in official["inputs"].get("players", [])
                                   if o["team"] == team and p and o["player_name"] == p["player_name"]), 1.)
                base = float(raw[np.array([str(x) == pid for x in profile["ids"]])].sum())
                # Retain directional efficiency evidence, but use the corrected
                # personal usage from the official input layer for WR/TE runs
                # and no-history depth targets, not a pooled profile default.
                if p and ((role == "rusher" and p["position"] in ("WR", "TE")) or
                          (role == "receiver" and p.get("role") in ("WR3", "WR4+", "TE2", "RB2", "RB3+"))):
                    field = "carry_share" if role == "rusher" else "target_share"
                    personal = float(p.get(field, 0.))
                    direction_mask = np.array([str(x) == pid for x in profile["ids"]])
                    raw[direction_mask] *= personal / base if base else 0.
                    base = personal if base else 0.
                active_raw.append(dict(player_id=pid, player_name=p["player_name"] if p else pid,
                                       position=p["position"] if p else "OTHER", is_out=out,
                                       role=p.get("role", "") if p else "",
                                       career_carries=p.get("career_carries", np.nan) if p else np.nan,
                                       career_targets=p.get("career_targets", np.nan) if p else np.nan,
                                       share_multiplier=multiplier, base=base))
            allocation = pd.DataFrame(active_raw)
            field = "carry_share" if role == "rusher" else "target_share"
            for col in ALLOC_SHARES:
                allocation["_unscaled_" + col] = allocation.base if col == field else 0.
                allocation[col] = allocation["_unscaled_" + col] * allocation.share_multiplier
            adjusted, _ = redistribute(allocation)
            factors = {pid: float(adjusted.loc[i, field] / row["base"]) if row["base"] else 0.
                       for i, (pid, row) in enumerate(zip(ids, active_raw))}
            profile["shares"] = [float(w * factors[str(pid)]) for pid,w in zip(profile["ids"], raw)]
        mix=package["coverage"]["receiver"]["mix"].loc[opp]
        qb=package["coverage"]["quarterback"]
        factor=sum(float(mix.get(c,0))*qb["effects"].get((t["qb_id"],c),1.) for c in ("man","zone","other"))
        profile=t["personnel"].get("receiver")
        if profile:
            f=package["coverage"]["receiver"]
            ratios=[sum(float(mix.get(c,0))*f["effects"].get((pid,c),1.) for c in ("man","zone","other")) for pid in profile["ids"]]
            profile["means"]=(np.asarray(profile["means"])*ratios).tolist()
        # The release kernel may have been saved for a different matchup.
        # Its two featured teams have this metadata; other teams need the same
        # current, already-fitted coverage input initialized here.
        t.setdefault("coverage_context", {})["efficiency_factor"]=factor
        from src.qb_rushing_profile import attach_engine
        attach_engine(t, b["players"], b["season"], b["week"])
    pack["decision_policy_version"] = 2
    from src.situational_usage import POLICIES, engine_shares
    if official.get("player_usage_policy") in POLICIES:
        for team in (home,away):
            people = [p for p in official["players"] if p["team"]==team]
            for role, profile in pack["teams"][team].get("personnel",{}).items():
                profile["situational_shares"] = engine_shares(profile, people, role)
    # There is no fitted weather coefficient in the frozen flow engine.
    warnings.append("Weather affects official projections; the frozen flow engine has no direct weather/roof mechanism.")
    warnings.append("Frozen flow models OL/EDGE/IDL indices; other-unit absences affect official numbers and active-player allocation, not new flow coefficients.")
    pack["flow_parameters"]=parameters()[0]
    return pack,warnings


def generate(package,game_id,inputs,seed=1102,minimum=30,hide_small=False):
    start=time.perf_counter();b=package["bundle"];joint={}
    official=simlab.simulate(b,game_id,inputs,check_kickoff=False,joint_sink=joint)
    game=simlab.fixture(b,game_id)
    pack,warnings=current_pack(package,game,official)
    from src.pbp_sim.story_selection import select_pool
    batch,selection=select_pool(pack,game.home_team,game.away_team,official,
                     b["players"].history,b["season"],b["week"],joint,seed=seed)
    seed=selection["batch_seed"]
    replay=simulate(pack,game.home_team,game.away_team,sims=selection["batch_sims"],seed=seed,
                    trace_index=selection["index"])
    from src.pbp_sim.replay_checks import validate_scores, validate_draws
    validate_draws(batch["draws"], replay["draws"], game.home_team, game.away_team)
    selected = batch["draws"].iloc[selection["index"]]
    validate_scores(replay["play_log"], game.home_team, game.away_team,
                    {game.home_team: selected.home_points, game.away_team: selected.away_points})
    from src.pbp_sim.story_review import pairings,roster_review
    facts,suggested=pairings(package,official,minimum)
    return dict(label=LABEL,game_id=game_id,home=game.home_team,away=game.away_team,
                official=official,selection=selection,panel_players=selection["panel_players"],play_log=replay["play_log"],
                team_stats=batch["draws"].iloc[selection["index"]].to_dict(),
                facts=facts,suggested=suggested,conditions=conditions(official,joint),
                highlights=highlights(replay["play_log"],players=official["players"]),
                roster_review=roster_review(b,official),warnings=warnings,seed=seed,
                engine_sims=selection["total_candidates"],official_sims=len(joint["teams"]),input_hash=fingerprint(inputs),
                freeze=parameters()[1]["parameter_sha256"],seconds=time.perf_counter()-start)


def scenario(package,story,player_id):
    original=story["official"];b=package["bundle"]
    player=next(p for p in original["players"] if str(p["player_id"])==str(player_id))
    inputs=copy.deepcopy(original["inputs"])
    if player["position"]=="QB":
        backups=[p for p in original["players"] if p["team"]==player["team"] and
                 p["position"]=="QB" and str(p["player_id"])!=str(player_id) and not p.get("is_out")]
        if not backups:raise ValueError("No available backup QB in the official player layer; choose a reviewed starter in Current Game Inputs.")
        backup=max(backups,key=lambda p:p.get("snap_share",0))
        inputs["qbs"][player["team"]]=backup["player_name"]
    inputs["players"]=[r for r in inputs.get("players",[]) if not(
        r["team"]==player["team"] and r["player_name"]==player["player_name"])]
    inputs["players"].append(dict(team=player["team"],player_name=player["player_name"],
                                 status="out",tier="",share_multiplier=1.))
    result=simlab.simulate(b,story["game_id"],inputs,check_kickoff=False)
    stat="passing_yards" if player["position"]=="QB" else "rushing_yards" if player["position"]=="RB" else "receiving_yards"
    field={"rushing_yards":"rush_yards_median","passing_yards":"pass_yards_median"}.get(stat,stat+"_median")
    baseline={str(p["player_id"]):p for p in original["players"]}
    candidates=[p for p in result["players"] if p["team"]==player["team"] and
                p["position"]==player["position"] and str(p["player_id"])!=str(player_id) and not p.get("is_out",False)]
    replacement=max(candidates,key=lambda p:p.get(field,0)-baseline.get(str(p["player_id"]),{}).get(field,0)) if candidates else None
    return dict(player=player["player_name"],team=player["team"],
        home_win_probability=result["summary"]["win_probability_home"],
        baseline_home_win_probability=original["summary"]["win_probability_home"],
        replacement=None if replacement is None else dict(name=replacement["player_name"],stat=stat,
            median=replacement.get(field),before=baseline.get(str(replacement["player_id"]),{}).get(field)),
        note=("Backup QB selected by highest observed snap share among available backups; review starter assumptions."
              if player["position"]=="QB" else
              "Largest same-position median increase; opportunity redistribution, not a depth-chart guarantee."))
