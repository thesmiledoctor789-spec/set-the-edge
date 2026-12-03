"""Opt-in private flow candidate; never imported by official picks or props."""
import copy
from src.pbp_sim.core import simulate
from src.pbp_sim.phase11b import parameters


def simulate_typical_game(pack,home,away,**kwargs):
    candidate=copy.deepcopy(pack)
    candidate["flow_parameters"]=parameters()[0]
    result=simulate(candidate,home,away,**kwargs)
    result["status"]="Frozen private experimental engine; remaining realism gaps are in admin notes."
    return result
