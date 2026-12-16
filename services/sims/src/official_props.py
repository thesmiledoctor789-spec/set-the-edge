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
                 starter_slots=slots[k],backup_slots=slots[k] if CAPS["Backup"] else 0,game_ids=[g["game_id"] for g in v])
            for k,v in sorted(groups.items())]


def key(season,week,slate):
    return f"official-props:{season}:{week}:{slate}"


def frozen_rows(conn,payload):
    rows=conn.execute("SELECT payload FROM ledger_settings WHERE name LIKE %s",
                     (f"official-props:{payload['season']}:{payload['week']}:%",)).fetchall()
    return [copy.deepcopy(p) for r in rows for p in r["payload"].get("rows",[]) if p["game_id"]==payload["game_id"]]


WEEK_CAP=10
ROLES=("Starter","Backup")
# Nov 28 2026: the official product is the week's ten best STARTER props, one unit each.
# Backup props are no longer picked; the ones already published stay on the record.
CAPS={"Starter":WEEK_CAP,"Backup":0}


def worth(prop):
    """Expected return per unit at the play's price; the edge over the no-vig price when that is missing."""
    value=prop.get("ev")
    return float(value if value is not None else prop.get("probability_edge") or 0)
# Sportsbook prop lines are sharp. An "edge" this large is not an edge: it means
# the model has the player out or limited while the book still lists him.
MAX_TRUSTED_EDGE=.30
MIN_SNAP_SHARE=.25


def suspect(prop,snaps=None):
    """True when this looks like an availability mismatch, not a real edge."""
    edge=prop.get("probability_edge")
    snap=(snaps or {}).get(str(prop.get("player_id")))
    return bool((edge is not None and float(edge)>MAX_TRUSTED_EDGE) or (snap is not None and snap<MIN_SNAP_SHARE))


def prop_key(p):
    """One wager: game, player, stat and side. The line and book ride along."""
    return "|".join(str(p.get(k)) for k in ("game_id","player_id","stat","side"))


def eligible(snapshots,now):
    """Every published, priced, unstarted prop a pick can come from; best edge per wager."""
    from src.props_records import published_rows
    best={}
    for row in snapshots:
        p=row["payload"]
        if not p.get("kickoff") or now>=pd.Timestamp(p["kickoff"]): continue
        snaps={str(x.get("player_id")):float(x["projected_snap_share"]) for x in p.get("players",[])
               if x.get("projected_snap_share") is not None}
        for prop in published_rows(p):
            prop["suspect"]=suspect(prop,snaps)
            if prop.get("category")=="TD" or prop.get("stat") in ("anytime_td","first_td","last_td","two_plus_td"): continue
            edge=prop.get("probability_edge")
            if edge is None or prop.get("price") is None or prop.get("role") not in ROLES: continue
            k=prop_key(prop)
            if k not in best or worth(prop)>worth(best[k]):
                best[k]=prop
    # Ranked by what a unit is expected to return at the price on offer, not by the gap to a no-vig price.
    return sorted(best.values(),key=lambda p:(-worth(p),-float(p["probability_edge"]),str(p.get("player_id")),str(p.get("stat"))))


def official_rows(conn,season,week):
    """All official props for the week: hand-picked and automatic, in publication order."""
    rows=conn.execute("SELECT name,payload FROM ledger_settings WHERE name LIKE %s ORDER BY payload->>'published_at'",
                      (f"official-props:{season}:{week}:%",)).fetchall()
    return [dict(p,picked="hand" if r["payload"].get("manual") else "auto",picked_at=r["payload"].get("published_at"))
            for r in rows for p in r["payload"].get("rows",[])]


def selection(snapshots,s,now,taken=()):
    """Automatic fill for a slate's open slots: the best expected return first, one play per player.

    Hand-picked wagers are never duplicated, and a player who already has an official play this
    week (`taken` keys carry his id) is not picked again: ten plays should be ten separate bets.
    """
    taken=set(taken)
    players={k.split("|")[1] for k in taken if k.count("|")>=3}
    # Never a prop on a player who looks out or limited, and never one that loses money at its price.
    candidates=[p for p in eligible(snapshots,now) if prop_key(p) not in taken and not p.get("suspect") and worth(p)>0]
    selected=[];shortfall={}
    for role,cap in (("Starter",s["starter_slots"]),("Backup",s["backup_slots"])):
        chosen=[]
        for p in candidates:
            if len(chosen)>=max(0,cap): break
            if p["role"]!=role or str(p.get("player_id")) in players: continue
            chosen.append(p);players.add(str(p.get("player_id")))
        selected.extend(chosen);shortfall[role]=max(0,cap)-len(chosen)
    return selected,shortfall


def open_slots(s,official):
    """A slate's slots left for the automatic fill, after hand picks and the weekly cap."""
    result={}
    for role,field in (("Starter","starter_slots"),("Backup","backup_slots")):
        used_week=sum(1 for p in official if p.get("role")==role)
        hand_here=sum(1 for p in official if p.get("role")==role and p.get("picked")=="hand"
                      and p.get("game_id") in s["game_ids"])
        result[field]=max(0,min(s[field]-hand_here,CAPS[role]-used_week))
    return result


def _week_snapshots(conn,bundle,season,week):
    games=bundle["schedules"]
    ids=list(games.loc[(games.season==season)&(games.week==week)].game_id)
    return ids,conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                            "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC",(ids,)).fetchall()


def _game_snapshots(conn,game_ids):
    """Latest public version of just these games (a whole week is about 2 MB; one game is about 0.1)."""
    return conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                        "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC",(list(game_ids),)).fetchall()


def picks(bundle,season,week):
    """Everything the Props page needs to hand-pick: candidates, official rows, slots left."""
    now=datetime.now(timezone.utc)
    with store.connect() as conn:
        _,snapshots=_week_snapshots(conn,bundle,season,week)
        official=official_rows(conn,season,week)
    taken={prop_key(p) for p in official}
    remaining={role:max(0,CAPS[role]-sum(1 for p in official if p.get("role")==role)) for role in ROLES}
    rows=[dict(p,key=prop_key(p),official=prop_key(p) in taken) for p in eligible(snapshots,now) if CAPS.get(p["role"])]
    started=lambda p: not p.get("kickoff") or now>=pd.Timestamp(p["kickoff"])
    # Games the books have not priced yet, so the page can say why they are not in the list.
    try:
        from src.prop_topup import waiting
        no_lines=waiting(bundle,season,week,now)
    except Exception:
        no_lines=[]
    return store.safe_json(dict(season=season,week=week,cap=WEEK_CAP,remaining=remaining,roles=[r for r in ROLES if CAPS[r]],
                                candidates=rows,waiting=no_lines,
                                official=[dict(p,key=prop_key(p),started=started(p)) for p in official]))


def withdraw(bundle,season,week,keys):
    """Take official props back before their game kicks off. The slot is freed.

    A prop whose game has started is final and is never removed; if the player
    does not play, grading voids it instead.
    """
    keys={str(k) for k in keys}
    if not keys:
        raise ValueError("Select at least one prop to remove.")
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739460)")
        now=conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
        rows=conn.execute("SELECT name,payload FROM ledger_settings WHERE name LIKE %s FOR UPDATE",
                          (f"official-props:{season}:{week}:%",)).fetchall()
        found=[p for r in rows for p in r["payload"].get("rows",[]) if prop_key(p) in keys]
        if len({prop_key(p) for p in found})!=len(keys):
            raise ValueError("One of the selected props is no longer official. Reload the page.")
        started=[p for p in found if not p.get("kickoff") or now>=pd.Timestamp(p["kickoff"])]
        if started:
            names=", ".join(sorted({str(p.get("player_name")) for p in started}))
            raise ValueError(f"These games have kicked off, so the props are final: {names}. "
                             "A prop on a player who does not play is voided when it is graded.")
        games=sorted({p["game_id"] for p in found})
        # Only the games that lose a play are read and republished, not the whole week.
        snapshots=_game_snapshots(conn,games)
        for r in rows:
            payload=r["payload"]
            gone=[p for p in payload.get("rows",[]) if prop_key(p) in keys]
            if not gone:
                continue
            payload["rows"]=[p for p in payload.get("rows",[]) if prop_key(p) not in keys]
            # Kept for the audit trail; never shown as an official pick.
            payload.setdefault("withdrawn",[]).extend(dict(p,withdrawn_at=now.isoformat()) for p in gone)
            conn.execute("UPDATE ledger_settings SET payload=%s WHERE name=%s",(Jsonb(store.safe_json(payload)),r["name"]))
        from src.official_public import enrich
        for row in snapshots:
            if row["payload"]["game_id"] in games:
                p=enrich(row["payload"],conn);p["system_update"]=True
                conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",(p["game_id"],Jsonb(p)))
        return store.safe_json(dict(removed=len(found),removed_at=now.isoformat()))


def publish_picks(bundle,season,week,keys):
    """Freeze hand-picked props as official. Each one must be before its own kickoff."""
    keys=list(dict.fromkeys(str(k) for k in keys))
    if not keys:
        raise ValueError("Select at least one prop to publish.")
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739460)")
        now=conn.execute("SELECT clock_timestamp() AS now").fetchone()["now"]
        _,snapshots=_week_snapshots(conn,bundle,season,week)
        official=official_rows(conn,season,week)
        taken={prop_key(p) for p in official}
        available={prop_key(p):p for p in eligible(snapshots,now)}
        chosen=[]
        for k in keys:
            if k in taken:
                raise ValueError("One of the selected props is already official. Reload the page.")
            if k not in available:
                raise ValueError("A selected prop is no longer available (its game started or the line "
                                 "is gone). Reload the page and pick again.")
            chosen.append(available[k])
        for role in ROLES:
            used=sum(1 for p in official if p.get("role")==role)
            adding=sum(1 for p in chosen if p["role"]==role)
            if adding and not CAPS[role]:
                raise ValueError(f"{role} props are no longer picked: the official plays are the week's ten starters.")
            if used+adding>CAPS[role]:
                raise ValueError(f"{role.lower()} props are capped at {CAPS[role]} a week: {used} already "
                                 f"official, {adding} selected.")
        games=sorted({p["game_id"] for p in chosen})
        value=dict(id="hand",label="Hand-picked",manual=True,rows=chosen,game_ids=games,
                   published_at=now.isoformat(),shortfall={})
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",
                     (f"official-props:{season}:{week}:hand:{now.isoformat()}",Jsonb(store.safe_json(value))))
        # The selection and its public snapshots commit together.
        from src.official_public import enrich
        for row in snapshots:
            if row["payload"]["game_id"] in games:
                p=enrich(row["payload"],conn);p["system_update"]=True
                conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",(p["game_id"],Jsonb(p)))
        return store.safe_json(dict(published=len(chosen),published_at=now.isoformat()))


def slates(bundle,season,week):
    from src.prediction_log import kickoff_time
    games=bundle["schedules"]
    games=games.loc[(games.season==season)&(games.week==week)]
    records=[dict(r, kickoff=kickoff_time(pd.Series(r)).isoformat()) for r in games.to_dict("records")
             if kickoff_time(pd.Series(r)) is not None]
    with store.connect() as conn:
        config=conn.execute("SELECT payload FROM ledger_settings WHERE name='official-prop-allocation'").fetchone()
        values=plan(records,config["payload"] if config else None)
        official=official_rows(conn,season,week)
        taken={prop_key(p) for p in official}
        for s in values:
            saved=conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",(key(season,week,s["id"]),)).fetchone()
            s.update(saved["payload"] if saved else dict(published_at=None,rows=[],shortfall={}))
            s["can_publish"]=not s["published_at"] and datetime.now(timezone.utc)<pd.Timestamp(s["first_kickoff"])
            if not saved:
                snapshots=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                    "WHERE game_id=ANY(%s) ORDER BY game_id,id DESC",(s["game_ids"],)).fetchall()
                # Preview of the automatic fill: only the slots hand picks left open.
                s.update(open_slots(s,official))
                s["rows"],s["shortfall"]=selection(snapshots,s,datetime.now(timezone.utc),taken)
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
        official=official_rows(conn,season,week)
        s=dict(s,**open_slots(s,official))
        selected,shortfall=selection(snapshots,s,now,{prop_key(p) for p in official})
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
