"""Selection and conditional summaries. Observations only; no model fitting."""
import numpy as np
import os

LABEL = "one representative simulated game"


def panel_players(official, home, away):
    """Fixed forecast-selected panel; each entry is a player/stat, not a live leader."""
    result = []
    for team in (away, home):
        players = [p for p in official["players"] if p["team"] == team and not p.get("is_out", False)]
        for stat, field, count in (
            ("passing_yards", "pass_yards_median", 1),
            ("receiving_yards", "receiving_yards_median", 2),
            ("rushing_yards", "rush_yards_median", 1),
        ):
            ranked = sorted(players, key=lambda p: (-float(p.get(field, 0)), str(p["player_id"])))
            for p in ranked[:count]:
                result.append(dict(team=team, player_id=str(p["player_id"]),
                                   player_name=p["player_name"], stat=stat,
                                   official_median=float(p.get(field, 0))))
    return result


def select(batch, official, joint, home, away, threshold=1.0, reference_features=None):
    draw=batch["draws"]; paired=joint["teams"] if joint else {}
    retained = {r["feature"]: r for r in reference_features or []}
    arrays=[]; targets=[]; scales=[]; names=[]; omitted=[]
    def add(name, values, reference):
        values=np.asarray(values,float)
        if reference_features is not None:
            if name not in retained:
                raise ValueError("Retained official selection feature missing: "+name)
            row = retained[name]
            scale = float(row["official_sd"])
            target = float(row["official_median"])
            if not np.isfinite(scale) or scale < 1 or not np.isfinite(target):
                raise ValueError("Invalid retained official selection reference")
        else:
            reference=np.asarray(reference,float)
            scale=max(float(np.std(reference)),1.)
            target=float(np.median(reference))
        arrays.append(values);targets.append(target)
        scales.append(scale);names.append(name)
    for side in ("home","away"):
        for stat in ("points","passing_yards","rushing_yards"):
            key=f"{side}_{stat}";add(key,draw[key],paired.get(key))
    add("margin",draw.home_points-draw.away_points,
        paired.home_points-paired.away_points if joint else None)
    add("total",draw.home_points+draw.away_points,
        paired.home_points+paired.away_points if joint else None)
    panel = panel_players(official, home, away)
    for p in panel:
        stat=p["stat"]
        values=joint["players"].get(p["player_id"],{}).get(stat) if joint else None
        matches=[v for (t,pid,role,s),v in batch["player_arrays"].items()
                 if t==p["team"] and str(pid)==p["player_id"] and s==stat]
        name=p["player_name"]+" "+stat
        if matches and (values is not None or name in retained):
            add(name,matches[-1],values)
            if name in retained and targets[-1] != p["official_median"]:
                raise ValueError("Retained player median differs from official sim")
            # Display and selection use the exact same official median.
            targets[-1]=p["official_median"]
        else:omitted.append(name)
    # TD counts for every panel player; no replay scorer is promoted to a pick.
    # A second kit for the same sim compares the same TD features the first one
    # kept; leaving them out here made every repeat kit fail the check below.
    for p in panel:
        stat = {"passing_yards":"passing_tds","receiving_yards":"receiving_tds",
                "rushing_yards":"rushing_tds"}[p["stat"]]
        values = (joint or {}).get("players",{}).get(p["player_id"],{}).get(stat)
        matched = batch.get("touchdown_arrays",{}).get((p["team"],p["player_id"],stat))
        name = p["player_name"]+" "+stat
        wanted = name in retained if reference_features is not None else values is not None
        if matched is not None and wanted:
            add(name,matched,values)
    if reference_features is not None:
        # A panel stat the engine could not match is left out of the first kit
        # too, so it is only a mismatch when the first kit did have it.
        if set(names) != set(retained) or len(retained) != len(reference_features):
            raise ValueError("Retained official feature population differs; refusing substitution")
        for side in ("home", "away"):
            for stat in ("points", "passing_yards", "rushing_yards"):
                key = side + "_" + stat
                if retained[key]["official_median"] != official["summary"][key + "_median"]:
                    raise ValueError("Retained team median differs from official sim")
    matrix=np.column_stack(arrays)
    z=(matrix-np.array(targets))/np.array(scales)
    distance=np.sqrt(np.mean(z*z,axis=1))
    point_tolerance = float(os.getenv("KIT_POINTS_TOLERANCE","3"))
    yard_floor = float(os.getenv("KIT_YARDS_TOLERANCE","15"))
    yard_fraction = float(os.getenv("KIT_YARDS_FRACTION",".15"))
    td_tolerance = float(os.getenv("KIT_TD_TOLERANCE","1"))
    if min(point_tolerance,yard_floor,yard_fraction,td_tolerance) < 0:
        raise ValueError("Kit tolerances must be nonnegative")
    tolerances = np.array([
        point_tolerance if name in ("home_points","away_points","margin","total") else
        td_tolerance if name.endswith("_tds") else
        max(yard_floor,abs(target)*yard_fraction) if " " in name else np.inf
        for name,target in zip(names,targets)])
    within = np.abs(matrix-np.asarray(targets)) <= tolerances
    qualifies = within.all(axis=1) & (not omitted)
    unfiltered_index = int(np.argmin(distance))
    sanity = batch.get("sanity")
    eligible = np.asarray(sanity["eligible"], bool) if sanity is not None else np.ones(len(distance), bool)
    if eligible.shape != distance.shape or not eligible.any():
        raise ValueError("No typical-game candidates passed sanity filters; no kit generated")
    accepted = eligible & qualifies
    index=int(np.argmin(np.where(accepted if accepted.any() else eligible, distance, np.inf)))
    details=[dict(feature=n,official_median=t,engine_value=float(matrix[index,k]),
                  official_sd=s,standardized_error=float(z[index,k]),
                  deviation=float(matrix[index,k]-t),
                  tolerance=float(tolerances[k]) if np.isfinite(tolerances[k]) else None,
                  within_tolerance=bool(within[index,k]))
             for k,(n,t,s) in enumerate(zip(names,targets,scales))]
    screening = {} if sanity is None else dict(
        passed=int(eligible.sum()), candidates=len(eligible),
        rejected_by_filter={name:int(bad.sum()) for name,bad in sanity["rules"].items()},
        unfiltered_index=unfiltered_index, unfiltered_distance=float(distance[unfiltered_index]),
        unfiltered_rejections=[name for name,bad in sanity["rules"].items() if bad[unfiltered_index]],
        limits=sanity["limits"], missing_season_highs=sanity["missing_season_highs"],
        config=sanity["config"])
    return dict(index=index,distance=float(distance[index]),threshold=threshold,
                projection_qualified=bool(accepted[index]), projection_passed=int(accepted.sum()),
                close=bool(distance[index]<=threshold and not omitted),omitted=omitted,
                features=details,panel_players=panel, sanity=screening,
                method="RMS standardized distance; official draw SD; floor 1; equal feature weights")


def select_pool(pack, home, away, official, history, season, week, joint, *,
                seed=1102, batch_size=5000, cap=None, reference_features=None):
    """Bounded batches; never relax sanity. Retain exact chosen seed for replay."""
    from src.pbp_sim.story_sanity import candidates
    cap = int(os.getenv("KIT_CANDIDATE_CAP","20000")) if cap is None else cap
    if cap < 1 or cap > 100000 or batch_size < 1:
        raise ValueError("Kit candidate cap must be 1–100000")
    best = None
    tested = 0
    sanity_passed = 0
    for offset in range(0,cap,batch_size):
        size = min(batch_size,cap-offset)
        batch_seed = seed+offset
        batch = candidates(pack,home,away,official,history,season,week,sims=size,seed=batch_seed)
        tested += size
        sanity_passed += int(np.asarray(batch["sanity"]["eligible"]).sum())
        if not np.asarray(batch["sanity"]["eligible"]).any():
            continue
        selection = select(batch,official,joint,home,away,reference_features=reference_features)
        selection.update(batch_seed=batch_seed,batch_sims=size)
        if best is None or selection["distance"] < best[1]["distance"]:
            best = batch,selection
        if selection["projection_qualified"]:
            best = batch,selection
            break
    if best is None:
        raise ValueError(f"No sane representative game in {tested} candidates; no kit generated")
    best[1].update(total_candidates=tested,total_sanity_passed=sanity_passed,cap=cap)
    return best


def conditions(official,joint,minimum=200,min_lift=.08):
    """Exploratory associations, never causal claims; all arrays share draw rows."""
    s=official["summary"];d=joint["teams"]
    side="home" if s["win_probability_home"]<.5 else "away"
    other="away" if side=="home" else "home";team=s[side+"_team"]
    wins=(d[side+"_points"]>d[other+"_points"]).to_numpy(float)
    wins+=.5*(d[side+"_points"]==d[other+"_points"]).to_numpy()
    base=float(wins.mean()); candidates=[]
    def candidate(label,mask,group):
        n=int(mask.sum())
        if minimum<=n<=len(wins)-minimum:
            rate=float(wins[mask].mean())
            if rate-base>=min_lift:
                candidates.append(dict(condition=label,count=n,win_probability=rate,
                                       lift=rate-base,group=group))
    for p in official["players"]:
        if p["team"]!=team:continue
        stat="passing_yards" if p["position"]=="QB" else "rushing_yards" if p["position"]=="RB" else "receiving_yards"
        values=joint["players"].get(str(p["player_id"]),{}).get(stat)
        if values is None or np.median(values)<=0:continue
        for quantile in (.6,.75,.85):
            cutoff=float(np.ceil(np.quantile(values,quantile)/5)*5)
            candidate(f"{p['player_name']} {stat.replace('_',' ')} ≥ {cutoff:g}",
                      values>=cutoff,str(p["player_id"]))
    missing=[]
    for stat,label in (("sacks","sacks taken"),("turnovers","turnovers")):
        key=side+"_"+stat
        if key not in d:missing.append(label+" not jointly simulated by the official model");continue
        for cutoff in (1,2,3):
            candidate(f"{team} {label} ≤ {cutoff}",d[key].to_numpy()<=cutoff,stat)
        if stat=="turnovers" and other+"_"+stat in d:
            candidate(f"{team} wins turnover differential",
                      (d[key]<d[other+"_"+stat]).to_numpy(),stat)
    selected=[];used=set()
    for row in sorted(candidates,key=lambda r:r["lift"],reverse=True):
        if row["group"] not in used:
            selected.append(row);used.add(row["group"])
        if len(selected)==5:break
    return dict(team=team,baseline=base,conditions=selected,unavailable=missing,
                note="Exploratory conditional associations in official joint draws, not causal effects. Ties count half.")


def highlights(log,limit=6,players=None):
    from src.pbp_sim.story_highlights import select_highlights
    return select_highlights(log, players or [], limit)


def _legacy_highlights(log,limit=6):
    rows=[]
    for row in log.to_dict("records"):
        event=row["event"]
        priority=5 if event in ("touchdown","interception","fumble","safety") else 4 if row["down"]==4 else 3 if "field_goal" in event else 2 if row["yards"]>=20 else 0
        if priority:
            seconds=int(row["clock_before"] if row["quarter"]==5 else (row["clock_before"]-1)%900+1)
            row["clock"]=f"Q{row['quarter']} {seconds//60}:{seconds%60:02d}"
            row["priority"]=priority;rows.append(row)
    # Avoid selecting only touchdowns when other noteworthy play types exist.
    chosen=[];types=set()
    for row in sorted(rows,key=lambda r:-r["priority"]):
        category="fourth down" if row["down"]==4 else row["event"]
        if category not in types:
            chosen.append(row);types.add(category)
        if len(chosen)==limit:break
    for row in sorted(rows,key=lambda r:-r["priority"]):
        if len(chosen)==limit:break
        if row not in chosen:chosen.append(row)
    return sorted(chosen,key=lambda r:r["step"])
