"""Market normalization and consensus only; no forecast or pick mutations."""
from __future__ import annotations

from datetime import datetime, timezone
import math
import pandas as pd

from src.odds import TEAM_NAMES, ODDS_COLUMNS
from src.prediction_log import kickoff_time
from src import config
from src.books import allowed


def number(value):
    try:
        n = float(value)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError):
        return None


def normalize(events, schedules, at):
    if not isinstance(events, list):
        raise RuntimeError("The Odds API returned an invalid market response.")
    games = list(schedules.itertuples(index=False))
    rows, unmatched = [], []
    for event in events:
        if not isinstance(event, dict) or not event.get("id"):
            raise RuntimeError("The Odds API returned an invalid event.")
        home = TEAM_NAMES.get(event.get("home_team"))
        away = TEAM_NAMES.get(event.get("away_team"))
        ko = pd.to_datetime(event.get("commence_time"), utc=True, errors="coerce")
        if pd.isna(ko):
            raise RuntimeError("The Odds API returned an invalid kickoff.")
        if ko <= pd.Timestamp(at):
            continue
        pair = [g for g in games if
                config.TEAM_ALIASES.get(g.home_team, g.home_team) == home and
                config.TEAM_ALIASES.get(g.away_team, g.away_team) == away and
                kickoff_time(g) is not None]
        matches = [g for g in pair if abs((ko-pd.Timestamp(kickoff_time(g))).total_seconds())
                   <= config.ODDS_MATCH_TOLERANCE_HOURS*3600]
        if not matches:
            # The NFL moved the game to another slot (a flex) and the schedule
            # has not caught up. Same teams, same home side, within six days is
            # still this game; the book's time becomes its kickoff correction.
            from src.kickoff_corrections import MAX_SHIFT
            matches = [g for g in pair if abs(ko-pd.Timestamp(kickoff_time(g))) <= MAX_SHIFT]
        if len(matches) != 1:
            unmatched.append(str(event["id"]))
            continue
        game = matches[0]
        for book in event.get("bookmakers", []):
            if not allowed(book.get("key")):
                continue
            for market in book.get("markets", []):
                kind = market.get("key")
                if kind not in ("spreads", "totals", "h2h"):
                    continue
                updated = pd.to_datetime(market.get("last_update"), utc=True, errors="coerce")
                if pd.notna(updated) and updated > pd.Timestamp(at):
                    continue
                mapping = ({event["home_team"]: "home", event["away_team"]: "away"}
                           if kind != "totals" else {"Over": "over", "Under": "under"})
                outcomes = {r.get("name"): r for r in market.get("outcomes", [])}
                if not all(name in outcomes for name in mapping):
                    continue
                points = [number(outcomes[name].get("point")) for name in mapping]
                if kind == "spreads" and (None in points or abs(sum(points)) > 1e-7):
                    continue
                if kind == "totals" and (None in points or points[0] != points[1] or points[0] <= 0):
                    continue
                prices = [number(outcomes[name].get("price")) for name in mapping]
                if any(p is None or abs(p) < 100 for p in prices):
                    if book.get("key") == "kalshi":
                        continue  # an exchange can show an empty or one-sided book; skip it, keep the pull
                    raise RuntimeError("The Odds API returned an invalid American price.")
                for name, side in mapping.items():
                    outcome = outcomes[name]
                    price = number(outcome.get("price"))
                    rows.append(dict(game_id=game.game_id, event_id=event["id"], book=book["key"],
                                     market=kind, side=side,
                                     number=None if kind == "h2h" else number(outcome.get("point")),
                                     price=price, source_updated_at=None if pd.isna(updated) else updated.to_pydatetime(),
                                     pulled_at=at, commence_time=ko.isoformat()))
    keys = [(r["game_id"], r["book"], r["market"], r["side"]) for r in rows]
    if len(keys) != len(set(keys)):
        raise RuntimeError("The Odds API returned duplicate market quotes; nothing was imported.")
    return rows, unmatched


def wide(rows):
    """Adapt durable side quotes to the existing display-only odds summarizer."""
    grouped = {}
    for r in rows:
        key = (r["pull_id"], r["game_id"], r["book"])
        target = grouped.setdefault(key, dict.fromkeys(ODDS_COLUMNS))
        target.update(pull_id=r["pull_id"], game_id=r["game_id"], book=r["book"],
                      book_title=r["book"], pull_timestamp=pd.Timestamp(r["pulled_at"]).isoformat(),
                      event_id=r["event_id"])
        if r["market"] == "spreads":
            target[r["side"]+"_spread"] = r["number"]
            target[r["side"]+"_price"] = r["price"]
            target["spread_updated"] = r.get("source_updated_at")
        elif r["market"] == "totals":
            target["total"] = r["number"]
            target[r["side"]+"_price"] = r["price"]
            target["total_updated"] = r.get("source_updated_at")
    return pd.DataFrame(list(grouped.values()), columns=ODDS_COLUMNS)


def history(bundle, rows):
    old = bundle.get("odds", pd.DataFrame(columns=ODDS_COLUMNS))
    new = wide(rows)
    return pd.concat([old, new], ignore_index=True) if not new.empty else old.copy()


def timeline(history, game):
    """One median per pull per market. Never mix stale books into a new pull."""
    data = history.loc[history.game_id.eq(game.game_id)].copy()
    if data.empty:
        return []
    data["_at"] = pd.to_datetime(data.pull_timestamp, utc=True, errors="coerce")
    cutoff = kickoff_time(game)
    data = data.loc[data._at.notna() & data._at.le(pd.Timestamp.now(tz="UTC"))]
    if cutoff:
        data = data.loc[data._at.lt(pd.Timestamp(cutoff))]
    else:
        return []
    result = []
    for at, part in data.groupby("_at", sort=True):
        # Distinct books, not duplicate imported rows, determine the median.
        part = part.drop_duplicates("book", keep="last")
        spread = pd.to_numeric(part.home_spread, errors="coerce").median()
        total = pd.to_numeric(part.total, errors="coerce").median()
        if pd.notna(spread) or pd.notna(total):
            result.append(dict(timestamp=at.isoformat(), spread=number(-spread), total=number(total)))
    return result
