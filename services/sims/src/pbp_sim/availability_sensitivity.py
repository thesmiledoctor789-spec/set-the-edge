"""Known-availability-only sensitivity; never relabel scenario draws as known."""
import numpy as np
import pandas as pd
from src.pbp_sim.actual_validation import OUT,metrics


def partition(frame):
    status=frame.availability_status.fillna("").str.strip().str.casefold()
    unknown=status.eq("")|status.str.startswith("unknown")
    retained=frame.loc[~unknown].copy()
    counts=frame.assign(excluded=unknown).groupby("cohort").agg(
        original_games=("game_id","size"),excluded_unknown=("excluded","sum")).reset_index()
    counts["retained_games"]=counts.original_games-counts.excluded_unknown
    return retained,counts


def run():
    frame=pd.read_csv(OUT/"holdout_games.csv")
    retained,counts=partition(frame)
    dest=OUT/"known_availability_only";dest.mkdir(parents=True,exist_ok=True)
    counts.to_csv(dest/"counts.csv",index=False)
    retained.to_csv(dest/"games.csv",index=False)
    if not retained.empty:metrics(retained,output_dir=dest)
    template=pd.read_csv(OUT/"scores.csv")
    absent=template.loc[~template.cohort.isin(retained.cohort)].copy()
    for column in absent.columns:
        if column not in ("cohort","model"):absent[column]=np.nan
    absent["games"]=0
    scored=pd.read_csv(dest/"scores.csv") if not retained.empty else template.iloc[:0]
    result=pd.concat([scored,absent],ignore_index=True)
    result["status"]=np.where(result.games.eq(0),"Not estimable: no eligible games","Estimated")
    result.to_csv(dest/"scores.csv",index=False)
    if retained.empty:
        pd.DataFrame(columns=["cohort","model","bin","n","predicted","observed"]).to_csv(dest/"calibration.csv",index=False)
    return counts,result
