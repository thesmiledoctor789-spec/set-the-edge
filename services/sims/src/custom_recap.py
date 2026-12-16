"""A recap card built from whichever graded plays are ticked.

`candidates` lists every graded play of a week from the public Record (game
picks, official props, and the TD plays on the reference list). `png` draws the
chosen ones on one card, 1080 wide and no taller than its rows need. The card
says how many of the week's graded plays it shows, so a hand-picked card is
never mistaken for the full record.
"""
import base64
import json
import re
import tempfile
from pathlib import Path

from src import official_record, simlab_store as store

ROOT = Path(__file__).resolve().parents[1]
MAX_ROWS = 16
TD = dict(anytime_td="Anytime TD", two_plus_td="2+ TDs")
STAT = dict(passing_yards="pass yds", passing_attempts="pass att", completions="completions", passing_tds="pass TDs",
            interceptions="INTs", pass_rush_yards="pass+rush yds", rushing_yards="rush yds", rushing_attempts="rush att",
            rush_rec_yards="rush+rec yds", receiving_yards="rec yds", receptions="receptions")
GROUPS = (("game", "Game picks"), ("prop", "Player props"), ("td", "TD scorers"))


def units(price, result, stake=1.):
    if result not in ("W", "L", "P") or not price:
        return None
    return stake * (price / 100 if price > 0 else 100 / -price) if result == "W" else -stake if result == "L" else 0.


def number(value):
    return f"{float(value):g}"


def candidates(season, week, *, publications=None):
    """Every graded play of the week, in kickoff order within each group."""
    games = [g for g in (official_record.published() if publications is None else publications)
             if int(g["season"]) == season and int(g["week"]) == week]
    rows = []
    for g in sorted(games, key=lambda g: (str(g.get("kickoff")), g["game_id"])):
        matchup = f"{g['away_team']} @ {g['home_team']}"
        base = dict(game_id=g["game_id"], kickoff=g.get("kickoff"), matchup=matchup)
        if official_record.eligible(g):
            for market, label in (("spread", "Spread"), ("total", "Total"), ("winner", "Winner")):
                pick = g["official"]["picks"].get(market) or {}
                money = official_record.accounting(pick, market)
                if not money["result"]:
                    continue
                text = str(pick.get("pick") or "")
                team = next((t for t in (g["home_team"], g["away_team"]) if re.match(rf"{t}\b", text)), None)
                rows.append(dict(base, id=f"g:{g['game_id']}:{market}", group="game", team=team or g["home_team"],
                                 teams=None if team else [g["away_team"], g["home_team"]],
                                 text=text + (" to win" if market == "winner" else ""), meta=f"{matchup} · {label}",
                                 price=money["accounting_price"], result=money["result"], units=money["units"]))
        official = {(str(p.get("player_id")), p.get("stat"), str(p.get("side")).lower())
                    for p in g.get("official_prop_record", [])}
        for source, records in (("official", g.get("official_prop_record", [])), ("list", g.get("prop_record", []))):
            for p in records:
                stat, side = p.get("stat") or p.get("category"), str(p.get("side") or "over").lower()
                key = (str(p.get("player_id")), stat, side)
                result = p.get("result")
                if result not in ("W", "L", "P") or stat == "first_td" or stat == "last_td":
                    continue
                if source == "list" and (stat not in TD or key in official):
                    continue        # the reference list adds only its TD plays; other props must be official picks
                if stat in TD:
                    text, group = f"{p['player_name']} {TD[stat]}", "td"
                else:
                    text = f"{p['player_name']} {'Under' if side == 'under' else 'Over'} {number(p.get('line'))} {STAT.get(stat, str(stat).replace('_', ' '))}"
                    group = "prop"
                value = p.get("units") if p.get("units") is not None else units(p.get("price"), result)
                rows.append(dict(base, id=f"{'t' if group == 'td' else 'p'}:{g['game_id']}:{key[0]}:{stat}:{side}",
                                 group=group, team=p.get("team"), teams=None, text=text,
                                 meta=f"{matchup}{' · official' if source == 'official' and group == 'td' else ''}",
                                 price=p.get("price"), result=result, units=value))
    return store.safe_json(rows)


def record(rows):
    wins, losses, pushes = (sum(r["result"] == x for r in rows) for x in ("W", "L", "P"))
    total = sum(r["units"] or 0 for r in rows)
    return dict(wins=wins, losses=losses, pushes=pushes, units=round(total, 2),
                text=f"{wins}-{losses}" + (f"-{pushes}" if pushes else ""))


def payload(season, week, ids, title=None, *, publications=None):
    everything = candidates(season, week, publications=publications)
    wanted = list(dict.fromkeys(ids or []))
    chosen = [r for r in everything if r["id"] in set(wanted)]
    if not chosen:
        raise ValueError("Tick at least one graded play for the card.")
    if len(chosen) > MAX_ROWS:
        raise ValueError(f"One card holds {MAX_ROWS} plays; {len(chosen)} are ticked. Make a second card for the rest.")
    sections = [dict(key=key, title=label, rows=[r for r in chosen if r["group"] == key], record=None)
                for key, label in GROUPS]
    sections = [dict(s, record=record(s["rows"])) for s in sections if s["rows"]]
    teams = {t for r in chosen for t in ([r["team"]] + (r["teams"] or [])) if t}
    logos = {f.stem: "data:image/png;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/logos").glob("*.png") if f.stem in teams}
    fonts = {f.stem: "data:font/woff2;base64," + base64.b64encode(f.read_bytes()).decode()
             for f in (ROOT / "assets/fonts").glob("*.woff2")}
    marks = list((ROOT / "artifacts/sunday-ledger-public/public").glob("set-the-edge-icon.svg"))
    title = (title or "").strip()[:40] or f"Week {week} recap"
    return dict(season=season, week=week, title=title, sections=sections, record=record(chosen),
                shown=len(chosen), graded=len(everything), logos=logos, fonts=fonts,
                mark="data:image/svg+xml;base64," + base64.b64encode(marks[0].read_bytes()).decode() if marks else None)


def png(season, week, ids, title=None):
    from src.render_process import run
    data = payload(season, week, ids, title)
    with tempfile.TemporaryDirectory(prefix="ledger-custom-recap-") as folder:
        source, out = Path(folder) / "data.json", Path(folder) / "card.png"
        source.write_text(json.dumps(data))
        run(["node", str(ROOT / "scripts/render-custom-recap.mjs"), str(source), str(out)], cwd=ROOT, timeout=120)
        if not out.is_file() or out.stat().st_size < 1000:
            raise ValueError("The recap renderer produced no image.")
        slug = re.sub(r"[^a-z0-9]+", "-", data["title"].lower()).strip("-") or "recap"
        return f"week{week}-{slug}.png", out.read_bytes()
