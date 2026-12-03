"""Private, cached-data comparisons; never saves a sim, lock, quote or publication."""
import copy
import json
import os
import pickle
from pathlib import Path
import pandas as pd
from src import simlab
from src.player_usage import build_history, retained_usage
from src.pbp_sim.story_runtime import current_pack
from src.pbp_sim.core import simulate
from src.pbp_sim.story_selection import select_pool
from src.pbp_sim.release import engine_version
from src.td_scorers import ordered_probabilities
from src.simlab_store import safe_json


def main():
    os.environ["SIMLAB_DATABASE"]="false"
    root=Path("generated-artifacts/phase14")
    root.mkdir(parents=True,exist_ok=True)
    package=pickle.loads(Path("generated-artifacts/urgent-tb-chi/2026_09_TB_CHI/package.pickle").read_bytes())
    b=package["bundle"]
    b["players"]=build_history(2026)
    sea=b["players"].snapshot(2026,9,"SEA",pd.Timestamp("2026-11-09",tz="UTC"))
    cols=["player_name","position","short_carries_share","inside5_carries_share"]
    (root/"sea-roles.json").write_text(json.dumps(safe_json(sea.loc[
        sea.short_carries_share.gt(0),cols].to_dict("records")),indent=2))
    reports=[]
    for gid,qbs in (("2026_09_BUF_MIN",{"BUF":"Josh Allen","MIN":"Carson Wentz"}),
                    ("2026_09_TB_CHI",{"TB":"Baker Mayfield","CHI":"Caleb Williams"})):
        game=simlab.fixture(b,gid)
        inputs=simlab.default_inputs(b,gid)
        inputs["qbs"]=qbs
        joint={}
        with retained_usage({"player_usage_policy":"individual-usage-v2"}):
            before=simlab.simulate(b,gid,copy.deepcopy(inputs),check_kickoff=False)
        after=simlab.simulate(b,gid,copy.deepcopy(inputs),check_kickoff=False,joint_sink=joint)
        pack,warnings=current_pack(package,game,after)
        ordered=simulate(pack,game.home_team,game.away_team,sims=10000,seed=1209,
                         collect_players=True,capture_td_order=True)
        after["td_scorers"]=ordered_probabilities(after,ordered["td_order"],game.home_team,game.away_team,engine_version())
        batch,selection=select_pool(pack,game.home_team,game.away_team,after,b["players"].history,
                                   b["season"],b["week"],joint)
        fields=["player_name","team","rush_attempts_median","targets_median","inside5_carries_share",
                "short_carries_share","snap_share_proxy","targets_per_snap","route_participation_source"]
        people=[]
        old={p["player_id"]:p for p in before["players"]}
        for p in after["players"]:
            if p["player_name"] in ("Jordan Addison","Gavin Bartholomew","Josh Allen","James Cook","Ray Davis"):
                people.append(dict(before={k:old.get(p["player_id"],{}).get(k) for k in fields},
                                   after={k:p.get(k) for k in fields}))
        report=dict(game_id=gid,inputs=inputs,usage=people,selection=selection,
                    td_scorers=after["td_scorers"],warnings=warnings,
                    odds_note="No paid calls or invented prices; archived quote verification separate.")
        (root/(gid+".json")).write_text(json.dumps(safe_json(report),indent=2))
        print(json.dumps(safe_json(dict(game_id=gid,usage=people,selection=selection))),flush=True)
        reports.append(report)
    (root/"report.json").write_text(json.dumps(safe_json(reports),indent=2))


if __name__=="__main__":
    main()
