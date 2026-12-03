"""One-shot rollback-only fixture. Never imported into the serving API process.

Only input/simulation/quote sources are transaction-local fixtures. The real
official table, immutability triggers, writer authority, CSV validator and outbox
insert are exercised unchanged. No paid requests, model runs or commits.
"""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
import os
import sys
from uuid import uuid4

import pandas as pd
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


class RollbackOnly(psycopg.Connection):
    def commit(self):
        raise RuntimeError("A rehearsal cannot commit")


def run(descriptor):
    from src import simlab, simlab_store as db, simlab_market, admin_lock_authority
    gid = "rehearsal_" + uuid4().hex
    now = datetime.now(timezone.utc)
    game = dict(game_id=gid, season=int(descriptor["season"]), week=int(descriptor["week"]),
                home_team="MIN", away_team="BUF",
                gameday=(now + timedelta(days=2)).date().isoformat(), gametime="13:00",
                home_score=None, away_score=None)
    inputs = dict(qbs={"BUF":"Rehearsal Away QB", "MIN":"Rehearsal Home QB"},
                  players=[], weather=dict(temperature=60, wind=0, precipitation=0, roof="closed"),
                  manual_spread=None, manual_total=None)
    projection = dict(game_id=gid, projected_margin=1.5, projected_total=44.5)
    for side, team in (("away","BUF"), ("home","MIN")):
        projection.update({side+"_starter_qb_id":"rehearsal-"+team,
                           side+"_starter_qb_name":inputs["qbs"][team],
                           side+"_qb_source":"rehearsal-only fixture"})
    result = dict(simmed_at=now.isoformat(), projection=projection)
    bundle = dict(descriptor, fixtures=pd.DataFrame([game]), errors=[],
                  holds=[dict(team=t, season=game["season"], week=game["week"]) for t in inputs["qbs"]])
    conn = RollbackOnly.connect(os.environ["DATABASE_URL"], row_factory=dict_row)
    original_connect, original_roster = db.connect, simlab.roster
    original_request = simlab_market._request
    @contextmanager
    def connect():
        yield conn
    def no_network(*a, **k):
        raise RuntimeError("Network calls are forbidden inside the rehearsal fixture")
    def refused(name, action):
        try:
            action()
        except ValueError:
            return name
        raise RuntimeError(name + " guard did not refuse the invalid fixture")
    try:
        # All temp objects disappear on rollback. No schema is installed.
        for table in ("ledger_overrides", "ledger_simulations", "ledger_market_pulls", "ledger_market_quotes"):
            conn.execute(sql.SQL("CREATE TEMP TABLE {} (LIKE public.{} INCLUDING DEFAULTS "
                                 "INCLUDING CONSTRAINTS INCLUDING INDEXES) ON COMMIT DROP").format(
                                     sql.Identifier(table), sql.Identifier(table)))
        # Explicit quote IDs avoid advancing a live market sequence.
        db.connect = connect
        simlab.roster = lambda b, team: pd.DataFrame([
            dict(player_name=inputs["qbs"][team], position="QB")])
        simlab_market._request = no_network
        for team, qb in inputs["qbs"].items():
            db.save_override("qb", dict(season=game["season"], week=game["week"], team=team, qb_name=qb), conn=conn)
        conn.execute("INSERT INTO ledger_simulations(game_id,bundle_id,inputs,baseline,results) "
                     "VALUES(%s,%s,%s,%s,%s)",
                     (gid, bundle["bundle_id"], Jsonb(inputs), Jsonb(result), Jsonb(result)))
        pull = str(uuid4())
        conn.execute("INSERT INTO ledger_market_pulls(id,pulled_at,reason,status,payload) "
                     "VALUES(%s,%s,'rehearsal','success','{}')", (pull, now))
        quotes = [("spreads","home",-1), ("spreads","away",1),
                  ("totals","over",44), ("totals","under",44)]
        for i, (market, side, number) in enumerate(quotes):
            conn.execute("INSERT INTO ledger_market_quotes"
                         "(id,pull_id,pulled_at,game_id,event_id,book,market,side,number,price) "
                         "VALUES(%s,%s,%s,%s,'rehearsal','rehearsal',%s,%s,%s,-110)",
                         (i+1,pull,now,gid,market,side,number))
        review = simlab.lock_review(bundle, gid, inputs)
        surface = admin_lock_authority.owner(conn)
        negative = [refused("writer authority", lambda: admin_lock_authority.require(
            "web" if surface == "legacy" else "legacy", conn))]
        from src.picks import check_before_kickoff, lock_picks
        past = pd.DataFrame([{**game, "gameday":"2020-01-01"}])
        negative.append(refused("started game", lambda: check_before_kickoff(past)))
        changed = {**review, "token":"not-the-confirmed-QB-token"}
        negative.append(refused("changed QB confirmation", lambda: simlab.execute_lock(
            bundle,gid,inputs,changed,surface=surface,dry_run=True)))
        wrong = {**inputs, "qbs":{**inputs["qbs"],"MIN":"Unreviewed QB"}}
        negative.append(refused("invalid QB", lambda: simlab.lock_review(bundle,gid,wrong)))
        stale = {**review, "identity":"outdated-simulation"}
        negative.append(refused("stale simulation confirmation", lambda: simlab.execute_lock(
            bundle,gid,inputs,stale,surface=surface,dry_run=True)))
        # A savepoint discards the sentinel row after proving existing-pick and
        # immutable-update refusals on the actual official table.
        class DiscardSentinel(Exception):
            pass
        try:
            with conn.transaction():
                conn.execute("INSERT INTO public.ledger_picks(game_id,payload,inputs) VALUES(%s,%s,'{}')",
                             (gid, Jsonb({"game_id":gid, "model_version":bundle["model_version"],
                                          "locked_at":now.isoformat()})))
                negative.append(refused("existing locked pick", lambda: simlab.lock_review(bundle,gid,inputs)))
                try:
                    with conn.transaction():
                        conn.execute("UPDATE public.ledger_picks SET payload='{}' WHERE game_id=%s", (gid,))
                except psycopg.errors.RaiseException:
                    negative.append("immutable official pick")
                else:
                    raise RuntimeError("Official immutability guard did not refuse an update")
                raise DiscardSentinel()
        except DiscardSentinel:
            pass
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory(prefix="ledger-rehearsal-") as folder:
            negative.append(refused("stale odds", lambda: lock_picks(
                pd.DataFrame([projection]), pd.DataFrame([game]),
                dict(status="ok",pull_id=pull,pull_timestamp=(now-timedelta(days=30)).isoformat()),
                path=Path(folder)/"stale.csv")))
        count = simlab.execute_lock(bundle,gid,inputs,review,surface=surface,dry_run=True)
        if count != 1:
            raise RuntimeError("Rehearsal did not insert exactly one pick")
        # execute_lock rolled back the entire connection, including temp sources.
        for table in ("ledger_picks", "ledger_public_lock_outbox", "ledger_public_versions"):
            if conn.execute(sql.SQL("SELECT count(*) n FROM public.{} WHERE game_id=%s").format(
                    sql.Identifier(table)), (gid,)).fetchone()["n"]:
                raise RuntimeError("Rollback left a row in " + table)
        return dict(rolled_back=True, game_id=gid, negative_guards=negative)
    finally:
        conn.rollback()
        conn.close()
        db.connect, simlab.roster = original_connect, original_roster
        simlab_market._request = original_request


if __name__ == "__main__":
    try:
        print(json.dumps(run(json.load(sys.stdin))))
    except Exception as exc:
        from src.workflow_worker import redact
        print(redact(str(exc)), file=sys.stderr)
        raise SystemExit(1)
