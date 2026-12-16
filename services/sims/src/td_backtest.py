"""How flat 1u bets on the week's top TD plays by edge would have done.

For every game with a sim and TD odds saved before kickoff: the model chance
is from the last sim before kickoff, the price is the best one across the
allowed books in the last pull before kickoff, and edge is the model chance
minus the price's implied chance (the TD card's maths). Each week's top N by
edge in Anytime TD and in 2+ TDs are graded against the official play-by-play.

Run where the live database is (the Replit shell):
    python -m src.td_backtest --top 20
"""
import argparse
import csv
from pathlib import Path

import pandas as pd

from src import simlab_store as store, td_card
from src.data_loader import cache_path

LABELS = dict(anytime_td="Anytime TD", two_plus_td="2+ TDs")


def plays(season):
    """Every priced TD play of the season, one row per player and market, before grading."""
    from src.simlab_leans import prop_quotes
    with store.connect() as conn:
        games = [r["payload"] for r in conn.execute(
            "SELECT DISTINCT ON(game_id) payload FROM ledger_public_versions ORDER BY game_id,id DESC")]
    sims = {}
    for row in store.observations(season):
        sims.setdefault(row["game_id"], []).append(row)
    rows = []
    for game in games:
        if int(game.get("season") or 0) != season or not game.get("kickoff"):
            continue
        kickoff = pd.Timestamp(game["kickoff"])
        before = [s for s in sims.get(game["game_id"], []) if pd.Timestamp(s["saved_at"]) < kickoff]
        if not before:
            continue
        result = max(before, key=lambda s: s["saved_at"])["results"]
        quotes = [q for q in prop_quotes(game["game_id"]) if pd.Timestamp(q["timestamp"]) < kickoff]
        parts, _ = td_card.sections(result, quotes, per_section=10 ** 6)
        final = (game.get("grade") or {}).get("home_score") is not None
        for part in parts:
            for r in part["rows"]:
                rows.append(dict(week=int(game["week"]), game_id=game["game_id"], market=part["key"], final=final, **r))
    return rows


def grade(rows, season):
    path = cache_path("pbp", season)
    if not path.exists():
        raise ValueError("No play-by-play file for this season yet. Run the weekly data refresh first.")
    pbp = pd.read_parquet(path, columns=["game_id", "touchdown", "td_player_id", "two_point_attempt", "play_type"])
    td = pbp.loc[pbp.touchdown.eq(1) & pbp.two_point_attempt.ne(1) & pbp.play_type.ne("no_play")]
    counts = td.groupby(["game_id", "td_player_id"]).size().to_dict()
    played = set(pbp.game_id.unique())
    for r in rows:
        if not r["final"] or r["game_id"] not in played:
            r.update(result="", units=None)
            continue
        scored = counts.get((r["game_id"], str(r["player_id"])), 0)
        won = scored >= (2 if r["market"] == "two_plus_td" else 1)
        price = r["price"]
        r.update(tds=scored, result="W" if won else "L",
                 units=(price / 100 if price > 0 else 100 / -price) if won else -1.)
    return rows


def summary(rows, top=20):
    """Per week and market: the top N by edge among graded plays, and the season line."""
    output = []
    for market in LABELS:
        season_rows = []
        for week in sorted({r["week"] for r in rows}):
            picked = sorted((r for r in rows if r["week"] == week and r["market"] == market and r["result"]),
                            key=lambda r: -r["edge"])[:top]
            if picked:
                output.append(line(f"Week {week}", market, picked))
                season_rows.extend(picked)
        if season_rows:
            output.append(line("Season", market, season_rows))
    return output


def line(label, market, picked):
    wins = sum(r["result"] == "W" for r in picked)
    units = sum(r["units"] for r in picked)
    return dict(scope=label, market=LABELS[market], bets=len(picked), wins=wins, losses=len(picked) - wins,
                units=round(units, 2), roi=round(units / len(picked), 3),
                expected_wins=round(sum(r["model"] for r in picked), 1))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--season", type=int, default=2026)
    parser.add_argument("--top", type=int, default=20)
    args = parser.parse_args()
    rows = grade(plays(args.season), args.season)
    table = summary(rows, args.top)
    if not table:
        print("No graded TD plays yet: no game has both a pre-kickoff sim and pre-kickoff TD odds saved.")
        return
    print(pd.DataFrame(table).to_string(index=False))
    out = Path("generated-artifacts")
    out.mkdir(exist_ok=True)
    with open(out / "td_backtest.csv", "w", newline="") as file:
        fields = ["week", "game_id", "market", "player_name", "team", "model", "price", "book", "edge", "tds", "result", "units"]
        writer = csv.DictWriter(file, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(sorted(rows, key=lambda r: (r["week"], r["market"], -r["edge"])))
    print(f"\nEvery play is in {out / 'td_backtest.csv'}.")


if __name__ == "__main__":
    main()
