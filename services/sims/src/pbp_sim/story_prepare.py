"""Offline private input export. Reuses frozen official objects; never publishes."""
import hashlib
import json
import pickle
from pathlib import Path
import numpy as np
import pandas as pd
from src.pbp_sim.phase11b import FROZEN, parameters

ROOT=Path("generated-artifacts/phase11b")


def prepare(week=9):
    from src.pbp_sim.baseline import prepare as baseline
    from src.pbp_sim import strength,context_sources,context_coverage,personnel
    from src.pbp_sim.story_facts import prepare_facts
    parameters()
    ROOT.mkdir(parents=True,exist_ok=True)
    bundle=baseline(week)
    # Reconstruct the same previously validated heads from immutable inputs.
    # Verify ALL stored strength outputs before permitting live input evaluation.
    heads,_=strength.fit(strength.dataset(),bundle["season"],week)
    count=0
    for file in (FROZEN/"inputs").glob(f"kernels_{bundle['season']}_before_week_{week:02d}_*.json"):
        pack=json.loads(file.read_text())
        for team in file.stem.split("_")[-2:]:
            t=pack["teams"][team]
            actual=heads.predict(pd.DataFrame([t["strength_inputs"]])[strength.FEATURES])[0]
            np.testing.assert_allclose(actual,list(t["strength"].values()),rtol=1e-10,atol=1e-10)
            count+=1
    if not count:raise ValueError("No frozen snapshots to verify the reconstructed heads")
    print("Verified original strength outputs:",count,flush=True)
    profiles,_=personnel.profiles(personnel.history(),bundle["season"],week)
    package=dict(bundle=bundle,heads=heads,context=context_sources.profiles(bundle["season"],week),
                 personnel=profiles,coverage={role:context_coverage.fitted(bundle["season"],week,role)
                 for role in ("receiver","quarterback")},facts=prepare_facts(bundle,week))
    file=ROOT/f"private_{bundle['season']}_{week}.pickle"
    file.write_bytes(pickle.dumps(package,protocol=pickle.HIGHEST_PROTOCOL))
    digest=hashlib.sha256(file.read_bytes()).hexdigest()
    file.with_suffix(".sha256").write_text(digest)
    print("Private prepared inputs:",file,"bytes",file.stat().st_size,flush=True)
    return package


def load(season=2026,week=9):
    file=ROOT/f"private_{season}_{week}.pickle"
    if not file.exists():
        raise ValueError("Prepare private inputs offline: python -m src.pbp_sim.story_prepare")
    raw=file.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=file.with_suffix(".sha256").read_text().strip():
        raise ValueError("Private input checksum mismatch")
    return pickle.loads(raw)  # Trusted workspace export only; never accepts uploads.


if __name__=="__main__":
    prepare()
