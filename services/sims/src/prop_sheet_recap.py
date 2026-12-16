"""Results version of a game's prop sheet: the same plays, each with what the player did.

The plays are saved when the kit is marked posted (Mark posted on the game page):
whatever the prop sheet would show at that moment goes to ledger_settings
(`prop-sheet:<game_id>`) and is locked, and the recap grades exactly those lines.
Until a kit is marked posted, the last prop sheet drawn before kickoff is kept in
the same place. A game with neither is only ever rebuilt from a price pull the
admin names; the recap never picks a pull by itself.

Grading is the Record's own (props_report.settle): a play wins or loses against its
line at its listed price, 1u each; a player with no stat line once his team's
official stats are in is no action.
"""
import base64
import json
import logging
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from psycopg.types.json import Jsonb

from src import game_theme, simlab_store as store
from src.td_card import ROOT, stamp

LOG = logging.getLogger(__name__)
NAME = "prop-sheet:"
PULL_GAP = timedelta(minutes=10)   # quotes saved closer together than this are one pull
LOCKED = " WHERE coalesce(ledger_settings.payload->>'posted','false') <> 'true'"
FIELDS = ("player_id", "player_name", "team", "stat", "side", "line", "price", "book", "model", "edge", "projection")


def aware(value):
    if not value:
        return None
    try:
        at = stamp(value)
    except ValueError:
        return None
    return at if at.tzinfo else at.replace(tzinfo=timezone.utc)


def keep(game, parts, newest, simulations, *, posted=False, now=None, conn=None):
    """Save the sheet's plays for the recap. Before kickoff only.

    posted=True is the copy saved when the kit is marked posted: it replaces anything
    kept and is never replaced by a sheet drawn later (only by marking posted again).
    """
    kickoff, now = aware(game.get("kickoff")), now or datetime.now(timezone.utc)
    if kickoff is None or now >= kickoff or not any(part["rows"] for part in parts):
        return None
    sheet = store.safe_json(dict(
        game_id=game["game_id"], posted=bool(posted), saved_at=now.isoformat(), odds_at=newest.isoformat() if newest else None,
        simulations=simulations,
        sections=[dict(key=p["key"], title=p["title"], rows=[{k: r.get(k) for k in FIELDS} for r in p["rows"]])
                  for p in parts if p["rows"]]))
    if conn is None:
        with store.connect() as connection:
            return keep(game, parts, newest, simulations, posted=posted, now=now, conn=connection)
    conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s) "
                 "ON CONFLICT(name) DO UPDATE SET payload=excluded.payload" + ("" if posted else LOCKED),
                 (NAME + game["game_id"], Jsonb(sheet)))
    return sheet


def freeze(game_id):
    """Mark posted: save the plays the prop sheet would show right now. None after kickoff or with no plays."""
    from src.prop_sheet import current
    game, parts, newest, simulations = current(game_id)
    return keep(game, parts, newest, simulations, posted=True)


def pulls(quotes, kickoff):
    """When prop prices were pulled before kickoff, newest first (the time of each pull's last quote)."""
    times = sorted({aware(q.get("timestamp")) for q in quotes if q.get("timestamp")} - {None})
    times = [t for t in times if kickoff is None or t < kickoff]
    out = []
    for at in times:
        if out and at - out[-1] <= PULL_GAP:
            out[-1] = at
        else:
            out.append(at)
    return out[::-1]


def rebuilt(game, result, quotes, as_of):
    """The sheet as it would have been drawn at a pull: prices saved up to then, never after kickoff."""
    from src.prop_sheet import sections
    kickoff = aware(game.get("kickoff"))
    times = pulls(quotes, kickoff)
    if not times:
        raise ValueError("No player prop prices were saved for this game before kickoff, so there is no sheet to recap.")
    if not aware(as_of):
        raise ValueError("No prop sheet lines were saved for this game. Open the game and choose which odds pull "
                         "the posted sheet used (the Odds time in its footer).")
    cutoff = min((t for t in times if t >= aware(as_of) - timedelta(seconds=59)), default=times[0])
    parts, newest = sections(game, result, [q for q in quotes if q.get("timestamp") and aware(q["timestamp"]) <= cutoff])
    return dict(game_id=game["game_id"], saved_at=None, odds_at=newest.isoformat() if newest else None,
                simulations=(result.get("summary") or {}).get("draws") or 10000,
                sections=[dict(key=p["key"], title=p["title"], rows=p["rows"]) for p in parts if p["rows"]])


def graded(sheet, finals, game):
    """The sheet's tables with final, result and units on every row, and the record of each."""
    from src.props_report import settle
    tables = []
    for part in sheet["sections"]:
        rows = []
        for row, done in zip(part["rows"], settle([dict(r, line=float(r["line"])) for r in part["rows"]], finals, game)):
            actual = (finals.get(str(row["player_id"])) or {}).get(row["stat"])
            rows.append(dict(row, actual=None if actual is None else float(actual),
                             result=done["result"], units=done["units"]))
        tables.append(dict(key=part["key"], title=part["title"], rows=rows, record=record(rows)))
    return tables


def record(rows):
    wins, losses, pushes = (sum(r["result"] == x for r in rows) for x in ("W", "L", "P"))
    return dict(wins=wins, losses=losses, pushes=pushes, pending=sum(not r["result"] for r in rows),
                void=sum(r["result"] == "V" for r in rows), units=round(sum(r["units"] or 0 for r in rows), 2),
                text=f"{wins}-{losses}" + (f"-{pushes}" if pushes else ""))


def _load(game_id):
    with store.connect() as conn:
        public = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s "
                              "ORDER BY id DESC LIMIT 1", (game_id,)).fetchone()
        kept = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s", (NAME + game_id,)).fetchone()
    if not public:
        raise ValueError("This game has no published sim, so there is no prop sheet to recap.")
    game = {k: public["payload"].get(k) for k in ("game_id", "season", "week", "home_team", "away_team", "kickoff")}
    status = public["payload"].get("status") or {}
    final = status.get("state") == "Final"
    game.update(home_score=status.get("home_score") if final else None,
                away_score=status.get("away_score") if final else None)
    return game, (kept["payload"] if kept else None)


def _finals(game):
    with store.connect() as conn:
        return {r["player_id"]: r["payload"] for r in conn.execute(
            "SELECT player_id,payload FROM ledger_prop_finals WHERE season=%s AND week=%s",
            (int(game["season"]), int(game["week"])))}


def status(game_id):
    """What the admin needs to offer the recap: is the game final, was a sheet kept, which pulls exist."""
    from src.simlab_leans import prop_quotes
    game, kept = _load(game_id)
    times = [] if kept else pulls(prop_quotes(game_id), aware(game.get("kickoff")))
    return dict(game_id=game_id, final=game["home_score"] is not None,
                kept=bool(kept), posted=bool((kept or {}).get("posted")), saved_at=(kept or {}).get("saved_at"), odds_at=(kept or {}).get("odds_at"),
                pulls=[t.isoformat() for t in times])


def payload(game_id, as_of=None):
    from src.props_report import played_teams
    game, sheet = _load(game_id)
    if game["home_score"] is None:
        raise ValueError("This game is not final yet. The recap is drawn once the final score is in.")
    if sheet is None:
        from src.simlab_leans import prop_quotes
        with store.connect() as conn:
            saved = conn.execute("SELECT results FROM ledger_simulations WHERE game_id=%s", (game_id,)).fetchone()
        if not saved or not saved["results"]:
            raise ValueError("This game has no saved sim, so its prop sheet cannot be rebuilt.")
        sheet = rebuilt(game, saved["results"], prop_quotes(game_id), as_of)
    rows = [r for part in sheet["sections"] for r in part["rows"]]
    if not rows:
        raise ValueError("The prop sheet for this game had no plays, so there is nothing to recap.")
    finals = _finals(game)
    missing = [r for r in rows if str(r["player_id"]) not in finals and r["team"] not in played_teams(finals)]
    if missing:
        # Official stats post hours later; ESPN's box score is up minutes after the game.
        try:
            from src import espn_stats
            espn_stats.ingest(int(game["season"]), [dict(game_id=game_id, week=int(game["week"]), player_id=str(r["player_id"]),
                                                         player_name=r["player_name"], team=r["team"]) for r in rows])
            finals = _finals(game)
        except Exception as exc:
            LOG.warning("ESPN box score unavailable for the prop sheet recap: %s", exc)
    tables = graded(sheet, finals, game)
    total = record([r for t in tables for r in t["rows"]])
    if not total["wins"] + total["losses"] + total["pushes"] + total["void"]:
        raise ValueError("Player stats for this game are not in yet. Try again in a few minutes.")
    teams = (game["home_team"], game["away_team"])
    logos = {f.stem: "data:image/png;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/logos").glob("*.png") if f.stem in teams}
    marks = list((ROOT / "artifacts/sunday-ledger-public/public").glob("set-the-edge-icon.svg"))
    fonts = {f.stem: "data:font/woff2;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/fonts").glob("*.woff2")}
    return dict(game=store.safe_json(game), sections=tables, record=total, odds_at=sheet.get("odds_at"),
                simulations=sheet.get("simulations") or 10000, kept=bool(sheet.get("saved_at")),
                logos=logos, fonts=fonts, theme=game_theme.theme(game.get("kickoff")),
                mark="data:image/svg+xml;base64," + base64.b64encode(marks[0].read_bytes()).decode() if marks else None)


def png(game_id, as_of=None):
    from src.render_process import run
    data = payload(game_id, as_of)
    with tempfile.TemporaryDirectory(prefix="ledger-prop-recap-") as folder:
        source, out = Path(folder) / "data.json", Path(folder) / "recap.png"
        source.write_text(json.dumps(data))
        run(["node", str(ROOT / "scripts/render-prop-sheet.mjs"), str(source), str(out), "recap"], cwd=ROOT, timeout=120)
        if not out.is_file() or out.stat().st_size < 1000:
            raise ValueError("The prop sheet recap renderer produced no image.")
        return f"{data['game']['away_team']}_{data['game']['home_team']}_prop_sheet_recap.png", out.read_bytes()
