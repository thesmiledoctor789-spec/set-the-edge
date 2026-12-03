from src.pbp_sim.story_thread import public_fact


def test_owner_coverage_never_enters_public_copy():
    p=dict(player_id="1",position="WR",is_out=False)
    assert not public_fact(dict(player_id="1",source="nflverse, owner coverage"),[p])
    assert not public_fact(dict(player_id="1",source="nflverse",private=True),[p])
    assert not public_fact(dict(player_id="1",source="unknown internal source"),[p])


def test_public_copy_rejects_backup_qbs_and_absent_players():
    fact=dict(player_id="1",source="PFR")
    p=dict(player_id="1",position="QB",is_starting_qb=False,is_out=False)
    assert not public_fact(fact,[p])
    p["is_starting_qb"]=True
    assert public_fact(fact,[p])
    p["is_out"]=True
    assert not public_fact(fact,[p])
    assert not public_fact(fact,[])
    assert not public_fact(dict(subject="Unidentified QB",source="PFR"),[])
