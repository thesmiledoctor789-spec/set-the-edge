"""Fast box scores from ESPN, so props and TD plays grade minutes after a game ends.

nflverse stays the official source and always overwrites these rows when it
posts a few hours later. ESPN rows only fill the gap in between, and they are
deliberately cautious:
  - only games ESPN marks completed are read;
  - a player is matched by ESPN id, else by name on the same team;
  - "did not play" voids are never decided here. A player missing from the
    ESPN box score just stays pending until nflverse confirms.
"""
import logging
import re
import pandas as pd
from psycopg.types.json import Jsonb
from src import simlab_store as store

LOG = logging.getLogger(__name__)
API = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/"
TEAMS = {"WSH": "WAS", "LAR": "LA", "JAC": "JAX", "OAK": "LV", "SD": "LAC", "STL": "LA"}
ZERO = dict(passing_yards=0, rushing_yards=0, receiving_yards=0, receptions=0, passing_attempts=0,
            completions=0, interceptions=0, passing_tds=0, rushing_attempts=0, touchdowns=0)
COLUMNS = {
    "passing": {"passingYards": "passing_yards", "passingTouchdowns": "passing_tds", "interceptions": "interceptions"},
    "rushing": {"rushingAttempts": "rushing_attempts", "rushingYards": "rushing_yards"},
    "receiving": {"receptions": "receptions", "receivingYards": "receiving_yards"},
}


def team(code):
    code = str(code or "").upper()
    return TEAMS.get(code, code)


def name_key(name):
    text = re.sub(r"[^a-z ]", "", str(name or "").lower().replace("-", " "))
    return " ".join(w for w in text.split() if w not in ("jr", "sr", "ii", "iii", "iv", "v"))


def _number(text):
    try:
        return float(str(text).replace(",", ""))
    except (TypeError, ValueError):
        return None


def _get(path, params):
    import requests
    response = requests.get(API + path, params=params, timeout=20, headers={"User-Agent": "Mozilla/5.0"})
    response.raise_for_status()
    return response.json()


def completed_events(scoreboard):
    """{(away, home): event id} for games ESPN marks completed."""
    out = {}
    for event in scoreboard.get("events") or []:
        game = (event.get("competitions") or [{}])[0]
        if not ((game.get("status") or event.get("status") or {}).get("type") or {}).get("completed"):
            continue
        sides = {c.get("homeAway"): team((c.get("team") or {}).get("abbreviation")) for c in game.get("competitors") or []}
        if sides.get("home") and sides.get("away"):
            out[(sides["away"], sides["home"])] = str(event.get("id"))
    return out


def box_score(summary):
    """[{espn_id, name, team, stats...}] for everyone listed in the box score."""
    people = {}
    for side in (summary.get("boxscore") or {}).get("players") or []:
        club = team((side.get("team") or {}).get("abbreviation"))
        for group in side.get("statistics") or []:
            keys = group.get("keys") or []
            wanted = COLUMNS.get(group.get("name"), {})
            for entry in group.get("athletes") or []:
                athlete = entry.get("athlete") or {}
                if not athlete.get("id"):
                    continue
                person = people.setdefault(str(athlete["id"]), dict(
                    ZERO, espn_id=str(athlete["id"]), name=athlete.get("displayName"), team=club))
                values = dict(zip(keys, entry.get("stats") or []))
                for key, column in wanted.items():
                    value = _number(values.get(key))
                    if value is not None:
                        person[column] = value
                if group.get("name") != "passing":
                    # Touchdowns he scored himself (run, catch, return, defence); thrown ones are not his.
                    person["touchdowns"] += sum(_number(v) or 0 for k, v in values.items() if str(k).endswith("Touchdowns"))
                if group.get("name") == "passing" and "/" in str(values.get("completions/passingAttempts", "")):
                    done, tried = str(values["completions/passingAttempts"]).split("/")[:2]
                    if _number(done) is not None and _number(tried) is not None:
                        person["completions"], person["passing_attempts"] = _number(done), _number(tried)
    # The scoring summary names the scorer first ("Name 3 Yd Run (kick)"). It catches the rare
    # touchdown the stat tables miss, such as an offensive player falling on a fumble in the end zone.
    scored = {}
    for play in summary.get("scoringPlays") or []:
        kind = play.get("type") or {}
        if "touchdown" not in str(kind.get("text", "")).lower() and kind.get("abbreviation") != "TD":
            continue
        text = str(play.get("text") or "")
        for person in people.values():
            if person["name"] and text.startswith(str(person["name"]) + " "):
                scored[person["espn_id"]] = scored.get(person["espn_id"], 0) + 1
    for person in people.values():
        person["touchdowns"] = max(person["touchdowns"], scored.get(person["espn_id"], 0))
        person["rush_rec_yards"] = person["rushing_yards"] + person["receiving_yards"]
        person["pass_rush_yards"] = person["passing_yards"] + person["rushing_yards"]
    return list(people.values())


def roster_ids(season):
    try:
        from src.data_loader import cache_path
        roster = pd.read_parquet(cache_path("rosters", int(season)), columns=["gsis_id", "espn_id", "full_name", "team"])
    except Exception:
        return {}, {}
    roster = roster.dropna(subset=["gsis_id"])
    by_id = {str(r.espn_id).split(".")[0]: str(r.gsis_id) for r in roster.dropna(subset=["espn_id"]).itertuples()}
    by_name = {(name_key(r.full_name), team(r.team)): str(r.gsis_id) for r in roster.itertuples()}
    return by_id, by_name


def ingest(season, wanted):
    """wanted: [{game_id, week, player_id, player_name, team}] for unsettled props.

    Saves ESPN stat lines for every matched player in those games; returns a count.
    """
    by_id, by_name = roster_ids(season)
    for prop in wanted:  # the prop itself is the surest name-to-id link
        by_name[(name_key(prop.get("player_name")), team(prop.get("team")))] = str(prop["player_id"])
    saved = 0
    for week in sorted({int(p["week"]) for p in wanted}):
        events = completed_events(_get("scoreboard", dict(seasontype=2, week=week, dates=int(season))))
        for game_id in sorted({p["game_id"] for p in wanted if int(p["week"]) == week}):
            parts = str(game_id).split("_")
            event = events.get((team(parts[-2]), team(parts[-1]))) if len(parts) >= 4 else None
            if not event:
                continue
            rows = box_score(_get("summary", dict(event=event)))
            with store.connect() as conn:
                for person in rows:
                    player = by_id.get(person["espn_id"]) or by_name.get((name_key(person["name"]), person["team"]))
                    if not player:
                        continue
                    payload = {k: v for k, v in person.items() if k not in ("espn_id", "name", "team")}
                    # No team on purpose: only nflverse rows may trigger a did-not-play void.
                    payload.update(team=None, source="espn")
                    saved += conn.execute(
                        "INSERT INTO ledger_prop_finals(season,week,player_id,payload) VALUES(%s,%s,%s,%s) "
                        "ON CONFLICT(season,week,player_id) DO UPDATE SET payload=EXCLUDED.payload,refreshed_at=now() "
                        "WHERE ledger_prop_finals.payload->>'source'='espn'",
                        (int(season), week, player, Jsonb(payload))).rowcount
    return saved
