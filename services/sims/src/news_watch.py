"""Automatic injury and status news: who is out, who is cleared, re-sim on its own.

Source: ESPN's league injury feed, one request for every team. It carries each
listed player's current status (Out, Doubtful, Questionable, Injured Reserve,
Active) and moves within minutes of a team ruling a player out or clearing him,
game-day inactives included. It is free and needs no key.

What the watch does with it, for every game of the loaded week that has not
reached its news cutoff:

  - a player ESPN has Out / Doubtful / on a reserve list, whom the model still
    has playing, is saved as an automatic "out";
  - a player ESPN has Active, whom the model has out on the weekly injury
    report, is saved as an automatic "in";
  - an automatic row is removed again when ESPN no longer says it.

Those rows are ordinary player overrides marked source="espn", so the sim reads
them exactly as it reads an edit made in the admin. A row saved by hand is the
owner's decision and is never changed here. When a change involves a player who
matters (a skill player with a real role, or any starter), the game is re-simmed
and republished at once, through the same News re-sim the admin button starts.

Weather is not handled here: `publication_schedule.schedule_news` compares each
game's forecast with its last sim every five minutes and re-sims on a change.

A starting quarterback ruled out is reported, not acted on: choosing the
replacement stays with the owner (Edit inputs), as it does after a trade.
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from datetime import datetime, timedelta, timezone

from psycopg.types.json import Jsonb

from src import config
from src.player_usage import name_key

LOG = logging.getLogger(__name__)
URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries"
SOURCE = "espn"
STATUS_KEY = "news-watch:status"
SKILL = ("QB", "RB", "WR", "TE")
# How much of his team's snaps a player is expected to take before a status change re-sims the game.
SKILL_SHARE, STARTER_SHARE = .10, .40
# A response this small is a partial or broken one; nothing is concluded from it.
MIN_TEAMS, MIN_PLAYERS = 24, 120
MAX_EVENTS = 300
_last_run = [None, None]   # monotonic time of the last check, and the wait it chose


def status_of(item):
    """ESPN's wording for one listed player as out / in / unsure (None: no use to the model)."""
    kind = str((item.get("type") or {}).get("name") or "").upper()
    text = str(item.get("status") or "").strip().lower()
    fantasy = str(((item.get("details") or {}).get("fantasyStatus") or {}).get("abbreviation") or "").upper()
    if "ACTIVE" in kind or text == "active":
        return "in"
    if any(word in kind for word in ("_OUT", "DOUBTFUL", "RESERVE", "SUSPEN", "_IR")) or \
            text in ("out", "doubtful", "injured reserve", "suspension", "suspended") or \
            text.startswith(("injured reserve", "reserve", "physically unable", "non-football")):
        return "out"
    if "QUESTIONABLE" in kind or "DAY_TO_DAY" in kind or text in ("questionable", "day-to-day"):
        return "unsure"
    if fantasy in ("OUT", "IR", "D", "SUSP"):
        return "out"
    return None


def parse(data):
    """[{team, player_name, name_key, position, status, espn_status, note, reported_at}] for every listed player."""
    rows = []
    for club in data.get("injuries") or []:
        for item in club.get("injuries") or []:
            athlete = item.get("athlete") or {}
            code = str((athlete.get("team") or {}).get("abbreviation") or "").upper()
            team = config.TEAM_ALIASES.get(code, code)
            name = athlete.get("displayName") or " ".join(
                str(athlete.get(k) or "") for k in ("firstName", "lastName")).strip()
            status = status_of(item)
            if team not in config.TEAMS or not name or status is None:
                continue
            rows.append(dict(team=team, player_name=str(name), name_key=name_key(name),
                             position=str((athlete.get("position") or {}).get("abbreviation") or ""),
                             status=status, espn_status=str(item.get("status") or ""),
                             note=str(item.get("shortComment") or "")[:280],
                             reported_at=str(item.get("date") or "")))
    return rows


def complete(data, rows):
    """A full league response. A short one must never read as 'everyone else is healthy'."""
    return len(data.get("injuries") or []) >= MIN_TEAMS and len(rows) >= MIN_PLAYERS


def fetch():
    import requests
    response = requests.get(URL, timeout=25, headers={"User-Agent": "Mozilla/5.0"})
    response.raise_for_status()
    return response.json()


def matters(player):
    """A status change for this player is worth a re-sim of his game."""
    share = float(player.get("expected_snap_share") or 0)
    unit = str(player.get("unit") or player.get("position") or "")
    return share >= (SKILL_SHARE if unit in SKILL or player.get("position") in SKILL else STARTER_SHARE)


def decide(roster, listed, saved, starters=()):
    """The override changes one team needs. Pure: no database, no network.

    roster:   the model's own view with no overrides applied, one dict per player
              (player_name, position, unit, expected_snap_share, is_out,
              injury_status, status).
    listed:   parse() rows for this team.
    saved:    this team's saved player-override payloads.
    starters: name keys of the quarterbacks the next sim starts.

    Returns (changes, alerts). A change is dict(action="save"|"delete", row=...,
    player=..., status=..., was=..., material=bool, text=...).
    """
    by_key = {}
    for person in roster:
        by_key.setdefault(name_key(person["player_name"]), []).append(person)
    espn = {}
    for row in listed:
        espn.setdefault(row["name_key"], row)
    rows = {name_key(r.get("player_name", "")): r for r in saved}
    changes, alerts = [], []
    for key in sorted(set(espn) | {k for k, r in rows.items() if r.get("source") == SOURCE}):
        people = by_key.get(key, [])
        row, news = rows.get(key), espn.get(key)
        if row is not None and row.get("source") != SOURCE:
            continue                      # saved by hand: the owner's call stands
        if len(people) != 1:
            if row is not None:           # no longer one clear player on this roster
                changes.append(dict(action="delete", row=row, player=row["player_name"], status=None,
                                    was=row["status"], material=False,
                                    text=f"{row['player_name']}: automatic status cleared (no longer on the roster)"))
            continue
        person = people[0]
        base_out = bool(person.get("is_out"))
        # A reserve-list player stays out whatever a status line says; only the weekly report can be overruled.
        reserve = str(person.get("status") or "").upper() in ("IR", "RES")
        state = news["status"] if news else None
        current = row["status"] if row else None
        if state == "out" and not base_out:
            wanted = "out"
        elif state == "in" and base_out and not reserve:
            wanted = "in"
        elif state != "out" and current == "in" and base_out and not reserve:
            wanted = "in"                 # cleared earlier and nothing newer says otherwise
        else:
            wanted = None
        if wanted == current:
            continue
        name = person["player_name"]
        if wanted == "out" and key in starters:
            alerts.append(dict(team=person.get("team"), player=name, kind="qb",
                               text=f"{name} is listed {news['espn_status'] or 'out'}. Pick the starting quarterback "
                                    "in Edit inputs; the game was not re-simmed for this."))
            continue
        material = matters(person)
        if wanted is None:
            playing = not base_out
            changes.append(dict(action="delete", row=row, player=name, status=None, was=current, material=material,
                                text=f"{name}: no longer listed {'out' if current == 'out' else 'active'}; "
                                     f"back to the injury report ({'playing' if playing else 'out'})"))
            continue
        note = (news or {}).get("note", "")
        changes.append(dict(
            action="save", player=name, status=wanted, was=current, material=material,
            row=dict(team=person.get("team"), player_name=name, status=wanted, tier="", share_multiplier=1,
                     source=SOURCE, espn_status=(news or {}).get("espn_status", ""), note=note),
            text=f"{name} ({person.get('position') or person.get('unit') or ''}): "
                 f"{'ruled out' if wanted == 'out' else 'cleared to play'}"
                 f"{' · ' + news['espn_status'] if news and news.get('espn_status') else ''}"))
    return changes, alerts


def interval(bundle, now):
    """Minutes until the next check: every 5 on a game day, slower when nothing is close."""
    from src.prediction_log import kickoff_time
    ahead = [ko for ko in (kickoff_time(g) for g in bundle["fixtures"].itertuples()) if ko is not None and ko > now]
    if not ahead:
        return 60
    hours = (min(ahead) - now).total_seconds() / 3600
    return 5 if hours <= 8 else 15 if hours <= 48 else 60


def _saved(conn, season, week, team):
    return [r["payload"] for r in conn.execute(
        "SELECT payload FROM ledger_overrides WHERE kind='player' AND season=%s AND week=%s AND team=%s",
        (season, week, team)).fetchall()]


def check(bundle, data, now=None):
    """Apply one ESPN response. Returns a summary; raises nothing a caller must handle specially."""
    from src import simlab, simlab_store as db, workflow_store as queue
    from src.prediction_log import kickoff_time
    from src.publication_policy import news_cutoff_at
    from src.workflow_settings import load as settings
    now = now or datetime.now(timezone.utc)
    cfg = settings()
    rows = parse(data)
    if not complete(data, rows):
        raise ValueError(f"ESPN's injury list looks incomplete ({len(data.get('injuries') or [])} teams, "
                         f"{len(rows)} players); nothing was changed")
    by_team = {}
    for row in rows:
        by_team.setdefault(row["team"], []).append(row)
    season, week = int(bundle["season"]), int(bundle["week"])
    layer = bundle["effects"].layer
    events, resims = [], []
    # A quarterback warning is raised once, not on every check.
    warned = {(e.get("game_id"), e.get("player")) for e in view(season, week, limit=MAX_EVENTS)["events"] if e.get("alert")}
    for game in bundle["fixtures"].itertuples():
        ko = kickoff_time(game)
        if ko is None or now >= news_cutoff_at(ko, cfg):
            continue
        try:
            qbs = simlab.default_inputs(bundle, game.game_id, weather_snapshot={})["qbs"]
        except Exception:
            qbs = {}
        triggers = []
        for team in (game.away_team, game.home_team):
            roster = layer.snapshot(season, week, team, historical=False).assign(team=team).to_dict("records")
            with db.connect() as conn:
                changes, alerts = decide(roster, by_team.get(team, []), _saved(conn, season, week, team),
                                         starters={name_key(qbs.get(team, ""))} - {""})
                for change in changes:
                    row = {**change["row"], "season": season, "week": week}
                    if change["action"] == "save":
                        row.update(team=team, changed_at=now.isoformat())
                    db.save_override("player", row, delete=change["action"] == "delete", conn=conn)
            for change in changes:
                events.append(dict(at=now.isoformat(), game_id=game.game_id, team=team, player=change["player"],
                                   status=change["status"], was=change["was"], material=change["material"],
                                   text=change["text"]))
                if change["material"]:
                    triggers.append(change["text"])
            for alert in alerts:
                if (game.game_id, alert["player"]) in warned:
                    continue
                events.append(dict(at=now.isoformat(), game_id=game.game_id, team=team, player=alert["player"],
                                   status="needs_qb", was=None, material=True, text=alert["text"], alert=True))
        if not triggers:
            continue
        # Only a game that already has a sim is re-simmed; the first sim reads the new rows anyway.
        if not (queue.latest_official(game.game_id) or queue.latest_stage(game.game_id, "initial")):
            continue
        with db.connect() as conn:
            waiting = conn.execute(
                "SELECT 1 FROM ledger_workflow_jobs WHERE game_id=%s AND status='queued' "
                "AND kind IN ('initial','final','news')", (game.game_id,)).fetchone()
        if waiting:
            continue                      # a sim that has not started yet will read the new rows
        key = hashlib.sha256(json.dumps([triggers, now.isoformat()]).encode()).hexdigest()[:20]
        job = queue.enqueue("news", season, week, game.game_id, slot=f"news-watch:{game.game_id}:{key}",
                            payload=dict(confirmed=True, scheduled=True, source="news_watch", triggers=triggers))
        resims.append(dict(game_id=game.game_id, job_id=job, triggers=triggers))
    record(season, week, events)
    return dict(checked_at=now.isoformat(), listed=len(rows), changes=len([e for e in events if not e.get("alert")]),
                alerts=[e for e in events if e.get("alert")], resims=resims)


def record(season, week, events):
    """Keep the week's changes, newest first, for the admin."""
    if not events:
        return
    from src import simlab_store as db
    name = f"news-watch:events:{season}:{week}"
    with db.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s FOR UPDATE", (name,)).fetchone()
        kept = (list(reversed(events)) + list((row or {}).get("payload", {}).get("events", [])))[:MAX_EVENTS]
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) "
                     "DO UPDATE SET payload=EXCLUDED.payload", (name, Jsonb(dict(events=kept))))


def _status(**fields):
    from src import simlab_store as db
    with db.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (STATUS_KEY,)).fetchone()
        payload = {**((row or {}).get("payload") or {}), **fields}
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) ON CONFLICT(name) "
                     "DO UPDATE SET payload=EXCLUDED.payload", (STATUS_KEY, Jsonb(payload)))
    return payload


def run(bundle, *, force=False, now=None):
    """Called every 30 seconds by the worker; does the real check only when one is due."""
    from src.workflow_settings import load as settings
    now = now or datetime.now(timezone.utc)
    if not force:
        if not settings().get("news_watch", True):
            return None
        last, wait = _last_run
        if last is not None and time.monotonic() - last < wait * 60:
            return None
    wait = interval(bundle, now)
    _last_run[:] = [time.monotonic(), wait]
    upcoming = (now + timedelta(minutes=wait)).isoformat()
    try:
        result = check(bundle, fetch(), now)
    except Exception as exc:
        from src.workflow_worker import redact
        message = redact(str(exc)) or type(exc).__name__
        _status(checked_at=now.isoformat(), ok=False, error=message, next_at=upcoming, every_minutes=wait)
        LOG.warning("News watch: %s", message)
        return None
    _status(checked_at=now.isoformat(), ok=True, error=None, last_success_at=now.isoformat(), next_at=upcoming,
            every_minutes=wait, listed=result["listed"],
            **({"last_change_at": now.isoformat()} if result["changes"] or result["alerts"] else {}))
    return result


def view(season, week, *, limit=40):
    """What the admin shows: when it last looked, and this week's changes."""
    from src import simlab_store as db
    with db.connect() as conn:
        status = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (STATUS_KEY,)).fetchone()
        events = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                              (f"news-watch:events:{season}:{week}",)).fetchone()
    return dict(status=(status or {}).get("payload") or {},
                events=((events or {}).get("payload") or {}).get("events", [])[:limit])
