"""Durable scheduling preferences; no model, market, or lock rules."""
import math
import os
from datetime import time
from psycopg.types.json import Jsonb
from src import simlab_store as db

KEY = "admin_workflow_schedule"


def defaults():
    return dict(initial_days=int(os.getenv("WORKFLOW_INITIAL_DAYS", "2")), initial_time=os.getenv("WORKFLOW_INITIAL_CT", "10:00"),
                thursday_time=os.getenv("WORKFLOW_FINAL_CT", "18:00"),
                sunday_time=os.getenv("WORKFLOW_FINAL_CT", "18:00"),
                monday_time=os.getenv("WORKFLOW_FINAL_CT", "18:00"),
                game_day_hours=float(os.getenv("WORKFLOW_GAME_DAY_HOURS", "3")),
                early_cutoff="11:00", early_kit_time="20:00", first_manual_approval=False,
                freeze_hours=2., availability_change=.15, wind_change_mph=15.,
                spread_flip_points=1.5, total_flip_points=2., winner_flip_probability=.06)


def validate(value):
    if not isinstance(value, dict) or set(value) - set(defaults()):
        raise ValueError("Unknown schedule setting")
    result = {**defaults(), **value}
    for key in ("initial_time", "thursday_time", "sunday_time", "monday_time",
                "early_cutoff", "early_kit_time"):
        v = result[key]
        if not isinstance(v, str) or len(v) != 5:
            raise ValueError("Schedule times must use HH:MM Central Time")
        try:
            time.fromisoformat(v)
        except ValueError:
            raise ValueError("Schedule times must use HH:MM Central Time") from None
    if isinstance(result["initial_days"], bool) or result["initial_days"] != 2:
        raise ValueError("Initial capture stays two days before kickoff")
    hours = result["game_day_hours"]
    if isinstance(hours, bool) or not isinstance(hours, (int, float)) or not math.isfinite(hours) or not 1 <= hours <= 24:
        raise ValueError("Game-day lead time must be between 1 and 24 hours")
    if not isinstance(result["first_manual_approval"], bool):
        raise ValueError("Manual approval must be on or off")
    for key, lo, hi in (("freeze_hours",0,24),("availability_change",.001,10),("wind_change_mph",1,100),
                        ("spread_flip_points",.01,20),("total_flip_points",.01,30),("winner_flip_probability",.001,1)):
        x=result[key]
        if isinstance(x,bool) or not isinstance(x,(float,int)) or not math.isfinite(x) or not lo <= x <= hi:
            raise ValueError(key.replace("_"," ").title()+" is outside its allowed range")
    return result


def load():
    with db.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (KEY,)).fetchone()
    return validate(row["payload"] if row else {})


def save(value, fixtures):
    from src.workflow_plan import game_stages
    config = validate(value)
    for game in fixtures.itertuples():
        game_stages(game, config)
    with db.connect() as conn:
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) "
                     "ON CONFLICT(name) DO UPDATE SET payload=EXCLUDED.payload", (KEY, Jsonb(config)))
    return config
