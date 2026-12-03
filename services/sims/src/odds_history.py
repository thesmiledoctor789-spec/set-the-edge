"""As-of consensus/opening/best quotes and strict pre-kickoff closing snapshots."""

import numpy as np
import pandas as pd

from src import config
from src.prediction_log import kickoff_time


def _eligible(history, game, as_of):
    if history.empty:
        return history.copy()
    times = pd.to_datetime(history["pull_timestamp"], utc=True)
    kickoff = kickoff_time(game)
    mask = history["game_id"].eq(game.game_id) & times.le(pd.Timestamp(as_of))
    if kickoff:
        mask &= times.lt(kickoff)
    else:
        mask &= False  # Unknown kickoff cannot establish pregame provenance.
    data = history.loc[mask].copy()
    data["_time"] = times.loc[mask]
    return data


def summarize_odds(history, games, *, as_of) -> pd.DataFrame:
    """Consensus is per market, at one pull, not mixed across stale book quotes."""
    rows = []
    for game in games.itertuples(index=False):
        data = _eligible(history, game, as_of)
        row = {"game_id": game.game_id, "odds_pull_timestamp": None}
        latest_times = []
        for market, source in (("spread", "home_spread"), ("total", "total")):
            available = data.loc[pd.to_numeric(data[source], errors="coerce").notna()] if not data.empty else data
            for key in (f"opening_{market}", f"consensus_{market}", f"current_{market}"):
                row[key] = np.nan
            for key in (f"opening_{market}_timestamp", f"{market}_pull_timestamp"):
                row[key] = None
            if not available.empty:
                first, last = available["_time"].min(), available["_time"].max()
                opening = available.loc[available["_time"].eq(first)]
                current = available.loc[available["_time"].eq(last)]
                sign = -1 if market == "spread" else 1  # Raw handicap -> home-positive margin.
                row[f"opening_{market}"] = sign * opening[source].median()
                row[f"consensus_{market}"] = row[f"current_{market}"] = sign * current[source].median()
                row[f"opening_{market}_timestamp"] = first.isoformat()
                row[f"{market}_pull_timestamp"] = last.isoformat()
                latest_times.append(last)
            else:
                current = available
            sides = ("home", "away") if market == "spread" else ("over", "under")
            for side in sides:
                key = f"best_{side}"
                row[key + "_number"], row[key + "_price"], row[key + "_book"] = np.nan, np.nan, None
                if current.empty:
                    continue
                number = f"{side}_spread" if market == "spread" else "total"
                price = f"{side}_price"
                from src.market_quality import qualifying
                side_consensus = current[number].median()
                eligible = qualifying([
                    dict(r, market="spreads" if market == "spread" else "totals",
                         side=side, number=r[number], price=r.get(price),
                         source_updated_at=r.get(f"{market}_updated"))
                    for r in current.to_dict("records")
                ], side_consensus, as_of)
                if not eligible:
                    continue
                # Home/away: largest handicap. Over: smallest total. Under: largest.
                ranked = pd.DataFrame(eligible).sort_values(
                    [number, price, "book"], ascending=[side == "over", False, True],
                )
                best = ranked.iloc[0]
                row[key + "_number"], row[key + "_price"], row[key + "_book"] = best[number], best[price], best["book"]
        row["odds_pull_timestamp"] = max(latest_times).isoformat() if latest_times else None
        rows.append(row)
    return pd.DataFrame(rows)


def closing_lines(history, game):
    kickoff = kickoff_time(game)
    result = {"spread": np.nan, "total": np.nan, "spread_timestamp": "", "total_timestamp": ""}
    if not kickoff:
        return result
    quotes = summarize_odds(history, pd.DataFrame([game._asdict()]), as_of=kickoff).iloc[0]
    for market in ("spread", "total"):
        result[market] = quotes[f"consensus_{market}"]
        result[f"{market}_timestamp"] = quotes[f"{market}_pull_timestamp"] or ""
    return result


# Historical backfill shares the public odds-history module/CLI without
# mixing its paid endpoint or observation-time semantics into live pulls.
from src.historical_backfill import historical_backfill, historical_plan


if __name__ == "__main__":
    from src.historical_backfill import main
    raise SystemExit(main())
