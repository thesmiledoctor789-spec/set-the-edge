"""Vectorized research game-state kernel; not an official prediction path.

This core is deliberately not exposed as the completed beta: player allocation,
input adaptation, anchoring and acceptance validation are separate requirements.
"""
import time
import os
import numpy as np
import pandas as pd
from src.pbp_sim.training import situation

COUNTERS = ("points", "passing_yards", "rushing_yards", "plays", "dropbacks",
            "sacks", "scrambles", "punts", "fg_attempts", "fg_makes",
            "fourth_attempts", "turnovers", "drives", "touchdowns", "completions",
            "designed_rush_yards", "designed_rush_attempts")


def score_aware_actions(actions, uniform, probabilities, down, half_clock, timeouts,
                        ids, offense, inbounds, quarter, overtime, differential):
    half_ending = (half_clock <= 7) | (
        (half_clock <= 15) & (timeouts[ids, offense] == 0) & inbounds)
    illegal_early = (down < 4) & (actions >= 2) & ~half_ending
    terminal = ((quarter == 4) & (half_clock <= 120)) | overtime
    meaningless = terminal & (((actions == 3) & (differential < -3)) |
                               ((actions == 2) & (differential < 0)))
    mass = probabilities[:, :2].sum(axis=1)
    conditional = ((uniform-mass) / np.maximum(1-mass, 1e-12)).clip(0, 1)
    pass_fraction = probabilities[:, 0] / np.maximum(mass, 1e-12)
    go = np.where(conditional < pass_fraction, 0, 1)
    return np.where(illegal_early | meaningless, go, actions)


def sample(rng, distribution, size):
    return np.searchsorted(distribution["cdf"], rng.random(size), side="right")+distribution["low"]


def simulate(pack, home, away, *, sims=5000, seed=1102, max_steps=600, efficiency_multipliers=None, collect_players=False, trace_index=None, capture_touchdowns=False, capture_qb_attempts=False, trace_details=None, capture_td_order=False):
    # Emergency-compatible opt-in: additional observations never alter outcomes.
    trace_details = (os.getenv("PBP_REPLAY_TRACE_DETAILS", "false").lower() == "true"
                     if trace_details is None else bool(trace_details))
    trace_details = trace_details and trace_index is not None
    if sims < 1:
        raise ValueError("At least one simulation is required")
    if capture_touchdowns and not collect_players:
        raise ValueError("Shadow touchdown capture requires player collection")
    if trace_index is not None and not 0 <= trace_index < sims:
        raise ValueError("Trace index must identify a simulation")
    # Opt-in observation only: never consumes randomness or changes model state.
    trace_players = {} if trace_index is not None else None
    if home not in pack["teams"] or away not in pack["teams"]:
        raise ValueError("Both teams need fitted pre-cutoff kernels")
    started = time.perf_counter()
    rng = np.random.default_rng(seed)
    multipliers = np.ones((2,3)) if efficiency_multipliers is None else np.asarray(efficiency_multipliers,float)
    if multipliers.shape != (2,3) or not np.isfinite(multipliers).all() or (multipliers<=0).any():
        raise ValueError("Efficiency multipliers must be a finite positive 2 x 3 matrix")
    ids = np.arange(sims)
    score = np.zeros((sims,2),int)
    metrics = {key:np.zeros((sims,2),float) for key in COUNTERS if key != "points"}
    possession = rng.integers(0,2,sims)
    first_receiver = possession.copy()
    trace_kicks = [] if trace_index is not None else None
    yardline, distance, down = np.full(sims,65.), np.full(sims,10.), np.ones(sims,int)
    clock = np.full(sims,3600.)
    timeouts = np.full((sims,2),3,int)
    half_started = np.zeros(sims,bool)
    overtime = np.zeros(sims,bool)
    ot_completed = np.zeros((sims,2),bool)
    done = np.zeros(sims,bool)
    inbounds = np.zeros(sims,bool)
    metrics["drives"][ids,possession] += 1
    team = [pack["teams"][home],pack["teams"][away]]
    flow=pack.get("flow_parameters")
    flow_audit={"fourth":np.zeros((30,3)), "clock":{},
                "kickoffs":{"samples":0,"touchbacks":0,"starting_yardline_sum":0.},
                "redzone":{str(x):dict(entries=0,td=0,fg_attempts=0,fg_makes=0) for x in (10,20)}}
    entered={x:np.zeros(sims,bool) for x in (10,20)}
    pending_drive=np.ones(sims,bool)
    drive_live=np.zeros(sims,bool)
    drive_plays=np.zeros(sims,int);drive_yards=np.zeros(sims);drive_start=np.zeros(sims)
    drive_audit=dict(n=0,plays=0,yards=0.,start_own=0.,three_and_out=0,outcomes={},
                     third=[[0,0] for _ in range(4)],clock={})
    flow_audit["mechanics"]=drive_audit
    from src.pbp_sim.flow_training import fourth_cell,clock_key,gain_cell
    if flow:
        conditional_gains={name:np.asarray(cdf) for name,cdf in flow["gain_tables"].items()}
        era="2019_2023" if pack["season"]<=2023 else "2024" if pack["season"]==2024 else "2025"
        kickoff_distribution=flow["kickoffs"][era]
        def kickoff_sample(n, receiving_ids=None):
            tb=rng.random(n)<kickoff_distribution["touchback_rate"]
            result=np.where(tb,sample(rng,kickoff_distribution["touchback"],n),
                            sample(rng,kickoff_distribution["return"],n))
            record=flow_audit["kickoffs"];record["samples"]+=n
            record["touchbacks"]+=int(tb.sum());record["starting_yardline_sum"]+=float(result.sum())
            if trace_details and receiving_ids is not None:
                matched = np.flatnonzero(receiving_ids == trace_index)
                if len(matched):
                    k = int(matched[0])
                    trace_kicks.append(dict(event="kickoff", touchback=bool(tb[k]),
                                            receiving_yardline=float(result[k])))
            return result
        yardline=kickoff_sample(sims, ids if trace_index is not None else None).astype(float)
        metrics["drives"][:]=0
    player_totals={}
    qb_rush=np.zeros((sims,2))
    qb_carries=np.zeros((sims,2), dtype=np.int32)
    count_qb_attempts = capture_qb_attempts or pack.get("decision_policy_version", 1) >= 2
    # Shadow-only observation: no RNG calls and no writes to simulation state.
    touchdown_totals={}
    td_order = {key:np.full((3,sims),-1,dtype=np.int16) for key in ("first","last")} if capture_td_order else None
    qb_touchdowns=np.zeros((sims,2,2)) if capture_touchdowns else None
    if collect_players:
        for side,t in enumerate(team):
            for role,profile in t.get("personnel",{}).items():
                for stat in (("receiving_yards","receptions","targets") if role=="receiver" else ("rushing_yards","carries")):
                    player_totals[(side,role,stat)]=np.zeros((sims,len(profile["ids"])))
                if capture_touchdowns:
                    touchdown_totals[(side,role)]=np.zeros((sims,len(profile["ids"])))
    for bin_name in ("under30","30_39","40_49","50_59","60plus"):
        for stat in ("attempts","makes"):
            metrics["fg_"+bin_name+"_"+stat]=np.zeros((sims,2))
    def cdf_mean(distribution):
        return float(np.dot(np.diff([0.]+distribution["cdf"]),
                            np.arange(len(distribution["cdf"]))+distribution["low"]))
    base_pass = pack["marginal_event_rates"]["complete_pass"]*(
        cdf_mean(pack["yards"]["air"])+cdf_mean(pack["yards"]["yac"]))/max(
        1-pack["marginal_event_rates"]["sack"]-pack["marginal_event_rates"]["qb_scramble"],.1)
    base_rush = cdf_mean(pack["yards"]["rush"])
    base_pass = pack.get("neutral_pass_gain",base_pass)
    base_rush = pack.get("neutral_rush_gain",base_rush)
    strengths = [t.get("strength",{}) for t in team]
    pass_scale = np.array([s.get("pass_gain",base_pass)/base_pass for s in strengths])
    marginal=pack["marginal_event_rates"]
    base_completion_per_attempt=marginal["complete_pass"]/max(
        1-marginal["sack"]-marginal["qb_scramble"],.1)
    # The strength head predicts yards PER ATTEMPT, not per completion. Change
    # completion probability without counting that effect a second time in YPA.
    pass_scale*=np.array([base_completion_per_attempt/max(
        s.get("completion_rate",marginal["complete_pass"])/max(
            1-s.get("sack_rate",marginal["sack"])-s.get("scramble_rate",marginal["qb_scramble"]),.1),.05)
        for s in strengths])
    pass_scale*=np.array([t.get("coverage_context",{}).get("efficiency_factor",1.) for t in team])
    rush_scale = np.array([s.get("rush_gain",base_rush)/base_rush for s in strengths])
    efficiency = np.column_stack([rng.lognormal(-t["efficiency_sigma"]**2/2,
                                  t["efficiency_sigma"],sims) for t in team])
    varied_shares={};varied_means={}
    quarterback_efficiency=np.ones((sims,2))
    if flow and "player_dispersion" in flow:
        dispersion=flow["player_dispersion"]
        sigma=dispersion["efficiency_sigmas"]["QB"]
        quarterback_efficiency=rng.lognormal(-sigma*sigma/2,sigma,(sims,2))
        for side,t in enumerate(team):
            for role,profile in t.get("personnel",{}).items():
                shares=np.asarray(profile["shares"])
                varied_shares[side,role]=rng.dirichlet(np.maximum(shares*dispersion["concentrations"][role],1e-8),sims)
                sigma=dispersion["efficiency_sigmas"][role]
                varied_means[side,role]=np.asarray(profile["means"])*rng.lognormal(-sigma*sigma/2,sigma,(sims,len(shares)))
    policy = np.asarray(pack["policy"])
    fg_table = np.array([pack["field_goal_rates"].get(str(i),0.) for i in range(25)])
    logs = []
    air=pack["yards"]["air"];yac=pack["yards"]["yac"]
    pass_mass=np.convolve(np.diff([0.]+air["cdf"]),np.diff([0.]+yac["cdf"]))
    pass_distribution=dict(low=air["low"]+yac["low"],cdf=pass_mass.cumsum())
    for step in range(max_steps):
        active = ~done
        if not active.any():
            break
        if flow:
            metrics["drives"][ids,possession]+=active&pending_drive
            pending_drive[active]=False
        for threshold in (10,20):
            newly=active&(yardline<=threshold)&~entered[threshold]
            flow_audit["redzone"][str(threshold)]["entries"]+=int(newly.sum())
            entered[threshold]|=newly
        old_clock = clock.copy()
        new_drive=active&~drive_live
        drive_plays[new_drive]=0;drive_yards[new_drive]=0;drive_start[new_drive]=100-yardline[new_drive]
        drive_live|=active
        starting_down=down.copy();starting_distance=distance.copy()
        offense, defense = possession.copy(), 1-possession
        differential = score[ids,offense]-score[ids,defense]
        if trace_index is not None:
            before = (int(possession[trace_index]),float(clock[trace_index]),int(down[trace_index]),float(distance[trace_index]),float(yardline[trace_index]))
            trace_selected = {}
            trace_timeouts_before = timeouts[trace_index].copy()
            trace_scores_before = score[trace_index].copy()
            trace_special = []
            if step == 0:
                trace_special.extend({**kick, "team": [home,away][int(first_receiver[trace_index])],
                                      "context": "opening"} for kick in trace_kicks)
                trace_kicks.clear()
        quarter = np.where(overtime,5,4-np.minimum((clock-1).clip(0)//900,3)).astype(int)
        half_clock = np.where(overtime,clock,np.where(clock>1800,clock-1800,clock))
        cell = situation(down,distance,yardline,half_clock,differential)
        probabilities = policy[cell].copy()
        offset = np.array([t["pass_offset"] for t in team])[offense]
        adjustment = np.clip(offset,-probabilities[:,0],probabilities[:,1])
        probabilities[:,0] += adjustment
        probabilities[:,1] -= adjustment
        go=probabilities[:,:2].sum(axis=1)
        desired=np.clip(go+np.array([t.get("policy_context",{}).get("go_offset",0.) for t in team])[offense],.001,.999)
        adjustment_mask=down==4
        probabilities[:,:2]*=np.where(adjustment_mask,desired/np.maximum(go,.001),1.)[:,None]
        probabilities[:,2:]*=np.where(adjustment_mask,(1-desired)/np.maximum(1-go,.001),1.)[:,None]
        probabilities/=probabilities.sum(axis=1)[:,None]
        if flow:
            fc=fourth_cell(distance,yardline,differential,clock)
            decision=np.asarray(flow["fourth_policy"])[fc]
            if "fine_fourth" in flow:
                from src.pbp_sim.final_round import fine_cell
                decision=np.asarray(flow["fine_fourth"])[fine_cell(distance,yardline,differential,half_clock)]
            ratios=np.asarray([flow["tendency"].get(name,[1,1,1]) for name in (home,away)])
            decision*=ratios[offense];decision/=decision.sum(axis=1)[:,None]
            pass_fraction=probabilities[:,0]/np.maximum(probabilities[:,:2].sum(axis=1),.001)
            replacement=np.column_stack([decision[:,0]*pass_fraction,decision[:,0]*(1-pass_fraction),
                                          decision[:,2],decision[:,1]])
            probabilities=np.where((down==4)[:,None],replacement,probabilities)
        action_uniform = rng.random(sims)
        actions = (action_uniform[:,None] > probabilities.cumsum(axis=1)).sum(axis=1).clip(0,3)
        # Final-play FG, and no implausible 80-yard attempt.
        final_fg=(half_clock<=7)&(yardline<=45)
        if flow:
            # A late first-half FG is sensible at any score; a final-regulation
            # FG cannot rescue a four-plus-point deficit.
            final_fg&=(clock>1800)|(differential>=-3)
        actions = np.where(final_fg,3,actions)
        actions = np.where((actions==3)&(yardline>48),2,actions)
        must_score = (differential<0)&(half_clock<=120)&((down==4))
        if not flow:
            actions = np.where(must_score & ((differential < -3)|(yardline>45)),0,actions)
        if pack.get("decision_policy_version", 1) >= 2:
            # A QB/skill change must not inherit an empirical early-down kick.
            # Reuse the existing action draw, conditionally rescaled within the
            # sampled kick mass; no additional RNG calls on any path.
            actions = score_aware_actions(
                actions, action_uniform, probabilities, down, half_clock, timeouts,
                ids, offense, inbounds, quarter, overtime, differential)
        kneel = active & (differential>0)&(half_clock<=(4-down)*40)&(timeouts[ids,defense]==0)
        spike = active & ~kneel & (differential<=0)&(half_clock<35)&inbounds&(down<4)&(timeouts[ids,offense]==0)
        penalty=np.zeros(sims,bool)
        if flow:
            penalty=active&~kneel&~spike&(rng.random(sims)<flow["penalties"]["rate"])
        dropback = active&(actions==0)&~kneel&~spike&~penalty
        run = active&(actions==1)&~kneel&~spike&~penalty
        punt = active&(actions==2)&~kneel&~spike&~penalty
        fg = active&(actions==3)&~kneel&~spike&~penalty
        decisions=active&(down==4)&~kneel&~spike&~penalty
        action_index=np.where(fg,1,np.where(punt,2,0))
        audit_cell=fourth_cell(distance,yardline,differential,clock)
        np.add.at(flow_audit["fourth"],(audit_cell[decisions]//30,action_index[decisions]),1)
        pressure_rates=np.array([np.clip(pack["pressure_rate"]+s.get("pressure_rate",
            t.get("league_outcomes",{}).get("pressure_rate",pack["pressure_rate"]))-
            t.get("league_outcomes",{}).get("pressure_rate",pack["pressure_rate"]),.03,.9)
            for s,t in zip(strengths,team)])
        pressure = rng.random(sims)<pressure_rates[offense]
        probabilities_event = {name:np.where(pressure,pack["pressure_effects"]["pressure"][name],
            pack["pressure_effects"]["clean"][name]) for name in ("sack","qb_scramble","interception","complete_pass")}
        for event,key in (("sack","sack_rate"),("interception","int_rate"),
                          ("complete_pass","completion_rate"),("qb_scramble","scramble_rate")):
            base = pressure_rates*pack["pressure_effects"]["pressure"][event]+(
                1-pressure_rates)*pack["pressure_effects"]["clean"][event]
            probabilities_event[event] *= np.array([
                np.clip(s.get(key,pack["marginal_event_rates"][event]),.001,
                        .85 if event=="complete_pass" else .25)/max(base[i],.001)
                for i,s in enumerate(strengths)])[offense]
        u = rng.random(sims)
        if flow:
            gc=gain_cell(down,distance,yardline)
            for name in probabilities_event:
                probabilities_event[name]*=np.asarray(flow["event_ratios"][name])[gc]
        sack = dropback & (u<probabilities_event["sack"])
        scramble = dropback & (u>=probabilities_event["sack"]) & (
            u<probabilities_event["sack"]+probabilities_event["qb_scramble"])
        lower = probabilities_event["sack"]+probabilities_event["qb_scramble"]
        interception = dropback & (u>=lower)&(u<lower+probabilities_event["interception"])
        lower += probabilities_event["interception"]
        complete = dropback & (u>=lower)&(u<np.minimum(1,lower+probabilities_event["complete_pass"]))
        gain = np.zeros(sims)
        gain = np.where(complete,(sample(rng,pack["yards"]["air"],sims)+
                                  sample(rng,pack["yards"]["yac"],sims))*efficiency[ids,offense],gain)
        gain = np.where(run,sample(rng,pack["yards"]["rush"],sims)*efficiency[ids,offense],gain)
        gain = np.where(scramble,sample(rng,pack["yards"]["scramble"],sims),gain)
        gain = np.where(sack,sample(rng,pack["yards"]["sack"],sims),gain)
        gain = np.where(kneel,-1,gain)
        if flow:
            for name,mask in (("pass",complete),("rush",run),("scramble",scramble)):
                cdf=conditional_gains[name][gc]
                drawn=(rng.random(sims)[:,None]>cdf).sum(axis=1)-20
                factor=efficiency[ids,offense] if name!="scramble" else 1.
                gain=np.where(mask,drawn*factor,gain)
        gain_factor=np.where(complete|run,efficiency[ids,offense],1.)
        if any("qb_rushing_profile" in t for t in team):
            distribution = pack["yards"]["scramble"]
            mass = np.diff(np.r_[0., np.asarray(distribution["cdf"], float)])
            league_scramble = max(float(mass @ (distribution["low"] + np.arange(len(mass)))), .1)
            qb_scramble_factor = np.array([
                t.get("qb_rushing_profile", {}).get("scramble_yards_per_carry", league_scramble)
                / league_scramble for t in team])
            gain = np.where(scramble, gain * qb_scramble_factor[offense], gain)
            gain_factor *= np.where(scramble, qb_scramble_factor[offense], 1.)
        if flow:
            gain=np.where(complete,gain*quarterback_efficiency[ids,offense],gain)
            gain_factor=np.where(complete,gain_factor*quarterback_efficiency[ids,offense],gain_factor)
        # Select an actual receiver or rusher/direction kernel. Center relative
        # player effects so team efficiency is not counted twice.
        selections={}
        for side,t in enumerate(team):
            for role,mask in (("receiver",complete),("rusher",run)):
                profile=t.get("personnel",{}).get(role)
                if profile:
                    shares=np.asarray(profile["shares"]);values=np.asarray(profile["means"])
                    selected=np.searchsorted(shares.cumsum(),rng.random(sims)).clip(0,len(shares)-1)
                    if collect_players:selections[(side,role)]=selected
                    relative=values[selected]/max(float(shares@values),.1)
                    if (side,role) in varied_shares:
                        gs=varied_shares[side,role];gm=varied_means[side,role]
                        selected=(rng.random(sims)[:,None]>gs.cumsum(axis=1)).sum(axis=1).clip(0,len(shares)-1)
                        if collect_players:selections[(side,role)]=selected
                        relative=gm[ids,selected]/np.maximum((gs*gm).sum(axis=1),.1)
                    if profile.get("situational_shares"):
                        # Specific zones take precedence over overlapping situations.
                        situational = profile["situational_shares"]
                        chosen = np.repeat(shares[None,:], sims, axis=0)
                        for situation_key, mask_s in (
                            ("two_minute",half_clock<=120),("redzone",yardline<=20),
                            ("short",(down>=3)&(distance<=2)),
                            ("inside10",yardline<=10),("inside5",yardline<=5)):
                            if situation_key in situational:
                                chosen[mask_s] = situational[situation_key]
                        selected=(rng.random(sims)[:,None]>chosen.cumsum(axis=1)).sum(axis=1).clip(0,len(shares)-1)
                        if collect_players: selections[(side,role)] = selected
                        relative=values[selected]/np.maximum(chosen@values,.1)
                    gain=np.where(mask&(offense==side),gain*relative,gain)
                    gain_factor=np.where(mask&(offense==side),gain_factor*relative,gain_factor)
                    if trace_index is not None:
                        trace_selected[(side,role)] = profile["ids"][selected[trace_index]]
        gain *= np.where(complete,pass_scale[offense],np.where(run,rush_scale[offense],1.))
        gain_factor*=np.where(complete,pass_scale[offense],np.where(run,rush_scale[offense],1.))
        gain *= np.where(complete,multipliers[offense,0],
                         np.where(run|scramble,multipliers[offense,1],1))
        gain_factor*=np.where(complete,multipliers[offense,0],np.where(run|scramble,multipliers[offense,1],1))
        gain *= np.where((complete|run|scramble)&(yardline<=20),multipliers[offense,2],1)
        gain_factor*=np.where((complete|run|scramble)&(yardline<=20),multipliers[offense,2],1)
        # Learned residual TD propensity beyond field-position/down and play
        # type. Modify an outcome probability, never the final score.
        if any("rz_td_residual" in s for s in strengths):
            rz=yardline<=20
            offsets={}
            for kind,key in (("redzone","rz_td_residual"),("chains","chain_residual")):
                offsets[kind]=np.array([s.get(key,0.)/max(
                    t["conversion_rates"][kind]*(1-t["conversion_rates"][kind]),.01)
                    for s,t in zip(strengths,team)])[offense]
            offset=np.where(rz,offsets["redzone"],offsets["chains"])
            cutoff=np.where(rz,yardline,np.minimum(distance,yardline))
            for mask,distribution in ((complete,pass_distribution),(run,pack["yards"]["rush"]),
                                      (scramble,pack["yards"]["scramble"])):
                eligible=mask
                cdf=np.asarray(distribution["cdf"])
                threshold=np.ceil((cutoff-.5)/np.maximum(gain_factor,.01)).astype(int)-1
                index=threshold-distribution["low"]
                below=np.where(index<0,0.,cdf[index.clip(0,len(cdf)-1)])
                if flow:
                    name="pass" if distribution is pass_distribution else "rush" if distribution is pack["yards"]["rush"] else "scramble"
                    contextual=conditional_gains[name][gc]
                    contextual_index=threshold+20
                    below=np.where(contextual_index<0,0.,contextual[ids,contextual_index.clip(0,119)])
                p0=(1-below).clip(1e-6,1-1e-6)
                # Convert a learned residual probability to log-odds locally.
                p1=1/(1+np.exp(-(np.log(p0/(1-p0))+offset)))
                was_td=np.rint(gain)>=cutoff
                u=rng.random(sims)
                add=eligible&~was_td&(u<np.maximum(p1-p0,0)/(1-p0))
                remove=eligible&was_td&(u<np.maximum(p0-p1,0)/p0)
                # On a denied TD, draw a genuine non-TD gain from the truncated
                # underlying distribution rather than placing it at the one.
                replacement=(np.searchsorted(cdf,rng.random(sims)*below)+distribution["low"])*gain_factor
                upper=(np.searchsorted(cdf,below+rng.random(sims)*(1-below))+distribution["low"])*gain_factor
                if flow:
                    replacement=((rng.random(sims)[:,None]*below[:,None]>contextual).sum(axis=1)-20)*gain_factor
                    upper=((below[:,None]+rng.random(sims)[:,None]*(1-below[:,None])>contextual).sum(axis=1)-20)*gain_factor
                gain=np.where(add,np.maximum(np.rint(upper),cutoff),
                    np.where(remove,np.minimum(np.rint(replacement),cutoff-1),gain))
        gain = np.minimum(np.rint(gain),yardline)
        if collect_players:
            qb_rush[ids,offense]+=np.where(scramble|kneel,gain,0)
            if count_qb_attempts:
                qb_carries[ids,offense] += scramble | kneel
            for (side,role),selected in selections.items():
                entries=(("receiving_yards",complete,gain),("receptions",complete,np.ones(sims)),
                    ("targets",dropback&~sack&~scramble,np.ones(sims))) if role=="receiver" else (
                    ("rushing_yards",run,gain),("carries",run,np.ones(sims)))
                for stat,mask,value in entries:
                    mask=mask&(offense==side)
                    player_totals[(side,role,stat)][ids[mask],selected[mask]]+=value[mask]
                if role=="rusher":
                    names=np.asarray(team[side]["personnel"][role]["ids"])
                    qb_mask=run&(offense==side)&(names[selected]==team[side].get("qb_id"))
                    qb_rush[qb_mask,side]+=gain[qb_mask]
                    if count_qb_attempts:
                        qb_carries[qb_mask,side] += 1
        scrimmage = dropback|run|kneel|spike
        drive_plays+=scrimmage.astype(int)
        drive_yards+=np.where(scrimmage,gain,0)
        fumble_rate = np.array([t["fumble_rate"] for t in team])[offense]
        fumble = (run|complete|scramble|sack)&(rng.random(sims)<fumble_rate)
        turnover = interception|fumble
        touchdown = scrimmage & (gain>=yardline) & ~turnover
        if td_order is not None:
            # Same priority as identity selection. Observe only; never consume RNG.
            td_situation = np.where(yardline<=5,0,np.where(yardline<=10,1,
                np.where((down>=3)&(distance<=2),2,np.where(yardline<=20,4,
                np.where(half_clock<=120,3,5)))))
            for which in ("first","last"):
                selected_td = touchdown & ((td_order[which][0] < 0) if which=="first" else True)
                td_order[which][:,selected_td] = np.vstack((offense,td_situation,complete.astype(int)))[:,selected_td]
        safety = scrimmage & (yardline-gain>=100) & ~turnover
        if capture_touchdowns:
            qb_touchdowns[ids,offense,0] += touchdown & complete
            qb_touchdowns[ids,offense,1] += touchdown & scramble
            for (side,role),selected in selections.items():
                mask=touchdown&(complete if role=="receiver" else run)&(offense==side)
                touchdown_totals[(side,role)][ids[mask],selected[mask]] += 1
        for name, mask, value in (
            ("plays",scrimmage,1),("dropbacks",dropback|spike,1),
            ("passing_yards",complete,gain),("rushing_yards",run|scramble|kneel,gain),
            ("designed_rush_yards",run,gain),("designed_rush_attempts",run,1),
            ("sacks",sack,1),("scrambles",scramble,1),("punts",punt,1),
            ("fg_attempts",fg,1),("fourth_attempts",scrimmage&(down==4),1),
            ("turnovers",turnover,1),("touchdowns",touchdown,1),("completions",complete,1)):
            metrics[name][ids,offense] += np.where(mask,value,0)
        fg_distance = yardline+17
        fg_prob = fg_table[(fg_distance//5).astype(int).clip(0,24)]
        for side,t in enumerate(team):
            curve=t.get("policy_context",{}).get("fg_curve")
            if curve:
                values=np.array([curve.get(str(i),fg_table[i]) for i in range(25)])
                fg_prob=np.where(offense==side,values[(fg_distance//5).astype(int).clip(0,24)],fg_prob)
        fg_made = fg&(rng.random(sims)<fg_prob)
        metrics["fg_makes"][ids,offense] += fg_made
        for name,lo,hi in (("under30",0,30),("30_39",30,40),("40_49",40,50),("50_59",50,60),("60plus",60,200)):
            in_bin=(fg_distance>=lo)&(fg_distance<hi)
            metrics["fg_"+name+"_attempts"][ids,offense]+=fg&in_bin
            metrics["fg_"+name+"_makes"][ids,offense]+=fg_made&in_bin
        # Prototype conversion policy is explicit and NOT claimed as fitted.
        xp = (rng.random(sims)<(flow["xp_rate"] if flow else .95)).astype(int)
        if flow:
            differential_after_td=differential+6
            choose_two=rng.random(sims)<np.asarray(flow["two_point_policy"])[
                (differential_after_td+40).clip(0,80),np.digitize(clock,[30,120,300,900])]
            xp=np.where(choose_two,2*(rng.random(sims)<flow["two_point_success"]),xp)
            xp=np.where(overtime&ot_completed[ids,defense]&(differential_after_td>0),0,xp)
        score[ids,offense] += touchdown*(6+xp)+fg_made*3
        score[ids,defense] += safety*2
        converted = scrimmage&(gain>=distance)&~turnover
        penalty_gain=np.zeros(sims)
        if flow:
            pm=flow["penalties"]
            choice=np.searchsorted(pm["cdf"],rng.random(sims)).clip(0,len(pm["cdf"])-1)
            offensive=np.asarray(pm["offensive"])[choice]
            yards=np.asarray(pm["yards"])[choice]
            limit=np.where(offensive,100-yardline,yardline)
            yards=np.where(yards>limit/2,limit/2,yards)
            penalty_gain=np.where(penalty,np.where(offensive,-yards,yards),0)
            converted|=penalty&~offensive&(np.asarray(pm["automatic_first"])[choice]|(penalty_gain>=distance))
        failed_fourth = scrimmage&(down==4)&~converted&~touchdown&~turnover
        third=active&scrimmage&(starting_down==3)
        for bucket in range(4):
            selected=third&(np.digitize(starting_distance,[2,5,10])==bucket)
            drive_audit["third"][bucket][0]+=int(selected.sum())
            drive_audit["third"][bucket][1]+=int((selected&(converted|touchdown)).sum())
        ended = punt|fg|touchdown|turnover|failed_fourth|safety
        for threshold in (10,20):
            visited=entered[threshold]&active
            record=flow_audit["redzone"][str(threshold)]
            for key,mask in (("td",touchdown),("fg_attempts",fg),("fg_makes",fg_made)):
                record[key]+=int((visited&mask).sum())
            entered[threshold][ended]=False
        ot_completed[ids,offense] |= overtime & ended
        ot_winner = overtime & (
            (ot_completed.all(axis=1)&(score[:,0]!=score[:,1])) | safety)
        # Both offenses may possess even following an opening TD, within 10 minutes.
        done |= ot_winner
        new_yardline = yardline-gain-penalty_gain
        # Punt/return detail is a prototype assumption pending special-teams fitting.
        net_punt = np.rint(np.clip(rng.normal(42,10,sims),15,65))
        switched_yardline = np.where(punt, np.where(yardline-net_punt<=0,80,100-yardline+net_punt),
            np.where(fg&~fg_made,np.minimum(80,100-yardline-7),100-new_yardline))
        switched_yardline = np.where(touchdown|fg_made|safety,65,switched_yardline)
        if flow:
            kicking=touchdown|fg_made|safety
            switched_yardline[kicking]=kickoff_sample(
                int(kicking.sum()), ids[kicking] if trace_index is not None else None)
        yardline = np.where(ended,switched_yardline,np.where(scrimmage|penalty,new_yardline,yardline)).clip(1,99)
        distance = np.where(ended|converted,np.minimum(10,yardline),
                             np.where(scrimmage|penalty,distance-gain-penalty_gain,distance)).clip(1,99)
        down = np.where(ended|converted,1,np.where(scrimmage,down+1,down)).clip(1,4)
        possession = np.where(ended,defense,offense)
        metrics["drives"][ids,possession] += ended & ~done
        if flow:
            metrics["drives"][ids,possession]-=ended&~done
            pending_drive|=ended&~done
        stopped = (dropback&~complete&~scramble&~sack)|spike|ended|penalty
        hurry = (half_clock<=120)&(differential<=0)
        inbounds = scrimmage & ~stopped
        # The trailing side spends remaining timeouts to stop an inbounds clock.
        timeout_side = np.where(differential<0,offense,defense)
        out=np.zeros(sims,bool)
        if flow and "situational_clock" in flow:
            out=(run|complete|scramble)&~touchdown&(rng.random(sims)<flow["out_rate"])
            # Out-of-bounds stops the clock until the snap in the final two
            # minutes of the first half and final five minutes of regulation.
            inbounds&=~(out&((half_clock<=120)|((quarter==4)&(half_clock<=300))))
        use_timeout = active&inbounds&(half_clock<=120)&(differential!=0)&(timeouts[ids,timeout_side]>0)
        timeouts[ids,timeout_side] -= use_timeout
        if trace_index is not None:
            trace_timeouts_after_play = timeouts[trace_index].copy()
        elapsed = np.where(stopped|use_timeout, rng.uniform(4,9,sims),
                           np.where(hurry,rng.uniform(12,22,sims),rng.uniform(28,40,sims)))
        elapsed = np.where(kneel & ~use_timeout,40,elapsed)
        neutral_pace=pack.get("neutral_pace",64.)
        elapsed *= np.array([np.clip(neutral_pace/s.get("pace",neutral_pace),.8,1.2) for s in strengths])[offense]
        if flow:
            # Empirical snap-to-next-snap GAME-clock consumption includes live
            # play time plus legal runoff. Do not apply a second pace multiplier.
            if "situational_clock" not in flow:
                out=(run|complete|scramble)&~touchdown&(rng.random(sims)<flow["out_rate"])
            event=np.select([punt,fg,touchdown,kneel,spike,sack,out,
                dropback&~complete&~scramble&~sack],
                ["punt","fg","td","kneel","spike","sack","out","incomplete"],default="inbounds")
            for label in np.unique(event[active]):
                for late in (False,True):
                    late_clock=(half_clock<=120)|((quarter==4)&(half_clock<=300))
                    mask=active&~penalty&(event==label)&(late_clock==late)
                    if not mask.any():continue
                    key=clock_key(label,late)
                    for timeout_used in (False,True):
                        selected=mask&(use_timeout==timeout_used)
                        if not selected.any():continue
                        fitted_key=key+("_timeout" if timeout_used else "")
                        distribution=flow["clock"].get(fitted_key,flow["clock"].get(key))
                        if distribution is None:
                            distribution=flow["clock"][clock_key(label,not late)]
                        if "situational_clock" in flow:
                            for is_first in (False,True):
                                for rushing in (False,True):
                                    chosen=selected&((converted&scrimmage)==is_first)&(hurry==rushing)
                                    if not chosen.any():continue
                                    kind="first_down" if is_first and label=="inbounds" else label
                                    refined=f"{clock_key(kind,late)}_{int(rushing)}_{int(timeout_used)}"
                                    fitted=flow["situational_clock"].get(refined,distribution)
                                    elapsed[chosen]=sample(rng,fitted,int(chosen.sum()))
                        else:
                            elapsed[selected]=sample(rng,distribution,int(selected.sum()))
                    entry=flow_audit["clock"].setdefault(key,[0,0.])
                    entry[0]+=int(mask.sum());entry[1]+=float(elapsed[mask].sum())
            inbounds&=~out
            elapsed=np.where(kneel&~use_timeout,40,elapsed)
            elapsed[penalty]=sample(rng,flow["penalties"]["clock"],int(penalty.sum()))
        clock = np.where(active,np.maximum(0,clock-elapsed),clock)
        if flow:
            for boundary in (2700,900):
                crossing=active&~overtime&(old_clock>boundary)&(clock<boundary)
                clock[crossing]=boundary
        for warning in (1920,120):
            crossing = ~overtime & (old_clock>warning)&(clock<warning)&active
            clock[crossing] = warning
        end_half=active&~overtime&(((old_clock>1800)&(clock<=1800))|(clock==0))
        completed=active&drive_live&(ended|end_half)
        for name,values in (("plays",drive_plays),("yards",drive_yards),("start_own",drive_start)):
            drive_audit[name]+=float(values[completed].sum())
        drive_audit["n"]+=int(completed.sum())
        drive_audit["three_and_out"]+=int((completed&punt&(drive_plays==3)).sum())
        for label,mask in (("TD",touchdown),("FG",fg),("punt",punt),("turnover",turnover),
                           ("downs",failed_fourth),("safety",safety),("end_half",end_half&~ended)):
            drive_audit["outcomes"][label]=drive_audit["outcomes"].get(label,0)+int((completed&mask).sum())
        drive_live[completed]=False
        clock_groups={"incomplete":dropback&~complete&~scramble&~sack,"out":out,
            "inbounds_run":run&~out,"inbounds_catch":complete&~out,"first_down":converted&scrimmage,
            "inside_two_minutes":half_clock<=120,"hurry_up":hurry}
        for label,mask in clock_groups.items():
            selected=active&mask
            entry=drive_audit["clock"].setdefault(label,[0,0.])
            entry[0]+=int(selected.sum());entry[1]+=float((old_clock-clock)[selected].sum())
        halftime = active & ~overtime & ~half_started & (clock<=1800)
        clock[halftime] = 1800
        half_started |= halftime
        possession[halftime] = 1-first_receiver[halftime]
        yardline[halftime],distance[halftime],down[halftime] = 65,10,1
        timeouts[halftime] = 3
        metrics["drives"][ids,possession] += halftime
        for value in entered.values():value[halftime]=False
        if flow:
            metrics["drives"][ids,possession]-=halftime
            pending_drive|=halftime
            if trace_index is not None:
                trace_special.extend({**kick, "team": [home,away][int(1-offense[trace_index])],
                                      "context": "after_score"} for kick in trace_kicks)
                trace_kicks.clear()
            yardline[halftime]=kickoff_sample(
                int(halftime.sum()), ids[halftime] if trace_index is not None else None)
            for value in entered.values():value[halftime]=False
        if flow:
            skip_conversion=active&~overtime&(clock==0)&touchdown&(differential+6>0)
            score[ids,offense]-=np.where(skip_conversion,xp,0)
        end_regulation = active & ~overtime & (clock==0)
        tied = score[:,0]==score[:,1]
        new_ot = end_regulation & tied
        done |= end_regulation & ~tied
        done |= active & overtime & (clock==0)
        overtime |= new_ot
        clock[new_ot] = 600
        yardline[new_ot],distance[new_ot],down[new_ot] = 65,10,1
        possession[new_ot] = rng.integers(0,2,new_ot.sum())
        timeouts[new_ot] = 2
        metrics["drives"][ids,possession] += new_ot
        for value in entered.values():value[new_ot]=False
        if flow:
            metrics["drives"][ids,possession]-=new_ot
            pending_drive|=new_ot
            if trace_index is not None:
                trace_special.extend({**kick, "team": [home,away][int(1-first_receiver[trace_index])],
                                      "context": "second_half"} for kick in trace_kicks)
                trace_kicks.clear()
            yardline[new_ot]=kickoff_sample(
                int(new_ot.sum()), ids[new_ot] if trace_index is not None else None)
            for value in entered.values():value[new_ot]=False
        if trace_index is not None and active[trace_index]:
            j=trace_index
            side=before[0]
            trace_special.extend({**kick, "team": [home,away][int(possession[j])],
                                  "context": "overtime"} for kick in trace_kicks)
            trace_kicks.clear()
            # Discarded end-of-half/game kick samples did not establish a live
            # possession. Do not present those RNG draws as executed kickoffs.
            if halftime[j] or end_regulation[j] or done[j]:
                trace_special = [e for e in trace_special
                                 if e.get("context") != "after_score"]
            if trace_details and touchdown[j]:
                skipped = bool((flow and skip_conversion[j]) or
                               (flow and overtime[j] and ot_completed[j,1-side] and differential_after_td[j]>0))
                if not skipped:
                    trace_special.insert(0, dict(
                        event="two_point_attempt" if flow and choose_two[j] else "extra_point",
                        team=[home,away][side], points=int(xp[j]),
                        result="made" if xp[j] else "missed"))
            if trace_details and use_timeout[j]:
                trace_special.append(dict(event="timeout", team=[home,away][int(timeout_side[j])]))
            def record_player(pid,stat,value):
                if pid is not None:
                    key=([home,away][side],str(pid),stat)
                    trace_players[key]=trace_players.get(key,0.)+float(value)
            receiver=trace_selected.get((side,"receiver"))
            rusher=trace_selected.get((side,"rusher"))
            qb=team[side].get("qb_id")
            if complete[j]:
                record_player(receiver,"receiving_yards",gain[j])
                record_player(receiver,"receptions",1)
                record_player(qb,"passing_yards",gain[j])
            if dropback[j] and not sack[j] and not scramble[j]:
                record_player(receiver,"targets",1)
            if run[j]:
                record_player(rusher,"rushing_yards",gain[j])
                record_player(rusher,"carries",1)
            if scramble[j] or kneel[j]:
                record_player(qb,"rushing_yards",gain[j])
                if count_qb_attempts:
                    record_player(qb,"carries",1)
            event = ("touchdown" if touchdown[j] else "safety" if safety[j] else
                "penalty_no_play" if penalty[j] else
                "interception" if interception[j] else "fumble" if fumble[j] else
                "punt" if punt[j] else "field_goal_made" if fg_made[j] else
                "field_goal_missed" if fg[j] else "kneel" if kneel[j] else
                "spike" if spike[j] else "sack" if sack[j] else "scramble" if scramble[j] else
                "complete" if complete[j] else "run" if run[j] else "incomplete")
            logs.append(dict(step=step,quarter=int(quarter[j]),team=[home,away][before[0]],
                clock_before=before[1],down=before[2],distance=before[3],yardline=before[4],
                event=event,yards=float(gain[j]),home_score=int(score[j,0]),away_score=int(score[j,1]),
                home_score_before=int(trace_scores_before[0]),away_score_before=int(trace_scores_before[1]),
                passer_id=qb if dropback[j] else None,
                receiver_id=receiver if dropback[j] and not sack[j] and not scramble[j] else None,
                rusher_id=rusher if run[j] else qb if scramble[j] or kneel[j] else None,
                opening_receiver=[home,away][int(first_receiver[j])],
                second_half_receiver=[home,away][int(1-first_receiver[j])],
                **(dict(timeouts_before={home:int(trace_timeouts_before[0]),away:int(trace_timeouts_before[1])},
                        timeouts_after={home:int(trace_timeouts_after_play[0]),away:int(trace_timeouts_after_play[1])},
                        special_events=trace_special,
                        punt_net_yards=float(net_punt[j]) if punt[j] else None,
                        punt_distance=None, punt_return_yards=None) if trace_details else {}),
                player_stats=[dict(team=t,player_id=p,stat=s,value=v) for (t,p,s),v in trace_players.items()]))
    if not done.all():
        raise RuntimeError("Game-state iteration cap reached; incomplete simulations are not reported")
    rows = {}
    for side,index in (("home",0),("away",1)):
        rows[side+"_points"] = score[:,index]
        rows.update({side+"_"+key:value[:,index] for key,value in metrics.items()})
    rows["overtime"] = overtime
    players=[];player_arrays={}
    for (side,role,stat),values in player_totals.items():
        names=np.asarray(team[side]["personnel"][role]["ids"])
        for pid in np.unique(names):
            v=values[:,names==pid].sum(axis=1)
            player_arrays[([home,away][side],pid,role,stat)]=v
            players.append(dict(team=[home,away][side],player_id=pid,role=role,stat=stat,
                mean=float(v.mean()),median=float(np.median(v)),p10=float(np.quantile(v,.1)),p90=float(np.quantile(v,.9))))
    if collect_players:
        for side,t in enumerate(team):
            pid=t.get("qb_id");v=qb_rush[:,side]
            player_arrays.pop(([home,away][side],pid,"rusher","rushing_yards"),None)
            player_arrays[([home,away][side],pid,"QB","rushing_yards")]=v
            if count_qb_attempts:
                player_arrays.pop(([home,away][side],pid,"rusher","carries"),None)
                player_arrays[([home,away][side],pid,"QB","carries")] = qb_carries[:,side].copy()
            players=[p for p in players if not(p["team"]==[home,away][side] and p["player_id"]==pid and p["stat"]=="rushing_yards")]
            players.append(dict(team=[home,away][side],player_id=pid,role="QB",stat="rushing_yards",
                mean=float(v.mean()),median=float(np.median(v)),p10=float(np.quantile(v,.1)),p90=float(np.quantile(v,.9))))
            for stat,key in (("passing_yards","passing_yards"),("completions","completions")):
                v=metrics[key][:,side]
                player_arrays[([home,away][side],t.get("qb_id"),"QB",stat)]=v.copy()
                players.append(dict(team=[home,away][side],player_id=t.get("qb_id"),role="QB",stat=stat,
                    mean=float(v.mean()),median=float(np.median(v)),p10=float(np.quantile(v,.1)),p90=float(np.quantile(v,.9))))
    flow_audit["fourth"]=flow_audit["fourth"].tolist()
    captured={}
    if capture_touchdowns:
        for (side,role),values in touchdown_totals.items():
            names=np.asarray(team[side]["personnel"][role]["ids"])
            stat="receiving_tds" if role=="receiver" else "rushing_tds"
            for pid in np.unique(names):
                captured[([home,away][side],str(pid),stat)]=values[:,names==pid].sum(axis=1)
        for side,t in enumerate(team):
            key=([home,away][side],str(t.get("qb_id")),"rushing_tds")
            captured[key]=captured.get(key,np.zeros(sims))+qb_touchdowns[:,side,1]
            captured[([home,away][side],str(t.get("qb_id")),"passing_tds")]=qb_touchdowns[:,side,0].copy()
        for team_name,pid in {(t,p) for t,p,s in captured}:
            captured[(team_name,pid,"anytime_td")]=np.maximum(
                captured.get((team_name,pid,"rushing_tds"),np.zeros(sims))+
                captured.get((team_name,pid,"receiving_tds"),np.zeros(sims)),0)
    return dict(draws=pd.DataFrame(rows),play_log=pd.DataFrame(logs),players=pd.DataFrame(players),player_arrays=player_arrays,touchdown_arrays=captured,td_order=td_order,flow_audit=flow_audit,
                seconds=time.perf_counter()-started,
                status="Prototype core only: not anchored, no player lines, not accepted for beta or official use")
