"""TD price check: one graphic for a whole day of games.

The likeliest anytime TD scorers across the day's games, sorted by how the
model's chance compares with the best price at the allowed books: underpriced,
overpriced, about right, and a "check the news" pile for gaps too big to trust.
Read-only, on demand, and separate from the kits and the per-game TD card.
"""
import base64
import json
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from src import simlab_store as store
from src.td_card import priced, stamp

ROOT = Path(__file__).resolve().parents[1]
CT = ZoneInfo("America/Chicago")
TOP = 40      # players on the graphic: the likeliest scorers who have a price
FAIR = .02    # model and price within two points either way: about right
NEWS = .10    # a gap past ten points usually means news the model or the book has not caught up with
GROUPS = (("under", "Underpriced", "Model chance above the price"),
          ("over", "Overpriced", "Price above the model chance"),
          ("fair", "About right", "Within 2 points either way"),
          ("news", "Check the news", "Gap over 10 points: one side may be stale"))


def group(edge):
    if abs(edge) > NEWS:
        return "news"
    if abs(edge) <= FAIR:
        return "fair"
    return "under" if edge > 0 else "over"


def board(games, *, top=TOP):
    """games: [(result, quotes)], one per game. Returns the groups, the oldest of the games' newest pulls,
    and how many players were priced."""
    rows, pulls = [], []
    for result, quotes in games:
        found, newest, _ = priced(result, quotes, ("anytime_td",))
        rows += found
        if found:
            pulls.append(newest)
    rows.sort(key=lambda r: (-r["model"], r["player_name"], r["player_id"]))
    chosen = rows[:top]
    order = dict(under=lambda r: -r["edge"], over=lambda r: r["edge"], fair=lambda r: -r["model"],
                 news=lambda r: -abs(r["edge"]))
    groups = []
    for key, title, note in GROUPS:
        part = sorted((r for r in chosen if group(r["edge"]) == key), key=lambda r: (order[key](r), r["player_name"]))
        if part:
            groups.append(dict(key=key, title=title, note=note, rows=part))
    return groups, min(pulls, default=None), len(chosen)


def slate(publications, *, day=None, now=None):
    """The games of one Central-time day that have not kicked off: the given day, else the next one with games."""
    now = now or datetime.now(timezone.utc)
    upcoming = sorted(((stamp(g["kickoff"]), g) for g in publications if g.get("kickoff")), key=lambda x: (x[0], x[1]["game_id"]))
    upcoming = [(k if k.tzinfo else k.replace(tzinfo=timezone.utc), g) for k, g in upcoming]
    upcoming = [(k, g) for k, g in upcoming if k > now]
    if not upcoming:
        raise ValueError("Every published game of this week has kicked off, so there is no TD price check to draw.")
    day = day or upcoming[0][0].astimezone(CT).date().isoformat()
    games = [g for k, g in upcoming if k.astimezone(CT).date().isoformat() == day]
    if not games:
        raise ValueError(f"No published game of this week kicks off on {day} (Central time).")
    return day, games


def payload(season, week, *, day=None):
    from src.simlab_leans import prop_quotes
    with store.connect() as conn:
        published = [r["payload"] for r in conn.execute(
            "SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions WHERE game_id LIKE %s "
            "ORDER BY game_id,id DESC", (f"{int(season)}_{int(week):02d}_%",))]
        day, games = slate(published, day=day)
        saved = {r["game_id"]: r["results"] for r in conn.execute(
            "SELECT game_id,results FROM ledger_simulations WHERE game_id=ANY(%s)", ([g["game_id"] for g in games],))}
    inputs, missing, sims = [], [], []
    for g in games:
        result = saved.get(g["game_id"])
        quotes = [q for q in prop_quotes(g["game_id"]) if q.get("stat") == "anytime_td"] if result else []
        if not result or not priced(result, quotes, ("anytime_td",))[0]:
            missing.append(f"{g['away_team']} @ {g['home_team']}")
            continue
        inputs.append((result, quotes))
        sims.append((result.get("td_scorers") or {}).get("simulations") or 10000)
    groups, pulled, count = board(inputs)
    if not groups:
        raise ValueError("No anytime TD prices are saved for these games yet. Pull props with Re-run now, then try again.")
    teams = {r["team"] for part in groups for r in part["rows"]}
    logos = {f.stem: "data:image/png;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/logos").glob("*.png") if f.stem in teams}
    marks = list((ROOT / "artifacts/sunday-ledger-public/public").glob("set-the-edge-icon.svg"))
    fonts = {f.stem: "data:font/woff2;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/fonts").glob("*.woff2")}
    return dict(season=int(season), week=int(week), day=day, games=len(inputs), missing=missing, players=count,
                groups=groups, simulations=min(sims), odds_at=pulled.isoformat() if pulled else None,
                logos=logos, fonts=fonts,
                mark="data:image/svg+xml;base64," + base64.b64encode(marks[0].read_bytes()).decode() if marks else None)


def render(season, week, destination, *, day=None):
    """Write <destination>/week<NN>_<day>_td_prices.png and return its path."""
    from src.render_process import run
    data = payload(season, week, day=day)
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    source = destination / "td_prices.json"
    source.write_text(json.dumps(data))
    out = destination / f"week{int(week):02d}_{data['day']}_td_prices.png"
    try:
        run(["node", str(ROOT / "scripts/render-td-prices.mjs"), str(source), str(out)], cwd=ROOT, timeout=120)
    finally:
        source.unlink(missing_ok=True)
    if not out.is_file() or out.stat().st_size < 1000:
        raise ValueError("The TD price check renderer produced no image.")
    return out


def png(season, week, *, day=None):
    with tempfile.TemporaryDirectory(prefix="ledger-td-prices-") as folder:
        file = render(season, week, folder, day=day)
        return file.name, file.read_bytes()
