"""Durable Phase 17 publication orchestration. Reuses append-only public versions.
All functions are private worker/admin entry points; public readers cannot invoke them.
"""
from datetime import datetime, timezone
import logging
import pandas as pd
import copy
import statistics
from psycopg.types.json import Jsonb
from src import simlab_store as db
from src.publication_policy import number, market_probability, transition, release_at, freeze_at


def retain_probability(payload, conn, *, historical=False):
    q = payload.setdefault("published_line", {})
    # Never join today's odds onto a historical wager. New publications retain
    # paired quotes from the same book/pull before computing the consensus.
    if not historical:
        rows = conn.execute("SELECT book,side,price,pulled_at,pull_id,market,number,source_updated_at FROM ledger_market_quotes "
            "WHERE game_id=%s AND pulled_at<=clock_timestamp() AND pulled_at<%s "
            "ORDER BY pulled_at DESC,id DESC", (payload["game_id"],payload["kickoff"])).fetchall()
        pairs = {}
        for r in rows:
            if r["market"] == "h2h":
                pairs.setdefault((r["pulled_at"],r["pull_id"],r["book"]), {})[r["side"]] = r["price"]
        paired = [(key, value) for key,value in pairs.items() if "home" in value and "away" in value]
        if paired:
            at = max(k[0] for k,v in paired)
            prices = [v for k,v in paired if k[0] == at]
            q["home_moneyline"] = statistics.median(v["home"] for v in prices)
            q["away_moneyline"] = statistics.median(v["away"] for v in prices)
            q["moneyline_at"] = at.isoformat()
            for side in ("home","away"):
                q[side+"_win_price"] = max(v[side] for v in prices)
            q["market_home_probability"] = statistics.median(market_probability({"home_moneyline":v["home"],"away_moneyline":v["away"]})[0] for v in prices)
            q["probability_source"] = "De-vigged moneyline"
        # Retain the price for the exact entry line, not a different book's line.
        at = q.get("timestamp")
        from src.market_quality import qualifying
        as_of = datetime.now(timezone.utc)
        for market, side, key, target in (("spreads","home","home_price",-1), ("spreads","away","away_price",1),
                                          ("totals","over","over_price",1), ("totals","under","under_price",1)):
            line = number(q.get("spread" if market == "spreads" else "total"))
            matches = [r for r in rows if r["market"] == market and r["side"] == side
                       and line is not None and number(r["number"]) == target*line
                       and at and r["pulled_at"] == pd.Timestamp(at)]
            q.pop(key, None)
            matches = qualifying(matches, target*line, as_of) if line is not None else []
            if matches:
                q[key] = max(r["price"] for r in matches)  # Actual best offered price at this exact line.
        # Best lines are optional entry evidence, never a replacement consensus.
        q["best_available"] = {}
        for market, sides in (("spreads", ("home", "away")), ("totals", ("over", "under"))):
            consensus = number(q.get("spread" if market == "spreads" else "total"))
            if consensus is None:
                continue
            for side in sides:
                base = -consensus if market == "spreads" and side == "home" else consensus
                available = [r for r in rows if r["market"] == market and r["side"] == side]
                if not available:
                    continue
                latest = max(r["pulled_at"] for r in available)
                candidates = qualifying([r for r in available if r["pulled_at"] == latest], base, as_of)
                if candidates:
                    best = sorted(candidates, key=lambda r: (
                        -r["number"] if side != "over" else r["number"],
                        -(number(r["price"]) or -100000), r["book"]))[0]
                    q["best_available"][side] = dict(line=best["number"], price=best["price"],
                        book=best["book"], source_updated_at=str(best["source_updated_at"]),
                        quoted_at=str(best["pulled_at"]), quote_age_minutes=best["quote_age_minutes"],
                        consensus_line=base)
    if not payload.get("margin_sigma"):
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                           (f"publication-margin-scale:{payload.get('season')}",)).fetchone()
        if row:
            payload["margin_sigma"] = row["payload"].get("sigma")
        else:
            from src.calibration import load_residual_scales
            from src.data_loader import DataUnavailableError
            try:
                payload["margin_sigma"] = load_residual_scales(payload["season"])["margin_std"]
            except (DataUnavailableError, KeyError, FileNotFoundError):
                pass  # Unknown calibration remains explicitly unavailable.
    probability, source = market_probability(q, payload.get("margin_sigma"))
    if probability is not None:
        q.update(market_home_probability=probability, probability_source=source)
    return payload


def prepare(payload, conn, now, *, strict=False):
    from src.workflow_settings import load
    config = load()
    conn.execute("SELECT pg_advisory_xact_lock(739201)")
    row = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s "
                       "ORDER BY id DESC LIMIT 1",(payload["game_id"],)).fetchone()
    old = copy.deepcopy(row["payload"]) if row else None
    if old:
        evidence=conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
            ("publication-evidence:"+payload["game_id"]+":"+str(old.get("published_at")),)).fetchone()
        if evidence:
            old.setdefault("conditions",{})["unit_indices"]=evidence["payload"]["unit_indices"]
            if payload.get("quote_only"):
                payload.setdefault("conditions",{})["unit_indices"]=copy.deepcopy(evidence["payload"]["unit_indices"])
    if old and old.get("simulated_at") and payload.get("simulated_at") and pd.Timestamp(payload["simulated_at"]) < pd.Timestamp(old["simulated_at"]):
        if strict:
            raise ValueError("A newer forecast is already published. Review the latest simulation instead.")
        return None
    if now >= freeze_at(payload, config):
        if strict:
            raise ValueError("Public picks are frozen two hours before kickoff (or the configured freeze time). No publication changed.")
        return None
    payload = retain_probability(copy.deepcopy(payload), conn)
    return transition(payload, old, now, config)


def candidate(bundle, job):
    from src.public_publish import snapshot
    from src.simlab import fixture
    stage = job["result"]
    result = stage["official"]
    game = fixture(bundle, job["game_id"])
    market = result.get("market", {})
    q = dict(timestamp=market.get("quoted_at"), spread=market.get("spread"), total=market.get("total"))
    first_line=copy.deepcopy(q)
    from src.simlab_market import quotes
    rows=quotes(bundle,pd.DataFrame([game]))
    if len(rows):
        actual=rows.iloc[0]
        at=actual.get("odds_pull_timestamp")
        if at and (not q.get("timestamp") or pd.Timestamp(at)>=pd.Timestamp(q["timestamp"])):
            q.update(timestamp=str(at),spread=actual.get("consensus_spread"),total=actual.get("consensus_total"))
            for side in ("home","away"):
                q[side+"_moneyline"]=actual.get("consensus_"+side+"_moneyline")
    if not q.get("timestamp"):
        raise ValueError("Captured market timestamp missing; update market data before publication.")
    from src.simlab_leans import prop_quotes
    p = snapshot(game, dict(results=result, inputs=stage["inputs"], saved_at=result["simmed_at"], tier="Unlocked",
                            prop_quotes=prop_quotes(game.game_id)),
                 line_history=[q], first_line=first_line)
    p["source_job_id"] = job["id"]
    p["source_stage"] = job["kind"]
    p["source_bundle_id"] = stage.get("bundle_id")
    p["conditions"]["unit_indices"] = {
        r["team"]+":"+r["unit"]: r["missing_index"] for r in result.get("availability", {}).get("units", [])}
    return p


def due(bundle, now=None):
    """Crash-safe, serialized release/re-sim consumption; never creates a lock."""
    import numpy as np
    from src.team_stats import STATS
    from src.workflow_settings import load
    from src.prediction_log import kickoff_time
    now = now or datetime.now(timezone.utc)
    config = load()
    with db.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        # Publish a scalar calibration descriptor, not raw draws. Reuse the
        # fitted, centered paired residual library without changing its values.
        pool = bundle.get("residual_pool")
        if pool is not None:
            idx = list(STATS).index("points")
            sigma = float(np.std(pool[:,idx]-pool[:,len(STATS)+idx],ddof=1))
            conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) "
                "ON CONFLICT(name) DO UPDATE SET payload=excluded.payload",
                (f"publication-margin-scale:{bundle['season']}",Jsonb(dict(sigma=sigma,bundle_id=bundle["bundle_id"],
                    source="Fitted paired prior-season margin residuals"))))
        for _, game in bundle["fixtures"].iterrows():
            ko = kickoff_time(game)
            if ko is None or now < release_at(ko) or now >= freeze_at(dict(kickoff=ko),config):
                continue
            try:
                with conn.transaction():
                    _publish_game(bundle,game,conn,config)
                conn.execute("DELETE FROM ledger_settings WHERE name=%s",("publication-error:"+game.game_id,))
            except Exception as exc:
                from src.workflow_worker import redact
                message=redact(str(exc))
                conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) "
                             "DO UPDATE SET payload=excluded.payload",("publication-error:"+game.game_id,
                             Jsonb(dict(message=message,at=now.isoformat()))))
                logging.getLogger(__name__).warning("Pick publication paused for %s: %s",game.game_id,message)


def _publish_game(bundle,game,conn,config):
    from src.public_publish import insert
    prior = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id DESC LIMIT 1",
                         (game.game_id,)).fetchone()
    rows = conn.execute("SELECT * FROM ledger_workflow_jobs WHERE status IN ('done','needs_review') AND "
        "((game_id=%s AND (kind IN ('initial','final','news') OR (kind='admin' AND payload->>'admin_action'='simulate')) "
        "AND result ? 'official') OR (kind='admin' AND payload->>'admin_action'='simulate_week' "
        "AND result->'official_by_game' ? %s)) ORDER BY finished_at,id",(game.game_id,game.game_id)).fetchall()
    rows=[dict(r,game_id=game.game_id,result=r["result"]["official_by_game"][game.game_id])
          if r["result"].get("official_by_game") else r for r in rows]
    if not rows:
        return
    if not prior:
        first = next((r for r in rows if r['kind']=='initial'),None)
        if not first:
            return  # Never relabel Final as First.
        if config["first_manual_approval"]:
            approved = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                                    ("first-approved:"+game.game_id,)).fetchone()
            if not approved or approved["payload"].get("job_id") != first["id"]:
                return
        insert(candidate(bundle,first),conn,publication=True)
        prior = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id DESC LIMIT 1",
                             (game.game_id,)).fetchone()
    seen = (prior or {}).get("payload",{}).get("source_job_id") or 0
    seen_at = (prior or {}).get("payload",{}).get("simulated_at")
    for job in rows:
        if job["id"] <= seen or job["kind"] == "initial" or (seen_at and pd.Timestamp(job["result"]["official"]["simmed_at"]) <= pd.Timestamp(seen_at)):
            continue
        # Same period only. Historical snapshots stay immutable; changes
        # are evaluated against the last public version at commit time.
        if job["season"] != bundle["season"] or job["week"] != bundle["week"]:
            continue
        insert(candidate(bundle,job),conn,publication=True)

def approve_first(bundle, game_id, job_id):
    from src.simlab import fixture
    fixture(bundle,game_id)
    with db.connect() as conn:
        row = conn.execute("SELECT id FROM ledger_workflow_jobs WHERE game_id=%s AND kind='initial' "
                           "AND status='done' ORDER BY id LIMIT 1",(game_id,)).fetchone()
        if not row or row["id"] != int(job_id):
            raise ValueError("First candidate changed; reload and review it again.")
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) "
                     "DO UPDATE SET payload=excluded.payload",("first-approved:"+game_id,
                     Jsonb(dict(job_id=row["id"],approved_at=datetime.now(timezone.utc).isoformat()))))
    return dict(approved=True,message="First candidate approved for Tuesday 8 AM CT (or the next worker check if overdue).")


def timeline(game, jobs, conn, config):
    from src.prediction_log import kickoff_time
    ko = kickoff_time(game)
    rows = conn.execute("SELECT id,published_at,payload FROM ledger_public_versions WHERE game_id=%s ORDER BY id",
                        (game.game_id,)).fetchall()
    events = []
    if not any(j["game_id"]==game.game_id and j["kind"]=="initial" for j in jobs):
        events.append(dict(event="First sim",status="Scheduled",message="After prior week finals and complete nflverse data"))
    for j in jobs:
        if (j["game_id"] == game.game_id or game.game_id in (j.get("result") or {}).get("official_by_game",{})) and (j["kind"] in ("initial","final","news") or j.get("payload",{}).get("admin_action") in ("simulate","simulate_week")):
            events.append(dict(event="First sim" if j["kind"]=="initial" else "Re-sim",at=j.get("finished_at") or j.get("planned_at"),
                status=j["status"],job_id=j["id"]))
    for r in rows:
        p=r["payload"]
        if p.get("system_update"):
            continue
        events.append(dict(event="Line update" if p.get("quote_only") else "Publication",at=r["published_at"],version=r["id"],
                           triggers=p.get("change_triggers",[]),picks=p.get("published_pick") or p.get("locked_pick")))
    if ko:
        events.extend([dict(event="First publication scheduled",at=release_at(ko)),
                       dict(event="Picks freeze",at=freeze_at(dict(kickoff=ko),config))])
    from src.official_public import status_for
    status=status_for(dict(game_id=game.game_id,grade=game.to_dict()),conn)
    events.append(dict(event="Game status",status=status["state"],at=status.get("updated_at")))
    first=next((j for j in reversed(jobs) if j["game_id"]==game.game_id and j["kind"]=="initial" and j["status"]=="done"),None)
    error=conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",("publication-error:"+game.game_id,)).fetchone()
    if error:
        events.append(dict(event="Publication needs attention",**error["payload"]))
    events.sort(key=lambda e: str(e.get("at") or "9999"))
    return dict(events=events,already_published=bool(rows),first_job_id=first["id"] if first else None,
                first_summary=(first or {}).get("result",{}).get("summary"),manual_approval=config["first_manual_approval"])
