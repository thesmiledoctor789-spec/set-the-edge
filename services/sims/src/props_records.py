"""Frozen publication evidence and separate private qualifying-prop record."""
import copy
import pandas as pd
from src import simlab_store as store
from src.props_report import rank, settle


def public_entry(payload,conn):
    cutoff=payload.get("kickoff")
    if not cutoff:
        return []
    if pd.Timestamp.now(tz="UTC") < pd.Timestamp(cutoff):
        return published_rows(payload)
    prior=conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s "
        "AND published_at < %s ORDER BY published_at DESC,id DESC LIMIT 1",
        (payload["game_id"],cutoff)).fetchone()
    if not prior:
        return []
    original=prior["payload"]
    # Older snapshots retained only top leans; do not fabricate broader coverage.
    rows=published_rows(original)
    finals={r["player_id"]:r["payload"] for r in conn.execute(
        "SELECT player_id,payload FROM ledger_prop_finals WHERE season=%s AND week=%s",
        (payload["season"],payload["week"]))}
    game=pd.Series(dict(payload,**{k:v for k,v in payload.get("grade",{}).items()
                                   if k in ("home_score","away_score")}))
    score=conn.execute("SELECT f.home_score,f.away_score FROM ledger_score_current c "
        "JOIN ledger_score_finals f ON f.id=c.final_id WHERE c.game_id=%s",(payload["game_id"],)).fetchone()
    if score:
        game["home_score"],game["away_score"]=score["home_score"],score["away_score"]
    return settle(rows,finals,game)


def published_rows(payload):
    from src.props_report import role
    if "props" in payload:
        return copy.deepcopy(payload["props"])
    people={str(p.get("player_id")):p for p in payload.get("players",[])}
    rows=[]
    for lean in payload.get("leans",[]):
        if lean.get("market") not in ("Props","TD scorers"):
            continue
        person=people.get(str(lean.get("player_id")),{})
        rows.append(dict(lean,game_id=payload["game_id"],season=payload["season"],week=payload["week"],
            kickoff=payload.get("kickoff"),tier=payload.get("tier","Unlocked"),
            home_team=payload.get("home_team"),away_team=payload.get("away_team"),
            opponent=payload.get("away_team") if person.get("team")==payload.get("home_team") else payload.get("home_team"),
            player_name=person.get("player_name",lean.get("player_name","Unknown")),
            team=person.get("team"),position=person.get("position"),role=role(person)))
    return rows


def collect(bundle):
    from src.simlab_scores import display_schedule
    from src.simlab_leans import prop_quotes
    from src.prediction_log import kickoff_time
    schedule=display_schedule(bundle)
    observations=store.observations(bundle["season"])
    current=[];private=[];public=[]
    with store.connect() as conn:
        published=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                              "ORDER BY game_id,id DESC").fetchall()
        for row in published:
            from src.official_public import enrich
            p=enrich(row["payload"],conn)
            public.extend(p["official_prop_record"])
            public.extend(r for r in public_entry(row["payload"],conn)
                          if r.get("stat") in ("anytime_td","two_plus_td","first_td","last_td"))
        all_finals=conn.execute("SELECT week,player_id,payload FROM ledger_prop_finals WHERE season=%s",
                               (bundle["season"],)).fetchall()
        shadows=conn.execute("SELECT p.* FROM ledger_shadow_props p JOIN ledger_shadow_runs r ON r.id=p.run_id "
                             "WHERE r.season=%s",(bundle["season"],)).fetchall()
    for _,game in schedule.iterrows():
        obs=[o for o in observations if o["game_id"]==game.game_id]
        if not obs:
            continue
        props=prop_quotes(game.game_id)
        newest=max(obs,key=lambda o:o["saved_at"])
        current.extend(rank(game,newest["results"],props,include_subthreshold=True))
        cutoff=kickoff_time(game)
        eligible=[o for o in obs if cutoff and pd.Timestamp(o["saved_at"])<pd.Timestamp(cutoff)]
        if not eligible:
            continue
        chosen=max(eligible,key=lambda o:o["saved_at"])
        before=[p for p in props if pd.Timestamp(p["timestamp"])<pd.Timestamp(cutoff)]
        rows=rank(game,chosen["results"],before)
        finals={r["player_id"]:r["payload"] for r in all_finals if r["week"]==int(game.week)}
        private.extend(settle(rows,finals,game))
    from src.shadow_api_props import effective
    comparison={}
    for row in effective(shadows):
        payload=row["payload"]
        forecast=payload.get("forecasts",{}).get("Shadow PBP",{})
        comparison[(row["game_id"],str(payload["player_id"]),payload["stat"],payload.get("book"),payload.get("line"))]=forecast
    for row in current:
        forecast=comparison.get((row["game_id"],str(row["player_id"]),row["stat"],row.get("book"),row.get("line")),{})
        row["shadow_probability"]=forecast.get(row["side"]+"_probability")
    return dict(props=current,private_prop_record=private,public_prop_record=public)


def refresh_public_records():
    """Append grading-only revisions; never publish a new private pick."""
    from src.public_publish import insert
    from src.official_public import refresh
    refresh()
    with store.connect() as conn:
        latest=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                            "ORDER BY game_id,id DESC").fetchall()
        for row in latest:
            payload=row["payload"]
            ko=payload.get("kickoff")
            if not ko or pd.Timestamp.now(tz="UTC")<pd.Timestamp(ko):
                continue
            record=public_entry(payload,conn)
            if record!=payload.get("prop_record",[]):
                insert(dict(payload,prop_record=record),conn)
