import pandas as pd
from src.player_project import starting_qb_match


def test_initial_resolves_identity_without_changing_starter():
    players=pd.DataFrame([
        dict(player_name="Joe Fagnano",position="QB",is_out=False),
        dict(player_name="Lamar Jackson",position="QB",is_out=False)])
    assert starting_qb_match(players,"J.Fagnano").tolist()==[True,False]
    assert starting_qb_match(players,"Joe Fagnano").tolist()==[True,False]
    players.loc[0,"is_out"]=True
    assert not starting_qb_match(players,"J.Fagnano").any()


def test_ambiguous_initial_is_not_silently_resolved():
    players=pd.DataFrame([
        dict(player_name="Joe Fagnano",position="QB",is_out=False),
        dict(player_name="John Fagnano",position="QB",is_out=False)])
    assert starting_qb_match(players,"J.Fagnano").sum()==2
