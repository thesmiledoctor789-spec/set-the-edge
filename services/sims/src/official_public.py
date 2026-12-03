"""Publication accounting only. Never inference, lock mutation or private picks."""
from datetime import datetime, timezone
import copy
import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab_store as store
from src.publication_policy import number, market_probability, winner_thresholds


def outcome(value):
    return "pending" if value is None else "W" if value > 0 else "L" if value < 0 else "P"


def evaluate(payload, status=None, published_at=None):
    """Grade every published side, including close picks, at its entry line."""
    s = payload.get("summary", {})
    line = payload.get("published_line", {})
    margin, total = s.get("projected_margin"), s.get("projected_total")
    spread, ou = line.get("spread"), line.get("total")
    if spread is None:
        spread = s.get("consensus_spread")
    if ou is None:
        ou = s.get("consensus_total")
    status = status or {}
    hs, aws = status.get("home_score"), status.get("away_score")
    final = status.get("state") == "Final" and hs is not None and aws is not None
    # Both stored margins are home-positive, NOT betting handicaps.
    delta = margin - spread if margin is not None and spread is not None else None
    td = total - ou if total is not None and ou is not None else None
    retained = payload.get("published_pick") or payload.get("locked_pick") or payload.get("grade") or {}
    stored_ats = retained.get("ats_pick")
    stored_ou = retained.get("ou_pick")
    team = retained.get("ats_pick_team")
    if not team and stored_ats:
        team = stored_ats.split()[0]
    home = team == payload["home_team"]
    handicap = retained.get("ats_handicap")
    if handicap is None and stored_ats:
        try:
            handicap = float(stored_ats.split()[-1].replace("PK", "0"))
        except ValueError:
            pass
    handicap = float(handicap) if handicap is not None else None
    over = str(stored_ou or "").startswith("Over")
    total_line = None
    if stored_ou:
        try:
            total_line = float(stored_ou.split()[-1])
        except ValueError:
            pass
    # Historical publication line_history sometimes ended with a newer quote
    # than the reviewed pick. Compare and grade at the retained wager's line.
    if handicap is not None and team:
        spread = -handicap if home else handicap
    if total_line is not None:
        ou = total_line
    delta = margin-spread if margin is not None and spread is not None else None
    td = total-ou if total is not None and ou is not None else None
    probability=s.get("win_probability_home")
    whome = (retained.get("winner_pick") == payload["home_team"] if retained.get("winner_pick") else
             (probability if probability is not None else (.5 if margin is None else int(margin >= 0))) >= .5)
    def tag(d):
        return "close" if d is None or abs(d) < .5 else "strong" if abs(d) >= 3 else "lean"
    picks = {
        "winner": dict(pick=payload["home_team"] if whome else payload["away_team"],
            model=(-margin if whome else margin) if margin is not None else None,
            market=(spread if whome else -spread) if spread is not None else None,
            value=abs(delta) if delta is not None else None, tag=tag(delta),
            result=outcome((hs-aws)*(1 if whome else -1)) if final else "pending"),
        "spread": dict(pick=stored_ats or "Stored pick unavailable",
            team=team, line=handicap, price=retained.get("ats_price"),
            model=(-margin if home else margin) if margin is not None else None,
            market=(-spread if home else spread) if spread is not None else None,
            value=abs(delta) if delta is not None else None,tag=tag(delta),
            result=outcome((hs-aws)*(1 if home else -1)+handicap) if final and handicap is not None and team else "pending"),
        "total": dict(pick=stored_ou or "Stored pick unavailable",model=total,market=total_line,
            line=total_line,price=retained.get("ou_price"),
            value=abs(td) if td is not None else None,tag=tag(td),
            result=outcome((hs+aws-total_line)*(1 if over else -1)) if final and total_line is not None else "pending")}
    def favored(home_handicap):
        if home_handicap is None: return "—"
        if home_handicap == 0: return "PK"
        return f"{payload['home_team'] if home_handicap < 0 else payload['away_team']} -{abs(home_handicap):.1f}"
    for market in ("winner","spread"):
        picks[market].update(model_label=favored(-margin if margin is not None else None),
                             market_label=favored(-spread if spread is not None else None))
    market_home, probability_source = market_probability(line, payload.get("margin_sigma"))
    mp = (market_home if whome else 1-market_home) if market_home is not None else None
    wp = (probability if whome else 1-probability) if probability is not None else None
    # Local CDF equivalents of the unchanged .5 / 3 point ATS tag thresholds.
    edge = wp-mp if wp is not None and mp is not None else None
    lean_cut,strong_cut=winner_thresholds(mp,payload.get("margin_sigma"))
    picks["winner"].update(model=wp,market=mp,model_label=None,market_label=None,
        value=edge, probability_source=probability_source,
        tag="close" if edge is None or edge < lean_cut else "strong" if edge >= strong_cut else "lean")
    if payload.get("pick_contract"):
        # Current value follows the new forecast/quote, never the grading line.
        current_spread, current_total = number(line.get("spread")), number(line.get("total"))
        for market, entry in payload["pick_contract"].items():
            row = picks[market]
            now_line = (current_total if market == "total" else
                        (-current_spread if home else current_spread) if current_spread is not None else None)
            if market == "spread":
                value = (margin-current_spread)*(1 if home else -1) if margin is not None and current_spread is not None else None
                row.update(market=now_line, market_label=favored(-current_spread) if current_spread is not None else "—",
                           value=value, tag="close" if value is None or value < .5 else "strong" if value >= 3 else "lean")
            elif market == "total":
                value = (total-current_total)*(1 if over else -1) if total is not None and current_total is not None else None
                row.update(market=current_total,value=value,tag="close" if value is None or value < .5 else "strong" if value >= 3 else "lean")
            row.update(changed_at=entry.get("changed_at"),was=entry.get("was"),entered_at=entry.get("entered_at"))
            # Historical entry evidence stays visible as historical, never
            # presented as a current executable quote.
            row.update(entry_book=entry.get("book"), entry_quote_age_minutes=entry.get("quote_age_minutes"))
            if market != "winner" and now_line is not None and now_line != entry.get("line"):
                from src.publication_policy import label
                grading_line = f"{entry['line']:+g}" if market == "spread" else f"{entry['line']:g}"
                row["line_note"] = f"Published {row['pick']} · now {label(market,entry['side'],now_line)}. Graded at {grading_line}."
    from src.official_record import accounting
    for market, pick in picks.items():
        if market == "winner":
            pick["price"] = (payload.get("pick_contract", {}).get("winner", {}).get("price")
                             or line.get("home_moneyline" if whome else "away_moneyline"))
        pick.update({k:v for k,v in accounting(pick, market).items() if k != "result"})
    ko = payload.get("kickoff")
    at = published_at or payload.get("published_at")
    eligible = bool(ko and at and pd.Timestamp(at) < pd.Timestamp(ko) and
                    payload.get("tier") != "Retro" and not (payload.get("season")==2026 and payload.get("week")==8))
    return dict(eligible=eligible,published_at=str(at),picks=picks)


def status_for(payload, conn):
    from src.publication_policy import instant
    ko = payload.get("kickoff")
    if not ko and payload.get("grade",{}).get("gameday"):
        from src.prediction_log import kickoff_time
        ko = kickoff_time(pd.Series(payload["grade"]))
    if ko and datetime.now(timezone.utc) < instant(ko):
        return dict(state="Scheduled",home_score=None,away_score=None,provisional=False,discrepancy=False)
    score = conn.execute("SELECT f.*,c.pending_id FROM ledger_score_current c "
        "JOIN ledger_score_finals f ON f.id=c.final_id WHERE c.game_id=%s",(payload["game_id"],)).fetchone()
    if score:
        return dict(state="Final",home_score=score["home_score"],away_score=score["away_score"],
                    provisional=score["source"]=="odds_api",discrepancy=bool(score["pending_id"]))
    live = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                        ("live-score:"+payload["game_id"],)).fetchone()
    if live:
        return live["payload"]
    g = payload.get("grade",{})
    final = number(g.get("home_score")) is not None and number(g.get("away_score")) is not None
    return dict(state="Final" if final else "Live" if ko else "Scheduled", home_score=number(g.get("home_score")),
                away_score=number(g.get("away_score")),provisional=False,discrepancy=False)


def enrich(payload, conn, *, candidate=False):
    """Automatic updates can refresh scores, never move the publication cutoff."""
    p=copy.deepcopy(payload)
    ko=p.get("kickoff")
    if ko:
        from src.publication_policy import release_at
        p["public_week_at"]=release_at(ko).isoformat()
    prior=None
    if ko and not candidate:
        prior=conn.execute("SELECT payload,published_at FROM ledger_public_versions WHERE game_id=%s "
            "AND published_at<%s AND coalesce(payload->>'system_update','false')<>'true' "
            "ORDER BY published_at DESC,id DESC LIMIT 1",(p["game_id"],ko)).fetchone()
    source=prior["payload"] if prior else p
    at=prior["published_at"] if prior else p.get("published_at")
    from src.publication_runtime import retain_probability
    source=retain_probability(copy.deepcopy(source), conn, historical=True)
    p["status"]=status_for(p,conn)
    p["official"]=evaluate(source,p["status"],at)
    if not candidate and prior is None:
        # An old lock time or client timestamp is not proof of public availability.
        p["official"]["eligible"]=False
    from src.official_props import frozen_rows
    selected=frozen_rows(conn,p)
    p["official_props"]=selected
    from src.props_report import settle
    finals={r["player_id"]:r["payload"] for r in conn.execute(
        "SELECT player_id,payload FROM ledger_prop_finals WHERE season=%s AND week=%s",(p["season"],p["week"]))}
    game=pd.Series(dict(p,home_score=p["status"].get("home_score") if p["status"]["state"]=="Final" else None,
                             away_score=p["status"].get("away_score") if p["status"]["state"]=="Final" else None))
    p["official_prop_record"]=settle(selected,finals,game)
    return store.safe_json(p)


def refresh():
    """Publish derived display updates only; no new forecast is introduced."""
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        rows=conn.execute("SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions ORDER BY game_id,id DESC").fetchall()
        for row in rows:
            old=row["payload"]
            if old.get("tier")=="Retro":
                continue
            new=enrich(old,conn)
            if any(new.get(k)!=old.get(k) for k in ("official","status","official_props","official_prop_record")):
                new["system_update"]=True
                conn.execute("INSERT INTO ledger_public_versions(game_id,payload) VALUES(%s,%s)",
                             (new["game_id"],Jsonb(new)))


def guarded_publish(bundle,gid,inputs,review):
    """Keep original locks immutable; a new reviewed public version is separate."""
    from src import simlab
    if gid not in {r["game_id"] for r in store.picks()}:
        return simlab.execute_lock(bundle,gid,inputs,review,surface="web")
    from src.admin_lock_authority import require, require_current_final
    from src.simlab_market import lock_quotes
    from src.picks import check_before_kickoff
    from src.public_publish import snapshot, insert
    require_current_final(bundle,gid,inputs)
    current=simlab.lock_review(bundle,gid,inputs,publication=True)
    if current["token"]!=review["token"] or current["identity"]!=review["identity"]:
        raise ValueError("Inputs changed since QB confirmation. Review again.")
    game=simlab.fixture(bundle,gid)
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739201)")
        require("web",conn)
        pinned=conn.execute("SELECT * FROM ledger_simulations WHERE game_id=%s FOR SHARE",(gid,)).fetchone()
        if not pinned or pinned["results"]["simmed_at"]!=current["result"]["simmed_at"]:
            raise ValueError("The simulation changed. Review it again.")
        triggers=conn.execute("SELECT count(*) AS n FROM pg_trigger WHERE tgrelid='ledger_picks'::regclass "
                              "AND NOT tgisinternal AND tgenabled <> 'D'").fetchone()["n"]
        if triggers<2: raise ValueError("Database immutability triggers are missing; refusing to publish.")
        games=pd.DataFrame([game])
        check_before_kickoff(games)
        _,quotes=lock_quotes(bundle,games)
        q=quotes.iloc[0]
        observation=dict(results=pinned["results"],inputs=inputs,saved_at=pinned["results"]["simmed_at"],tier="Unlocked")
        from src.simlab_leans import prop_quotes
        observation["prop_quotes"]=prop_quotes(gid)
        payload=snapshot(game,observation,line_history=[dict(timestamp=datetime.now(timezone.utc).isoformat(),
                         spread=float(q["consensus_spread"]),total=float(q["consensus_total"]),
                         home_moneyline=q.get("consensus_home_moneyline"),
                         away_moneyline=q.get("consensus_away_moneyline"))])
        insert(payload,conn,publication=True)
    return 1
