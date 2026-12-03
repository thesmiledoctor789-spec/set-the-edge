"""DST-aware CT pull planning and a DB-coordinated in-process scheduler."""
from __future__ import annotations

import calendar
from datetime import datetime, date, time, timedelta, timezone
import logging
import os
import threading
from zoneinfo import ZoneInfo

from src import simlab_store as store
from src.prediction_log import kickoff_time

CT = ZoneInfo("America/Chicago")
LOG = logging.getLogger(__name__)


def settings():
    times = [time.fromisoformat(t.strip()) for t in os.getenv("MARKET_CT_TIMES", "09:00,15:00,21:00").split(",")]
    offsets = [int(n) for n in os.getenv("MARKET_PRE_KICKOFF_MINUTES", "120,15").split(",")]
    if any(n <= 0 or n > 1440 for n in offsets):
        raise ValueError("Market pre-kickoff offsets must be 1–1440 minutes.")
    return times, offsets


def plan(schedules, year, month):
    times, offsets = settings()
    slots = {}
    def add(at, reason):
        at = at.astimezone(timezone.utc)
        slots.setdefault(at, set()).add(reason)
    for day in range(1, calendar.monthrange(year, month)[1]+1):
        local_date = date(year, month, day)
        if local_date.weekday() < 6:
            for clock in times:
                add(datetime.combine(local_date, clock, CT), "Regular Mon–Sat")
    for g in schedules.itertuples(index=False):
        ko = kickoff_time(g)
        if ko is None:
            continue
        for minutes in offsets:
            at = ko-timedelta(minutes=minutes)
            local = at.astimezone(CT)
            if (local.year, local.month) == (year, month):
                add(at, f"{minutes} min before {ko.astimezone(CT):%a %m/%d %I:%M %p} kickoff")
    # Exact duplicate kickoff windows and regular slots share a single paid pull.
    return [dict(at=at, reason="; ".join(sorted(reasons))) for at, reasons in sorted(slots.items())]


def info(bundle):
    from src.simlab_market import min_credits
    now = datetime.now(timezone.utc)
    local = now.astimezone(CT)
    slots = plan(bundle["schedules"], local.year, local.month)
    next_month = (local.date().replace(day=28)+timedelta(days=4)).replace(day=1)
    future = slots+plan(bundle["schedules"], next_month.year, next_month.month)
    times, offsets = settings()
    return dict(enabled=os.getenv("MARKET_SCHEDULER_ENABLED", "false").lower() == "true",
                next_pulls=[r for r in future if r["at"] > now][:30],
                monthly_calls=len(slots), monthly_credits=3*len(slots),
                month=local.strftime("%B %Y"), regular_times=[t.strftime("%H:%M") for t in times],
                pre_kickoff_minutes=offsets, min_credits=min_credits())


def run_due(bundle, now=None):
    """One attempt per scheduled slot across VM/process restarts."""
    from src.simlab_market import refresh
    now = now or datetime.now(timezone.utc)
    local = now.astimezone(CT)
    slots = plan(bundle["schedules"], local.year, local.month)
    # Ten-minute grace for a restart/rate-limit collision. Never label a late
    # snapshot as a pre-kickoff close; consensus eligibility uses actual time.
    for slot in slots:
        if not timedelta(0) <= now-slot["at"] <= timedelta(minutes=10):
            continue
        key = slot["at"].isoformat()
        with store.connect() as conn:
            claimed = conn.execute("INSERT INTO ledger_market_jobs(slot,planned_at,status) VALUES(%s,%s,'running') "
                                   "ON CONFLICT(slot) DO UPDATE SET started_at=now(),status='running',"
                                   "message=NULL,finished_at=NULL "
                                   "WHERE (ledger_market_jobs.status='running' AND "
                                   "ledger_market_jobs.started_at < now()-interval '2 minutes') "
                                   "OR (ledger_market_jobs.status='error' AND "
                                   "ledger_market_jobs.message LIKE 'Could not verify remaining Odds API credits%%' "
                                   "AND ledger_market_jobs.finished_at < now()-interval '5 minutes') RETURNING slot",
                                   (key, slot["at"])).fetchone()
        if not claimed:
            continue
        try:
            with store.connect() as conn:
                covered = conn.execute("SELECT 1 FROM ledger_market_pulls WHERE status='success' "
                                       "AND pulled_at >= %s AND pulled_at <= %s LIMIT 1",
                                       (slot["at"]-timedelta(minutes=5), now)).fetchone()
            if covered:
                status, message = "success", "Covered by a recent successful market pull."
            else:
                refresh(bundle, reason="scheduled: "+slot["reason"])
                status, message = "success", None
        except RuntimeError as exc:
            message = str(exc)
            if "5 minutes" in message or "already running" in message:
                # This slot has not made a paid request. Release it so the
                # next tick can coalesce/retry inside its grace window.
                with store.connect() as conn:
                    conn.execute("DELETE FROM ledger_market_jobs WHERE slot=%s", (key,))
                continue
            status = "error"
        except Exception:
            status, message = "error", "Market schedule failed; inspect schema/configuration."
        with store.connect() as conn:
            conn.execute("UPDATE ledger_market_jobs SET status=%s,message=%s,finished_at=now() WHERE slot=%s",
                         (status, message, key))
        LOG.info("Scheduled market pull %s: %s", key, status)


def start():
    """Called by the server process, not by a browser session or a rerun."""
    if os.getenv("MARKET_SCHEDULER_ENABLED", "false").lower() != "true":
        return
    def loop():
        from src.publish_model import load_cached_model
        bundle = None
        logged_month = None
        while True:
            try:
                # Refresh the published pointer hourly without fitting anything.
                hour = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H")
                if bundle is None or getattr(loop, "loaded_hour", None) != hour:
                    bundle = load_cached_model()
                    loop.loaded_hour = hour
                planned = info(bundle)
                if planned["month"] != logged_month:
                    LOG.info("Market plan %s: %s scheduled pulls, up to %s credits (3 markets × US).",
                             planned["month"], planned["monthly_calls"], planned["monthly_credits"])
                    logged_month = planned["month"]
                run_due(bundle)
            except Exception:
                # Never log arbitrary provider errors/URLs or credentials.
                LOG.warning("Market scheduler unavailable; check schema, published bundle and configuration.")
            threading.Event().wait(30)
    thread = threading.Thread(target=loop, name="ledger-market-scheduler", daemon=True)
    thread.start()
    return thread
