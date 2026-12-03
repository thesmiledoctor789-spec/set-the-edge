"""Explicit private saves, separate from picks, inputs, and publication tables."""
import math
from psycopg.types.json import Jsonb
from src import simlab_store as store


def validate(payload):
    clean=dict(payload)
    for field in ("bet_percent","money_percent"):
        value=clean.get(field)
        if value is not None and (not math.isfinite(float(value)) or not 0<=float(value)<=100):
            raise ValueError("Bet and money percentages must be between 0 and 100")
    if (clean.get("bet_percent") is not None or clean.get("money_percent") is not None) and not str(clean.get("source","")).strip():
        raise ValueError("Betting splits require a source name")
    if len(str(clean.get("news","")))>20000:raise ValueError("News notes exceed 20,000 characters")
    for prop in clean.get("props",[]):
        if prop["stat"] not in ("passing_yards","rushing_yards","receiving_yards","receptions"):
            raise ValueError("Unsupported prop stat")
        if not math.isfinite(float(prop["line"])) or float(prop["line"])<0:
            raise ValueError("Prop line must be finite and nonnegative")
        if not str(prop.get("source","")).strip():raise ValueError("Prop lines require a source")
    return store.safe_json(clean)


def load(game_id):
    with store.connect() as conn:
        row=conn.execute("SELECT payload FROM ledger_story_drafts WHERE game_id=%s",(game_id,)).fetchone()
    return row["payload"] if row else dict(news="",source="",bet_percent=None,money_percent=None,props=[],posts=[])


def save(game_id,payload):
    clean=validate(payload)
    with store.connect() as conn:
        conn.execute("INSERT INTO ledger_story_drafts(game_id,payload) VALUES(%s,%s) "
                     "ON CONFLICT(game_id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now()",
                     (game_id,Jsonb(clean)))
