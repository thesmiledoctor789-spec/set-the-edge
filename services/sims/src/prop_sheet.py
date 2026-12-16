"""Prop sheet graphic for one game: Passing, Rushing and Receiving, top plays by edge each.

The model side is the game's saved sim; odds are the best current price across
books for that side. Separate from the kit. Marking the kit posted saves the
sheet's plays for its recap (src/prop_sheet_recap.py); until then the last sheet
drawn before kickoff is kept instead. TD markets are on the
TD card (src/td_card.py) and are left off here.
"""
import base64
import json
import logging
from pathlib import Path
import tempfile

import numpy as np

from src import game_theme, simlab_store as store
from src.td_card import FRESH, ROOT, book_label, stamp

SECTIONS = (("passing", "Passing", ("passing_yards", "passing_attempts", "completions", "passing_tds",
                                     "interceptions", "pass_rush_yards")),
            ("rushing", "Rushing", ("rushing_yards", "rushing_attempts", "rush_rec_yards")),
            ("receiving", "Receiving", ("receiving_yards", "receptions")))
LOG = logging.getLogger(__name__)
STATS = {stat for _, _, stats in SECTIONS for stat in stats}
YARDAGE, VOLUME, SCORING = ("passing_yards", "pass_rush_yards"), ("passing_attempts", "completions"), ("passing_tds", "interceptions")


def median(distribution):
    values, counts = np.asarray(distribution["values"], float), np.asarray(distribution["counts"], float)
    order = np.argsort(values)
    return float(values[order][np.searchsorted(np.cumsum(counts[order]), counts.sum() / 2)])


def usable(quote):
    """A two-sided quote with a line and real American prices; one bad row must not sink the sheet."""
    from src.simlab_leans import implied, number
    try:
        implied(quote.get("over_price")), implied(quote.get("under_price"))
    except (TypeError, ValueError):
        return False
    return number(quote.get("line")) is not None and quote.get("book") is not None


def sections(game, result, quotes, *, per_section=5):
    """Top rows by edge (model chance minus the no-vig market chance) for each group.

    Each line is taken at the side and book where the model's edge is largest, and a
    player's overlapping lines are cut to one (see independent). A row that would carry the "check he is playing" warning is treated as a model
    error and left off, and so is a pick whose model median sits on the other side of its line;
    the next plays fill the five.
    """
    from src.official_props import suspect
    from src.props_report import rank
    snaps = {str(p.get("player_id")): float(p["projected_snap_share"]) for p in result.get("players", [])
             if p.get("projected_snap_share") is not None}
    quotes = [q for q in quotes if q.get("stat") in STATS and q.get("timestamp") and usable(q)]
    newest = max((stamp(q["timestamp"]) for q in quotes), default=None)
    distributions = (result.get("lean_distributions") or {}).get("players", {})
    best = {}
    for row in rank(game, result, quotes, include_subthreshold=True):
        if row["stat"] not in STATS or newest - stamp(row["timestamp"]) > FRESH:
            continue
        key = (str(row["player_id"]), row["stat"])
        edge = float(row["probability_edge"])
        if edge <= 0 or suspect(row, snaps) or (key in best and best[key]["edge"] >= edge):
            continue
        projection = median(distributions[key[0]][row["stat"]])
        # The Model column must agree with the pick: an Under with the median above the
        # line (U 0.5 rec, model 1.0, an edge on price alone) reads as a mistake, so it is left off.
        if (projection > float(row["line"])) if row["side"] == "under" else (projection < float(row["line"])):
            continue
        best[key] = dict(player_id=key[0], player_name=row["player_name"], team=row["team"], stat=row["stat"], side=row["side"],
                         line=float(row["line"]), price=float(row["price"]), book=book_label(row.get("book")),
                         model=float(row["probability"]), edge=edge,
                         projection=projection)
    output = []
    for name, title, stats in SECTIONS:
        rows = sorted(independent(name, {k: r for k, r in best.items() if r["stat"] in stats}),
                      key=lambda r: (-r["edge"], r["player_name"], r["stat"]))
        output.append(dict(key=name, title=title, rows=rows[:per_section]))
    return output, newest


def independent(section, rows):
    """Drop a player's overlapping lines so no table stacks the same outcome twice.

    Passing: per quarterback, at most three lines: one yardage (passing or pass+rush),
    one volume (attempts or completions) and one of passing TDs or interceptions.
    Rushing and Receiving: one line per player. The line kept is
    always the one with the biggest edge.
    """
    players = {}
    for (player, _), row in rows.items():
        players.setdefault(player, []).append(row)
    top = lambda options: max(options, key=lambda r: r["edge"], default=None)
    kept = []
    for lines in players.values():
        if section != "passing":
            kept.append(top(lines))
            continue
        among = lambda stats: [r for r in lines if r["stat"] in stats]
        kept += [top(among(YARDAGE)), top(among(VOLUME)), top(among(SCORING))]
    return [row for row in kept if row]


def current(game_id):
    """The plays that would go on the sheet right now: (game, parts, newest quote time, simulations)."""
    from src.simlab_leans import prop_quotes
    with store.connect() as conn:
        public = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s "
                              "ORDER BY id DESC LIMIT 1", (game_id,)).fetchone()
        saved = conn.execute("SELECT results FROM ledger_simulations WHERE game_id=%s", (game_id,)).fetchone()
    if not public or not saved or not saved["results"]:
        raise ValueError("This game has no published sim yet, so there is no prop sheet to draw.")
    result = saved["results"]
    game = {k: public["payload"].get(k) for k in ("game_id", "season", "week", "home_team", "away_team", "kickoff")}
    parts, newest = sections(game, result, prop_quotes(game_id))
    return game, parts, newest, (result.get("summary") or {}).get("draws") or 10000


def payload(game_id):
    game, parts, newest, simulations = current(game_id)
    if not any(part["rows"] for part in parts):
        raise ValueError("No prop plays to draw: either no player prop odds are saved for this game yet (pull props with "
                         "Re-run now), or no line has an edge at the current prices.")
    try:
        # Kept for the recap until the kit is marked posted; the posted copy is never replaced by a later download.
        from src.prop_sheet_recap import keep
        keep(game, parts, newest, simulations)
    except Exception:
        LOG.exception("Prop sheet drawn but not kept for its recap")
    logos = {f.stem: "data:image/png;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/logos").glob("*.png") if f.stem in (game["home_team"], game["away_team"])}
    marks = list((ROOT / "artifacts/sunday-ledger-public/public").glob("set-the-edge-icon.svg"))
    fonts = {f.stem: "data:font/woff2;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/fonts").glob("*.woff2")}
    return dict(game=store.safe_json(game), sections=[p for p in parts if p["rows"]],
                simulations=simulations,
                odds_at=newest.isoformat() if newest else None, logos=logos, fonts=fonts,
                theme=game_theme.theme(game.get("kickoff")),
                mark="data:image/svg+xml;base64," + base64.b64encode(marks[0].read_bytes()).decode() if marks else None)


def render(game_id, destination):
    """Write <destination>/<AWAY>_<HOME>_prop_sheet.png and return its path."""
    from src.render_process import run
    data = payload(game_id)
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    source = destination / "prop_sheet.json"
    source.write_text(json.dumps(data))
    out = destination / f"{data['game']['away_team']}_{data['game']['home_team']}_prop_sheet.png"
    try:
        run(["node", str(ROOT / "scripts/render-prop-sheet.mjs"), str(source), str(out)], cwd=ROOT, timeout=120)
    finally:
        source.unlink(missing_ok=True)
    if not out.is_file() or out.stat().st_size < 1000:
        raise ValueError("The prop sheet renderer produced no image.")
    return out


def png(game_id):
    with tempfile.TemporaryDirectory(prefix="ledger-prop-sheet-") as folder:
        file = render(game_id, folder)
        return file.name, file.read_bytes()
