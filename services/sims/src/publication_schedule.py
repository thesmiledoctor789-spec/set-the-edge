"""News detection and publication CLV. Read sources; never tune model parameters."""
import copy
import hashlib
import json
from datetime import datetime, timezone
from src import simlab_store as db
from src.publication_policy import number, instant, freeze_at, news_cutoff_at, material_changes, implied


def schedule_news(bundle, now, config):
    from src import simlab, workflow_store as queue
    from src.simlab_availability import unit_report, parsed_overrides
    from src.prediction_log import kickoff_time
    for _, game in bundle["fixtures"].iterrows():
        ko=kickoff_time(game)
        # Weather and injury news keep re-simming inside the ordinary freeze, up to the news cutoff.
        if not ko or now>=news_cutoff_at(ko,config):
            continue
        previous=queue.latest_official(game.game_id) or queue.latest_stage(game.game_id,"initial")
        if not previous:
            continue
        with db.connect() as conn:
            if conn.execute("SELECT 1 FROM ledger_workflow_jobs WHERE game_id=%s AND status IN ('queued','running')",
                            (game.game_id,)).fetchone():
                continue
        inputs=simlab.default_inputs(bundle,game.game_id)
        # A forecast that could not be loaded is not news: the fallback is calm, dry weather,
        # and comparing against it would re-sim a rain game as a clear one.
        if "unavailable" in str(inputs.get("weather",{}).get("source","")).lower():
            inputs["weather"]=copy.deepcopy(previous["result"]["inputs"].get("weather",{}))
        units=unit_report(bundle,game,parsed_overrides(bundle,inputs))
        def conditions(i,u):
            return dict(qbs=i.get("qbs",{}),weather={k:i.get("weather",{}).get(k) for k in
                ("wind","temperature","precipitation","roof")},unit_indices={r["team"]+":"+r["unit"]:r["missing_index"] for r in u.get("units",[])})
        old=conditions(previous["result"]["inputs"],previous["result"].get("official",{}).get("availability",{}))
        new=conditions(inputs,units)
        triggers=material_changes(dict(conditions=old),dict(conditions=new),config)
        # Small news changes may update the projection, but never authorize a
        # side flip unless the separate publication thresholds also pass.
        news=bool(triggers) or old["unit_indices"]!=new["unit_indices"]
        for key,threshold in (("wind",1),("temperature",5),("precipitation",.1)):
            a,b=number(old["weather"].get(key)),number(new["weather"].get(key))
            news |= a is not None and b is not None and abs(a-b)>=threshold
        if not news:
            continue
        key=hashlib.sha256(json.dumps(db.safe_json(new),sort_keys=True).encode()).hexdigest()[:24]
        queue.enqueue("news",bundle["season"],bundle["week"],game.game_id,
            # The sim it is compared with is part of the key, so a forecast that goes
            # back to an earlier value still re-sims.
            slot=f"news-inputs:{game.game_id}:{previous['id']}:{key}",payload=dict(confirmed=True,scheduled=True,
            triggers=triggers or ["Injury/weather projection update; flip thresholds still required"]))


def quote_updates(bundle, now, config):
    """Line-only versions cannot flip sides; grading contracts stay untouched."""
    from src.simlab_market import quotes
    from src.public_publish import insert
    with db.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        rows=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions "
                          "ORDER BY game_id,id DESC").fetchall()
        allowed={g.game_id for g in bundle["fixtures"].itertuples()}
        current=quotes(bundle)
        current={r["game_id"]:r for r in current.to_dict("records")}
        for r in rows:
            old=r["payload"]
            # Line-only versions keep the ordinary freeze, whatever sim the game is on.
            if old["game_id"] not in allowed or not old.get("pick_contract") or now>=freeze_at(dict(kickoff=old["kickoff"]),config):
                continue
            q=current.get(old["game_id"],{})
            if number(q.get("consensus_spread")) is None or number(q.get("consensus_total")) is None or not q.get("odds_pull_timestamp"):
                continue
            p=copy.deepcopy(old)
            p.pop("system_update",None)
            p.pop("props_only",None)
            line=dict(spread=q["consensus_spread"],total=q["consensus_total"],timestamp=str(q.get("odds_pull_timestamp")))
            if all(line.get(k)==old.get("published_line",{}).get(k) for k in ("spread","total","timestamp")):
                continue
            p["published_line"]=line
            p["quote_only"]=True
            insert(p,conn,publication=True)


def clv_rows(conn):
    """First-publication-to-close evidence; missing historical prices stay missing."""
    rows=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions ORDER BY game_id,id DESC").fetchall()
    output=[]
    for r in rows:
        p=r["payload"]
        if not p.get("pick_contract") or instant(p["kickoff"])>datetime.now(timezone.utc):
            continue
        close=conn.execute("SELECT payload FROM ledger_market_milestones WHERE game_id=%s AND kind='close' ORDER BY at DESC,id DESC LIMIT 1",(p["game_id"],)).fetchone()
        q=(close or {}).get("payload",{})
        for market,c in p["pick_contract"].items():
            first=c["first"]
            entry=first.get("line")
            closing=number(q.get("spread" if market=="spread" else "total"))
            if market=="spread" and closing is not None:
                closing = -closing if first["side"]==p["home_team"] else closing
            value = (entry-closing if market=="spread" else (closing-entry)*(1 if first["side"]=="Over" else -1)) if market!='winner' and entry is not None and closing is not None else None
            if market=="winner":
                side="home" if first["side"]==p["home_team"] else "away"
                prices=conn.execute("SELECT price,pulled_at FROM ledger_market_quotes WHERE game_id=%s AND market='h2h' AND side=%s AND pulled_at<%s ORDER BY pulled_at DESC,id DESC",
                                    (p["game_id"],side,p["kickoff"])).fetchall()
                from statistics import median
                last=prices[0]["pulled_at"] if prices else None
                closing=median(r["price"] for r in prices if r["pulled_at"]==last) if last else None
                entry=first.get("price")
                a,b=implied(entry),implied(closing)
                value=b-a if a is not None and b is not None else None
            output.append(dict(game_id=p["game_id"],season=p["season"],week=p["week"],market=market,
                side=first["side"],entry=entry,closing=closing,clv=value,first_published=first["entered_at"],
                grade_pick=c["side"],grade_line=c.get("line"),grade_price=c.get("price"),
                units="Probability" if market=="winner" else "Points"))
    return output
