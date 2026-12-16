"""TD scorer graphic for one game: Anytime and 2+ TDs, top five by edge each.

Model chances come from the game's saved sim; odds are the best current price
across books. Read-only, and separate from the kit.
"""
import base64
import json
from datetime import datetime, timedelta
from pathlib import Path
import tempfile

from src import game_theme, simlab_store as store

ROOT = Path(__file__).resolve().parents[1]
SECTIONS = (("anytime_td", "Anytime TD"), ("two_plus_td", "2+ TDs"))
BOOKS = {"draftkings": "DK", "fanduel": "FD", "betmgm": "MGM", "caesars": "CZR", "williamhill(us)": "CZR",
         "espnbet": "ESPN", "thescorebet": "SCORE", "fanatics": "FAN", "betrivers": "BR", "hardrockbet": "HR",
         "bovada": "BOV", "betonline.ag": "BOL", "betus": "BetUS", "mybookie.ag": "MYB", "lowvig.ag": "LV",
         "bet365": "365", "pointsbet(us)": "PB", "unibet": "UNI", "ballybet": "BALLY", "betparx": "PARX",
         "fliff": "FLIFF", "rebet": "REBET", "kalshi": "KALSHI"}
FRESH = timedelta(hours=3)  # a price older than this, against the newest pull, has likely been taken down


def implied(price):
    price = float(price)
    return 100/(price+100) if price > 0 else -price/(-price+100)


def book_label(book):
    key = "".join(str(book or "").lower().split())
    return BOOKS.get(key, str(book or "")[:6])


def stamp(value):
    return value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))


KALSHI_FEE = .07  # Kalshi's taker fee per contract: 0.07 x price x (1 - price), with the price in dollars


def cost(price, book):
    """What a $1 payout costs at this price: the implied chance, plus Kalshi's fee on a Kalshi price."""
    chance = implied(price)
    return chance + KALSHI_FEE*chance*(1-chance) if book_label(book) == "KALSHI" else chance


def priced(result, quotes, stats):
    """Every modelled player with a fresh price in these TD markets, at his cheapest book.

    Edge is the model chance minus the price's implied chance (vig left in, Kalshi's fee added).
    """
    model = {(str(r["player_id"]), r["category"]): r for r in
             (result.get("td_scorers") or {}).get("probabilities", [])}
    quotes = [q for q in quotes if q.get("stat") in stats and q.get("over_price") is not None
              and q.get("timestamp")]
    newest = max((stamp(q["timestamp"]) for q in quotes), default=None)
    latest = {}
    for q in sorted(quotes, key=lambda q: stamp(q["timestamp"])):
        latest[(str(q["player_id"]), q["stat"], q.get("book"))] = q
    best = {}
    for (pid, stat, _), q in latest.items():
        if newest - stamp(q["timestamp"]) > FRESH or (pid, stat) not in model:
            continue
        try:
            chance, quoted = cost(q["over_price"], q.get("book")), implied(q["over_price"])
        except (TypeError, ValueError, ZeroDivisionError):
            continue
        if (pid, stat) not in best or chance < best[(pid, stat)]["implied"]:
            best[(pid, stat)] = dict(price=float(q["over_price"]), implied=chance, quoted=quoted,
                                     book=book_label(q.get("book")))
    rows = [dict(player_id=key[0], stat=key[1], player_name=model[key]["player_name"], team=model[key]["team"],
                 model=float(model[key]["probability"]), **quote,
                 edge=float(model[key]["probability"])-quote["implied"])
            for key, quote in best.items()]
    return rows, newest, model


def sections(result, quotes, *, per_section=5):
    """Top positive-edge rows (model chance minus the price's implied chance) for each TD market."""
    every, newest, model = priced(result, quotes, dict(SECTIONS))
    output = []
    for stat, title in SECTIONS:
        rows = [{k: v for k, v in row.items() if k != "stat"} for row in every if row["stat"] == stat]
        rows = [row for row in rows if row["edge"] > 0]  # plays only: a short table makes a shorter card
        rows.sort(key=lambda r: (-r["edge"], -r["model"], r["player_name"]))
        output.append(dict(key=stat, title=title, rows=rows[:per_section],
                           modeled=any(key[1] == stat for key in model)))
    return output, newest


def payload(game_id):
    from src.simlab_leans import prop_quotes
    with store.connect() as conn:
        public = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s "
                              "ORDER BY id DESC LIMIT 1", (game_id,)).fetchone()
        saved = conn.execute("SELECT results FROM ledger_simulations WHERE game_id=%s", (game_id,)).fetchone()
    if not public or not saved or not saved["results"]:
        raise ValueError("This game has no published sim yet, so there is no TD card to draw.")
    result = saved["results"]
    parts, newest = sections(result, prop_quotes(game_id))
    if not any(part["rows"] for part in parts):
        raise ValueError("No TD plays to draw: either no TD scorer odds are saved for this game yet (pull props with "
                         "Re-run now), or no scorer has an edge at the current prices.")
    game = {k: public["payload"].get(k) for k in ("game_id", "season", "week", "home_team", "away_team", "kickoff")}
    logos = {f.stem: "data:image/png;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/logos").glob("*.png") if f.stem in (game["home_team"], game["away_team"])}
    marks = list((ROOT / "artifacts/sunday-ledger-public/public").glob("set-the-edge-icon.svg"))
    fonts = {f.stem: "data:font/woff2;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/fonts").glob("*.woff2")}
    return dict(game=store.safe_json(game), sections=[p for p in parts if p["rows"]],
                missing=[p["title"] for p in parts if not p["rows"]],
                simulations=(result.get("td_scorers") or {}).get("simulations") or 10000,
                odds_at=newest.isoformat() if newest else None, logos=logos, fonts=fonts,
                theme=game_theme.theme(game.get("kickoff")),
                mark="data:image/svg+xml;base64," + base64.b64encode(marks[0].read_bytes()).decode() if marks else None)


def render(game_id, destination):
    """Write <destination>/<AWAY>_<HOME>_td_card.png and return its path."""
    from src.render_process import run
    data = payload(game_id)
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    source = destination / "td_card.json"
    source.write_text(json.dumps(data))
    out = destination / f"{data['game']['away_team']}_{data['game']['home_team']}_td_card.png"
    try:
        run(["node", str(ROOT / "scripts/render-td-card.mjs"), str(source), str(out)], cwd=ROOT, timeout=120)
    finally:
        source.unlink(missing_ok=True)
    if not out.is_file() or out.stat().st_size < 1000:
        raise ValueError("The TD card renderer produced no image.")
    return out


def png(game_id):
    with tempfile.TemporaryDirectory(prefix="ledger-td-card-") as folder:
        file = render(game_id, folder)
        return file.name, file.read_bytes()
