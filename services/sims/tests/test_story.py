"""Private story contracts and non-interference tests."""
import copy
import json
import pickle
from contextlib import contextmanager
from pathlib import Path
import numpy as np
import pandas as pd
import pytest
from src.pbp_sim import story_store,story_thread
from src.pbp_sim.story_selection import select,conditions,LABEL

ROOT=Path("generated-artifacts/phase11b")


@pytest.fixture(scope="module")
def story():
    file=ROOT/"LV_SF_replay_fixes.pickle"
    if not file.exists():
        file=ROOT/"LV_SF_story.pickle"
    if not file.exists():pytest.skip("Prepared private research verification unavailable")
    return pickle.loads(file.read_bytes())


def test_story_label_lengths_and_no_engine_probabilities(story):
    long=story_thread.draft(story)
    short=story_thread.draft(story,short=True)
    assert len(short)>=len(long)
    assert all(len(p["text"])<=280 for p in short)
    assert all((LABEL.casefold() in p["text"].casefold())==(p["section"] in ("Hook","Things You'll Notice")) for p in long+short)
    assert all(p["text"].endswith(LABEL.capitalize()+".") for p in long+short
               if p["section"] in ("Hook","Things You'll Notice"))
    market=next(p["text"] for p in long if p["section"]=="Market Comparison")
    assert f"{story['official']['summary']['win_probability_home']:.0%}" in market
    assert "None" not in market


def test_actual_selection_covers_all_requested_dimensions(story):
    selected=story["selection"]
    expected = 8 + len(selected.get("panel_players", [])) if "panel_players" in selected else 14
    assert len(selected["features"])==expected
    assert not selected["omitted"]
    assert selected["distance"]==pytest.approx(np.sqrt(np.mean([
        f["standardized_error"]**2 for f in selected["features"]])))
    final=story["play_log"].iloc[-1]
    assert final.home_score==story["team_stats"]["home_points"]
    assert final.away_score==story["team_stats"]["away_points"]


def test_conditions_use_minimum_sample_and_disclose_missing_turnovers(story):
    c=story["conditions"]
    assert len(c["conditions"])<=5
    assert all(x["count"]>=200 and x["win_probability"]>c["baseline"] for x in c["conditions"])
    assert any("turnovers" in x for x in c["unavailable"])


@pytest.mark.parametrize("value",[-1,101,float("nan"),float("inf")])
def test_invalid_manual_percentages(value):
    with pytest.raises(ValueError):
        story_store.validate(dict(bet_percent=value,source="test"))


def test_manual_requires_sources():
    with pytest.raises(ValueError):story_store.validate(dict(bet_percent=50,source=""))
    with pytest.raises(ValueError):
        story_store.validate(dict(props=[dict(player_id="x",stat="rushing_yards",line=20,source="")]))


def test_private_saves_reload_and_do_not_touch_official_tables(monkeypatch):
    from src import simlab_store
    conn=simlab_store.connect()
    @contextmanager
    def connection():
        yield conn
    try:
        baseline={table:conn.execute(f"SELECT count(*) AS n FROM {table}").fetchone()["n"]
                  for table in ("ledger_picks","ledger_simulations","ledger_overrides")}
        monkeypatch.setattr(simlab_store,"connect",connection)
        gid="__private_story_transaction_test__"
        payload=dict(news="A private test note",source="Test source",bet_percent=51,money_percent=60,
                     props=[dict(player_id="test",stat="rushing_yards",line=55.5,source="Manual test",direction="Over")],
                     posts=[dict(section="test",text="Private editable draft")])
        story_store.save(gid,payload)
        assert story_store.load(gid)==payload
        for table,n in baseline.items():
            assert conn.execute(f"SELECT count(*) AS n FROM {table}").fetchone()["n"]==n
    finally:
        conn.rollback();conn.close()


def test_joint_capture_does_not_change_official_inference():
    from src.pbp_sim.story_prepare import load
    from src import simlab
    if not (ROOT/"private_2026_9.pickle").exists():pytest.skip("Private inputs unavailable")
    package=load();b=package["bundle"];gid="2026_09_LV_SF"
    inputs=simlab.default_inputs(b,gid)
    first=simlab.simulate(b,gid,inputs,check_kickoff=False)
    joint={}
    second=simlab.simulate(b,gid,inputs,check_kickoff=False,joint_sink=joint)
    for result in (first,second):
        result.pop("simmed_at");result.pop("seconds")
    assert first==second
    assert len(joint["teams"])==10000
    for pid,stats in joint["players"].items():
        for stat,values in stats.items():
            expected=second["lean_distributions"]["players"][pid][stat]
            unique,counts=np.unique(values,return_counts=True)
            assert unique.tolist()==expected["values"]
            assert counts.tolist()==expected["counts"]


def test_sources_and_filtering(story):
    from src.pbp_sim.story_facts import catalog
    package={"facts":story["facts"]}
    facts,_=catalog(package,story["official"],minimum=100000,hide_small=True)
    assert facts==[]
    for f in story["facts"]:
        assert f["source"] and f["seasons"] and f["sample_size"]>0
    assert 4<=len(story["suggested"])<=6
    assert all(f.get("league_reference") is not None for f in story["suggested"])


def test_prop_probability_uses_official_distribution(story):
    p=next(p for p in story["official"]["players"] if p["player_name"]=="Christian McCaffrey")
    manual=dict(props=[dict(player_id=str(p["player_id"]),stat="rushing_yards",direction="Over",line=69.5,source="Test only")])
    posts=story_thread.draft(story,manual)
    assert "Christian McCaffrey Over 69.5" in next(p["text"] for p in posts if p["section"]=="Leans")


def test_scenario_medians_and_carries_use_actual_summary_fields(story):
    scenario=story.get("verified_scenario")
    if not scenario:pytest.skip("Scenario verification not prepared")
    assert scenario["replacement"]["median"] is not None
    assert scenario["replacement"]["before"] is not None
    posts=story_thread.draft(story,scenario=scenario)
    text=next(p["text"] for p in posts if p["section"]=="Player-Out Scenario")
    assert f"{scenario['replacement']['median']:.1f}" in text and f"{scenario['replacement']['before']:.1f}" in text
    who=next(p["text"] for p in posts if p["section"]=="Who's In The Sim")
    assert "RB carry split:" in who and "%" in who
