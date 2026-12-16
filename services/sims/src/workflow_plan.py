"""Pure CT/DST scheduling. These offsets never change model or lock rules."""
from datetime import datetime, time, timedelta, timezone
import os
from zoneinfo import ZoneInfo

from src.prediction_log import kickoff_time

CT = ZoneInfo("America/Chicago")


def _days(name, default):
    value = int(os.getenv(name, str(default)))
    if not 0 <= value <= 7:
        raise ValueError(name + " must be between 0 and 7")
    return value


def game_stages(game, config=None):
    from src.workflow_settings import defaults, validate
    config = validate(config if config is not None else defaults())
    ko = kickoff_time(game)
    if ko is None:
        raise ValueError("Kickoff is unknown; no automated stages can be scheduled")
    local = ko.astimezone(CT)
    initial = datetime.combine(local.date()-timedelta(days=config["initial_days"]),
                              time.fromisoformat(config["initial_time"]), CT)
    key = {3: "thursday_time", 6: "sunday_time", 0: "monday_time"}.get(local.weekday(), "sunday_time")
    final = datetime.combine(local.date()-timedelta(days=1), time.fromisoformat(config[key]), CT)
    hours = config["game_day_hours"]
    if not 0 < hours <= 48 or not initial < final < ko:
        raise ValueError("Stage offsets must put Initial before Final and both before kickoff")
    day = ko-timedelta(hours=hours)
    if local.time() < time.fromisoformat(config["early_cutoff"]):
        day = datetime.combine(local.date()-timedelta(days=1),
                               time.fromisoformat(config["early_kit_time"]), CT)
    if day <= final:
        raise ValueError("Game-day pull must follow Final")
    return {k: v.astimezone(timezone.utc) for k, v in
            dict(initial=initial, final=final, game_day=day,
                 reminder=ko-timedelta(hours=4)).items()}


def weekly_slot(now):
    """Most recent Tuesday 06:00 CT, used as a stable weekly idempotency key."""
    local = now.astimezone(CT)
    day = local.date()-timedelta(days=(local.weekday()-1) % 7)
    at = datetime.combine(day, time(6), CT)
    if at > local:
        at -= timedelta(days=7)
    return at.astimezone(timezone.utc)


def injury_slot(now):
    local = now.astimezone(CT)
    at = datetime.combine(local.date(), time.fromisoformat(os.getenv("WORKFLOW_INJURY_CT", "08:00")), CT)
    return at.astimezone(timezone.utc) if local.weekday() in (2, 3, 4, 5) and local >= at else None


def credit_plan(bundle):
    from src.simlab_market import status, min_credits
    # One live request = spreads, totals, h2h for one region = up to 3 credits.
    from src.workflow_settings import load
    config = load()
    times = {at for game in bundle["fixtures"].itertuples()
             for kind, at in game_stages(game, config).items() if kind != "reminder"}
    state = status()
    from src.simlab_prop_market import ESTIMATED_CREDITS, enabled
    # One props request per game per publishing stage (Initial, Final, game day).
    prop_calls = 3*len(bundle["fixtures"]) if enabled() else 0
    return dict(calls=len(times), credits=3*len(times), min_remaining=min_credits(),
                prop_calls=prop_calls, prop_credits=prop_calls*ESTIMATED_CREDITS,
                remaining=state.get("remaining"), note="Upper bound; simultaneous stages share pulls. "
                "Props cost only the markets books have posted. Re-runs and market-scheduler "
                "pulls are additional and quota-guarded.")
