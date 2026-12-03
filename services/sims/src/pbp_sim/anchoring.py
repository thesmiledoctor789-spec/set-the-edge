"""Bounded experimental anchoring. Failed convergence is never called anchored."""
import time
import numpy as np
import pandas as pd
from src.pbp_sim.core import simulate

METRICS = ("passing_yards","rushing_yards","points")


def means(result):
    return np.array([[result["draws"][side+"_"+metric].mean() for metric in METRICS]
                     for side in ("home","away")])


def anchor(pack, home, away, targets, *, sims=5000, seed=1102, iterations=12, simulator=None):
    target = np.asarray(targets,float)
    if target.shape != (2,3) or not np.isfinite(target).all() or (target<=0).any():
        raise ValueError("Targets must be positive home/away passing yards, rushing yards, points")
    started = time.perf_counter()
    simulate = simulator or globals()["simulate"]
    raw = simulate(pack,home,away,sims=sims,seed=seed)
    eligible = np.abs(means(raw)[:,2]-target[:,2]) <= 3.
    if not eligible.any():
        rows = [dict(team=team,stat=metric,target=target[s,i],raw_mean=means(raw)[s,i],
                     raw_gap=means(raw)[s,i]-target[s,i],candidate_mean=means(raw)[s,i],
                     remaining_gap=means(raw)[s,i]-target[s,i],tolerance=[5.,5.,.3][i],
                     eligible=bool(eligible[s]),converged=False)
                for s,team in enumerate((home,away)) for i,metric in enumerate(METRICS)]
        return dict(raw=raw,candidate=raw,converged=False,multipliers=np.ones((2,3)).tolist(),
                    trace=[],gaps=pd.DataFrame(rows),seconds=time.perf_counter()-started,
                    status="raw gap too large",iterations_attempted=0,best_iteration=0)
    result = raw
    factors = np.ones((2,3))
    tolerance = np.array([5.,5.,.3])
    trace = []
    best, best_factors, best_loss = raw, factors.copy(), float("inf")
    best_iteration = 0
    for iteration in range(iterations+1):
        actual = means(result)
        gaps = actual-target
        loss = float(np.square(gaps[eligible]/tolerance).sum())
        trace.append(dict(iteration=iteration,loss=loss,max_normalized_gap=float(
            np.max(np.abs(gaps)/tolerance)),multipliers=factors.tolist()))
        if loss < best_loss:
            best,best_factors,best_loss = result,factors.copy(),loss
            best_iteration = iteration
        if (np.abs(gaps[eligible])<=tolerance).all():
            break
        if iteration == iterations:
            break
        # Common random numbers across iterations reduce sampling noise.
        updated = np.clip(factors*np.power(target/np.maximum(actual,.1),.65),.75,1.25)
        updated[~eligible] = 1.
        if np.max(np.abs(updated-factors)) < 1e-6:
            break
        factors = updated
        result = simulate(pack,home,away,sims=sims,seed=seed,efficiency_multipliers=factors)
    actual = means(best)
    accepted = bool((np.abs(actual[eligible]-target[eligible])<=tolerance).all())
    rows = []
    for side,team in enumerate((home,away)):
        for index,metric in enumerate(METRICS):
            rows.append(dict(team=team,stat=metric,target=target[side,index],
                raw_mean=means(raw)[side,index],raw_gap=means(raw)[side,index]-target[side,index],
                candidate_mean=actual[side,index],remaining_gap=actual[side,index]-target[side,index],
                tolerance=tolerance[index],eligible=bool(eligible[side]),
                converged=bool(eligible[side] and (np.abs(actual[side]-target[side])<=tolerance).all())))
    return dict(raw=raw,candidate=best,converged=accepted,
        iterations_attempted=len(trace)-1,best_iteration=best_iteration,
        multipliers=best_factors.tolist(),trace=trace,gaps=pd.DataFrame(rows),
        seconds=time.perf_counter()-started,
        status="Prototype mean constraint passed; full-engine acceptance still pending" if accepted else
               "REJECTED: trial solver did not meet mean tolerances within 0.75–1.25 efficiency bounds")
