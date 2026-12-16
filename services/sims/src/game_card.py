"""Site-style game card graphic from the current public payload. No model, no private data."""
import base64
import json
from pathlib import Path
import tempfile

from src import game_theme, simlab_store as store

ROOT = Path(__file__).resolve().parents[1]


def payload(game_id):
    """The same public payload the site shows for this game, plus inline logos."""
    with store.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_public_versions WHERE game_id=%s "
                           "ORDER BY id DESC LIMIT 1", (game_id,)).fetchone()
    if not row:
        raise ValueError("This game has no published picks yet, so there is no card to draw.")
    game = {k: row["payload"].get(k) for k in ("game_id", "season", "week", "home_team", "away_team",
                                                "kickoff", "summary", "status", "official")}
    if not (game.get("official") or {}).get("picks"):
        raise ValueError("This game's public page has no model picks to show.")
    logos = {f.stem: "data:image/png;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/logos").glob("*.png") if f.stem in (game["home_team"], game["away_team"])}
    marks = list((ROOT / "artifacts/sunday-ledger-public/public").glob("set-the-edge-icon.svg"))
    fonts = {f.stem: "data:font/woff2;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/fonts").glob("*.woff2")}
    return dict(game=store.safe_json(game), logos=logos, fonts=fonts, theme=game_theme.theme(game.get("kickoff")),
                mark="data:image/svg+xml;base64," + base64.b64encode(marks[0].read_bytes()).decode() if marks else None)


def render(game_id, destination):
    """Write <destination>/<AWAY>_<HOME>_game_card.png and return its path."""
    from src.render_process import run
    data = payload(game_id)
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    source = destination / "game_card.json"
    source.write_text(json.dumps(data))
    out = destination / f"{data['game']['away_team']}_{data['game']['home_team']}_game_card.png"
    try:
        run(["node", str(ROOT / "scripts/render-game-card.mjs"), str(source), str(out)], cwd=ROOT, timeout=120)
    finally:
        source.unlink(missing_ok=True)
    if not out.is_file() or out.stat().st_size < 1000:
        raise ValueError("The game card renderer produced no image.")
    return out


def png(game_id):
    with tempfile.TemporaryDirectory(prefix="ledger-card-") as folder:
        file = render(game_id, folder)
        return file.name, file.read_bytes()
