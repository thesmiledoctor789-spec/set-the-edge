"""Quota-guarded scores, independent of inference. Two credits per completed-score poll."""
from datetime import datetime, timezone, timedelta
import logging
import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab_store as store

LOG=logging.getLogger(__name__)


def ingest(bundle,events,conn,now):
    from src.odds import TEAM_NAMES
    from src import config
    from src.prediction_log import kickoff_time
    from src.simlab_scores import _ingest, _score
    for event in events:
        ko=pd.Timestamp(event.get("commence_time"))
        if pd.isna(ko): continue
        matches=[g for _,g in bundle["schedules"].iterrows()
                 if config.TEAM_ALIASES.get(g.home_team,g.home_team)==TEAM_NAMES.get(event.get("home_team"))
                 and config.TEAM_ALIASES.get(g.away_team,g.away_team)==TEAM_NAMES.get(event.get("away_team"))
                 and kickoff_time(g) and abs((pd.Timestamp(kickoff_time(g))-ko).total_seconds())<21600]
        if len(matches)!=1 or not event.get("scores"): continue
        g=matches[0]
        scores={r["name"]:_score(r["score"]) for r in event["scores"]}
        if event["home_team"] not in scores or event["away_team"] not in scores: continue
        home,away=scores[event["home_team"]],scores[event["away_team"]]
        state=dict(state="Final" if event.get("completed") else "Live",home_score=home,away_score=away,
                   provisional=True,discrepancy=False,updated_at=now.isoformat())
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) "
            "ON CONFLICT(name) DO UPDATE SET payload=excluded.payload",
            ("live-score:"+g.game_id,Jsonb(state)))
        if event.get("completed"):
            # Never replace a confirmed nflverse final with a later provider poll.
            known=conn.execute("SELECT f.source,c.pending_id FROM ledger_score_current c JOIN ledger_score_finals f "
                "ON f.id=c.final_id WHERE c.game_id=%s",(g.game_id,)).fetchone()
            if not known or (known["source"]=="odds_api" and not known["pending_id"]):
                _ingest(conn,dict(game_id=g.game_id,season=int(g.season),home_score=home,away_score=away,
                                 source="odds_api",fetched_at=now))


def poll(bundle):
    from src.simlab_market import LOCK, _request, _integer, min_credits
    from src.prediction_log import kickoff_time
    now=datetime.now(timezone.utc)
    windows=[kickoff_time(g) for _,g in bundle["schedules"].iterrows()]
    if not any(ko and ko<=now<=ko+timedelta(hours=6) for ko in windows):
        return {"skipped":"Outside game windows"}
    with store.connect() as conn:
        if not conn.execute("SELECT pg_try_advisory_lock(%s,%s) AS ok",LOCK).fetchone()["ok"]:
            return {"skipped":"Another odds request is active"}
        try:
            old=conn.execute("SELECT payload FROM ledger_settings WHERE name='live-score-poll'").fetchone()
            if old and now-pd.Timestamp(old["payload"]["attempted_at"])<timedelta(seconds=120):
                return {"skipped":"Scores checked recently"}
            state={"attempted_at":now.isoformat()}
            conn.execute("INSERT INTO ledger_settings(name,payload) VALUES('live-score-poll',%s) "
                         "ON CONFLICT(name) DO UPDATE SET payload=excluded.payload",(Jsonb(state),))
            conn.commit()
            _,headers,error=_request("sports/",{})
            remaining=_integer(headers,"x-requests-remaining")
            if error or remaining is None or remaining-2<min_credits():
                raise ValueError("Live scores paused: quota unavailable or reserve would be breached.")
            # Reserve the possible cost before the request, even if the process dies.
            conn.execute("INSERT INTO ledger_market_state(singleton,remaining,quota_checked_at) VALUES(1,%s,now()) "
                         "ON CONFLICT(singleton) DO UPDATE SET remaining=excluded.remaining,quota_checked_at=now()",
                         (remaining-2,))
            conn.commit()
            events,headers,error=_request("sports/americanfootball_nfl/scores/",{"daysFrom":1,"dateFormat":"iso"})
            after=_integer(headers,"x-requests-remaining")
            if after is not None:
                conn.execute("UPDATE ledger_market_state SET remaining=%s,quota_checked_at=now() WHERE singleton=1",(after,))
                conn.commit()
            if error or not isinstance(events,list):
                raise ValueError("Live score response unavailable; existing scores were retained.")
            ingest(bundle,events,conn,now)
            state.update(credits_used=_integer(headers,"x-requests-last"),remaining=after,completed_at=now.isoformat())
            conn.execute("UPDATE ledger_settings SET payload=%s WHERE name='live-score-poll'",(Jsonb(state),))
            conn.commit()
        except Exception as exc:
            conn.rollback()
            state.update(error=str(exc))
            conn.execute("UPDATE ledger_settings SET payload=%s WHERE name='live-score-poll'",(Jsonb(state),))
            conn.commit()
            raise
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s,%s)",LOCK)
            conn.commit()
    from src.official_public import refresh
    refresh()
    return state


def confirm(bundle):
    """Free nflverse reconciliation; mismatch remains flagged for explicit review."""
    from src.simlab_scores import fetch_finals, _ingest
    now=datetime.now(timezone.utc)
    with store.connect() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(739462)")
        old=conn.execute("SELECT payload FROM ledger_settings WHERE name='live-score-confirm'").fetchone()
        if old and now-pd.Timestamp(old["payload"]["at"])<timedelta(minutes=15): return
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES('live-score-confirm',%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=excluded.payload",(Jsonb({"at":now.isoformat()}),))
        for row in fetch_finals(bundle["season"]):
            _ingest(conn,dict(row,fetched_at=now))
    from src.official_public import refresh
    refresh()
