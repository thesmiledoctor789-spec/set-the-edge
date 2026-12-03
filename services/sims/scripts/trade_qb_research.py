"""First post-trade starts versus retained, strictly pre-trade QB ratings."""
from pathlib import Path
import pandas as pd
import numpy as np
from src.data_loader import load_dataset
from scripts.trade_usage_research import ALIASES, OUT


def main():
    trades = pd.read_csv("generated-artifacts/trades-source.csv")
    trades = trades.loc[trades.pfr_id.notna() & trades.pick_season.isna() & trades.pick_round.isna()]
    ratings = pd.read_parquet("data/processed/qb_ratings_cache.parquet")
    rows = []
    for year in range(2016, 2026):
        roster = load_dataset("rosters", year).to_pandas().dropna(subset=["pfr_id", "gsis_id"])
        ids = roster.loc[roster.position.eq("QB")].drop_duplicates("pfr_id").set_index("pfr_id")
        schedule = load_dataset("schedules", year).to_pandas()
        schedule = schedule.loc[schedule.game_type.eq("REG")].copy()
        schedule["date"] = pd.to_datetime(schedule.gameday)
        for t in trades.loc[trades.season.eq(year) & trades.pfr_id.isin(ids.index)].itertuples():
            date = pd.Timestamp(t.trade_date)
            if not schedule.date.min() <= date <= schedule.date.max():
                continue
            pid = ids.loc[t.pfr_id, "gsis_id"]
            team = ALIASES.get(t.received, t.received)
            starts = schedule.loc[schedule.date.gt(date) & (
                (schedule.home_team.replace(ALIASES).eq(team) & schedule.home_qb_id.eq(pid)) |
                (schedule.away_team.replace(ALIASES).eq(team) & schedule.away_qb_id.eq(pid)))].sort_values("date")
            row = dict(season=year, player=t.pfr_name, trade_date=t.trade_date, new_team=team)
            if starts.empty:
                rows.append({**row, "status": "No same-season new-team start"})
                continue
            game = starts.iloc[0]
            # A cache labelled week N uses weeks <N. Require the final game of
            # the preceding week to predate the trade.
            eligible = []
            for week in ratings.loc[ratings.season.eq(year), "as_of_week"].unique():
                before = schedule.loc[schedule.week.lt(week), "date"]
                if before.empty or before.max() < date:
                    eligible.append(week)
            prior = ratings.loc[ratings.season.eq(year) & ratings.row_type.eq("qb") &
                                ratings.qb_id.eq(pid) & ratings.as_of_week.isin(eligible)].sort_values("as_of_week")
            cols = ["game_id", "qb_dropback", "qb_scramble", "passer_player_id", "rusher_player_id", "epa"]
            pbp = pd.read_parquet(Path("data/raw") / f"pbp_{year}.parquet", columns=cols)
            identity = pbp.passer_player_id.where(pbp.qb_scramble.ne(1), pbp.rusher_player_id)
            plays = pbp.loc[pbp.game_id.eq(game.game_id) & pbp.qb_dropback.eq(1) & identity.eq(pid)]
            rows.append({**row, "status": "Observed start", "first_start": game.game_id,
                         "dropbacks": len(plays), "first_start_epa_per_dropback": plays.epa.mean(),
                         "pre_trade_rating": prior.iloc[-1].qb_rating if len(prior) else np.nan,
                         "rating_as_of_week": prior.iloc[-1].as_of_week if len(prior) else np.nan})
    pd.DataFrame(rows).to_csv(OUT / "qb-first-starts.csv", index=False)
    print(pd.DataFrame(rows).to_string(index=False))


if __name__ == "__main__":
    main()
