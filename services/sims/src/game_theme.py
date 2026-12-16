"""Which special look a game's graphics get, decided from its kickoff alone.

Thanksgiving Eve, Thanksgiving Day and Black Friday are the Wednesday, Thursday
and Friday around the fourth Thursday of November. Thursday, Sunday and Monday
night games get their own primetime look. Every other game returns None and
draws exactly as before. Nothing is stored: the look is worked out each time a
graphic is drawn, so it cannot carry over to another game or week.

The looks themselves (colours, wording, art) live in assets/themes.
"""
import base64
import json
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
THEMES = ROOT / "assets/themes"
ET = ZoneInfo("America/New_York")
NIGHT = 19  # 7 PM Eastern: night kickoffs are 8:15-8:20, late-afternoon ones 4:25


def thanksgiving(year):
    first = date(year, 11, 1)
    return first + timedelta(days=(3 - first.weekday()) % 7 + 21)


def eastern(kickoff):
    if isinstance(kickoff, str):
        try:
            kickoff = datetime.fromisoformat(kickoff.strip().replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(kickoff, datetime):
        return None
    return (kickoff if kickoff.tzinfo else kickoff.replace(tzinfo=timezone.utc)).astimezone(ET)


def key(kickoff):
    """Theme name for a kickoff time, or None for an ordinary game."""
    local = eastern(kickoff)
    if local is None:
        return None
    holiday = thanksgiving(local.year)
    days = (local.date() - holiday).days
    if days in (-1, 0, 1):
        return ("thanksgiving_eve", "thanksgiving", "black_friday")[days + 1]
    if local.hour >= NIGHT:
        return {3: "tnf", 6: "snf", 0: "mnf"}.get(local.weekday())
    return None


@lru_cache(maxsize=1)
def _definitions():
    return json.loads((THEMES / "themes.json").read_text())


def _image(name, palette):
    text = (THEMES / name).read_text()
    for token, field in (("__ACCENT__", "accent"), ("__INK__", "ink"), ("__PAPER__", "paper"),
                         ("__STEEL__", "steel"), ("__DARK__", "dark")):
        text = text.replace(token, palette[field])
    return "data:image/svg+xml;base64," + base64.b64encode(text.encode()).decode()


@lru_cache(maxsize=16)
def _built(name):
    theme = dict(_definitions()[name], key=name)
    art = theme.pop("art")
    theme["art"] = {slot: [_image(f, theme["palette"]) for f in files] if isinstance(files, list)
                    else _image(files, theme["palette"]) for slot, files in art.items()}
    return theme


def theme(kickoff):
    """Everything a template needs to draw the look (inline art included), or None."""
    name = key(kickoff)
    return json.loads(json.dumps(_built(name))) if name else None


def for_video(game_id):
    """The replay video's share of a game's look (colours, label, one piece of art), or None.

    The kickoff is the one on the game's public page, so a flexed game follows its real slot.
    """
    from src import simlab_store as store
    with store.connect() as conn:
        row = conn.execute("SELECT payload->>'kickoff' AS kickoff FROM ledger_public_versions WHERE game_id=%s "
                           "ORDER BY id DESC LIMIT 1", (game_id,)).fetchone()
    look = theme(row["kickoff"]) if row else None
    if not look:
        return None
    return dict(key=look["key"], label=look["label"], tagline=look.get("tagline"), midfield=bool(look.get("midfield")),
                video=look["video"], art=dict(hero=look["art"]["hero"]))
