"""Immutable, separately published slate selections under a serialized weekly budget."""
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
import copy
import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab_store as store

CT=ZoneInfo("America/Chicago")
DEFAULT={"thursday":1,"sunday":8,"monday":1}


def plan(games, weights=None):
    """One local-date slate; unusual dates take a proportional share of Sunday slots."""
    groups={}
    for g in games:
        if not g.get("kickoff"): continue
        ko=pd.Timestamp(g["kickoff"]).to_pydatetime()
        key=ko.astimezone(CT).date().isoformat()
        groups.setdefault(key,[]).append(g)
    weights=weights or DEFAULT
    if set(weights)!=set(DEFAULT) or any(not isinstance(v,(int,float)) or v<0 for v in weights.values()) or not sum(weights.values()):
        raise ValueError("Slate weights must be nonnegative thursday/sunday/monday values with a positive total")
    raw={k:weights["thursday"] if pd.Timestamp(k).dayofweek==3 else
         weights["monday"] if pd.Timestamp(k).dayofweek==0 else
         weights["sunday"]*len(v)/max(1,sum(len(x) for d,x in groups.items() if pd.Timestamp(d).dayofweek not in (0,3)))
         for k,v in groups.items()}
    total=sum(raw.values()) or 1
    exact={k:10*w/total for k,w in raw.items()}
    slots={k:int(v) for k,v in exact.items()}
    for k in sorted(exact,key=lambda k:(-(exact[k]-slots[k]),k))[:10-sum(slots.values())]:
        slots[k]+=1
    return [dict(id=k,label=k,first_kickoff=min(g["kickoff"] for g in v),
                 auto_publish_at=(pd.Timestamp(min(g["kickoff"] for g in v))-timedelta(hours=1)).isoformat(),
                 starter_slots=slots[k],backup_slots=slots[k],game_ids=[g["game_id"] for g in v])
            for k,v in sorted(groups.items())]


def key(season,week,slate):
    return f"official-props:{season}:{week}:{slate}"


def frozen_rows(conn,payload):
    rows=conn.execute("SELECT payload FROM ledger_settings WHERE name LIKE %s",
                     (f"official-props:{payload['season']}:{payload['week']}:%",)).fetchall()
    return [copy.deepcopy(p) for r in rows for p in r["payload"].get("rows",[]) if p["game_id"]==payload["game_id"]]


def selection(snapshots,s,now):
    from src.props_records import published_rows
    candidates=[]
    for row in snapshots:
        p=row["payload"]
        if not p.get("kickoff") or now>=pd.Timestamp(p["kickoff"]): continue
        for prop in published_rows(p):
            if prop.get("category")=="TD" or prop.get("stat") in ("anytime_td","first_td","last_td","two_plus_td"): continue
            edge=prop.get("probability_edge")
            if edge is None or prop.get("price") is None or prop.get("role") not in ("Starter","Backup"): continue
            candidates.append(prop)
    selected=[];shortfall={}
    for role,cap in (("Starter",s["starter_slots"]),("Backup",s["backup_slots"])):
        unique={}
        for p in sorted(candidates,key=lambda p:(-float(p["probability_edge"]),str(p.get("player_id")),str(p.get("stat")))):
            if p["role"]==role:
                unique.setdefault((p["game_id"],p.get("player_id"),p.get("stat"),p.get("side")),p)
        chosen=list(unique.values())[:cap]
        selected.extend(chosen);shortfall[role]=cap-len(chosen)
    return selected,shortfall


def slates(bundle,season,week):
    from src.prediction_log import kickoff_time
    games=bundle["schedules"]
    games=games.loc[(games.season==season)&(games.week==week)]
    records=[dict(r, kickoff=kickoff_time(pd.Series(r)).isoformat()) for r in games.to_dict("records")
             if kickoff_time(pd.Series(r)) is not None]
    with store.connect() as conn:
        config=conn.execute("SELECT payload FROM ledger_settings WHERE name='official-prop-allocation'").fetchone()
        values=plan(records,config["payload"] if config else None)
        for s in values:
            saved=conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",(key(season,week,s["id"]),)).fetchone()
            s.update(saved["payload"] if saved else dict(published_at=None,rows=[],shortfall={}))
            s["can_publish"]=not s["published_at"] and datetime.now(timezone.utc)<pd.Timestamp(s["first_kickoff"])
            if not saved:
                snapshots=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                    "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC",(s["game_ids"],)).fetchall()
                s["rows"],s["shortfall"]=selection(snapshots,s,datetime.now(timezone.utc))
    return dict(season=season,week=week,slates=values)


def publish(bundle,season,week,slate,automatic=False):
    s=next((s for s in slates(bundle,season,week)["slates"] if s["id"]==slate),None)
    if not s: raise ValueError("Unknown slate")
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739460)")
        now=conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
        name=key(season,week,slate)
        existing=conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",(name,)).fetchone()
        if existing: return existing["payload"]
        if now>=pd.Timestamp(s["first_kickoff"]):
            raise ValueError("This slate has started. Official props cannot be published or backfilled.")
        if automatic and now<pd.Timestamp(s["auto_publish_at"]):
            raise ValueError("Automatic publication is not due")
        snapshots=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
            "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC",(s["game_ids"],)).fetchall()
        selected,shortfall=selection(snapshots,s,now)
        value=dict(s,rows=selected,shortfall=shortfall,published_at=now.isoformat(),automatic=automatic)
        if conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]>=pd.Timestamp(s["first_kickoff"]):
            raise ValueError("Kickoff passed during selection. Nothing was published.")
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",(name,Jsonb(store.safe_json(value))))
        # Selection and all public snapshots commit atomically.
        from src.official_public import enrich
        for row in snapshots:
            p=enrich(row["payload"],conn);p["system_update"]=True
            conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",(p["game_id"],Jsonb(p)))
        return store.safe_json(value)


def due(bundle):
    now=datetime.now(timezone.utc)
    for s in slates(bundle,bundle["season"],bundle["week"])["slates"]:
        if not s["published_at"] and pd.Timestamp(s["auto_publish_at"])<=now<pd.Timestamp(s["first_kickoff"]):
            publish(bundle,bundle["season"],bundle["week"],s["id"],automatic=True)
