"""What rain, snow and wind have done to scoring and team stats, 2016 on.

Backs the numbers in src/weather_effects.py. Reads nflverse play-by-play straight from its release
files (about 20 MB a season, a few minutes in all) and `data/processed/backtest_predictions.csv`.

    PYTHONPATH=. python scripts/review_weather.py [first_season] [last_season]

Rain and snow come from the gamebook weather line ("Rain Temp: 45 F ..."), so they are games where it
did rain at kickoff. A forecast is less certain; the sim uses half of what is measured here.
"""
import sys

import numpy as np
import pandas as pd
import scipy.sparse as sp
from scipy.sparse.linalg import lsqr

URL = "https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{}.parquet"
COLUMNS = ["game_id", "season", "season_type", "posteam", "defteam", "home_team", "weather", "roof", "wind",
           "total_line", "spread_line", "total", "pass_attempt", "sack", "rush_attempt", "complete_pass",
           "passing_yards", "rushing_yards", "pass_touchdown", "rush_touchdown", "interception",
           "two_point_attempt"]
COUNTS = ["pass_attempt", "sack", "rush_attempt", "complete_pass", "passing_yards", "rushing_yards",
          "pass_touchdown", "rush_touchdown", "interception"]


def load(first, last):
    games, teams = [], []
    for season in range(first, last + 1):
        plays = pd.read_parquet(URL.format(season), columns=COLUMNS)
        plays = plays.loc[plays.season_type.eq("REG")]
        games.append(plays.drop_duplicates("game_id")[
            ["game_id", "season", "weather", "roof", "wind", "total_line", "spread_line", "total"]])
        plays = plays.loc[plays.posteam.notna() & plays.two_point_attempt.ne(1)].copy()
        for column in COUNTS:
            plays[column] = pd.to_numeric(plays[column], errors="coerce").fillna(0)
        plays.loc[plays.sack.eq(1), "pass_attempt"] = 0   # official attempts exclude sacks
        teams.append(plays.groupby(["game_id", "season", "posteam", "defteam", "home_team"]).agg(
            pass_attempts=("pass_attempt", "sum"), completions=("complete_pass", "sum"),
            rush_attempts=("rush_attempt", "sum"), passing_yards=("passing_yards", "sum"),
            rushing_yards=("rushing_yards", "sum"), passing_tds=("pass_touchdown", "sum"),
            rushing_tds=("rush_touchdown", "sum"), interceptions=("interception", "sum")).reset_index())
    games, teams = pd.concat(games), pd.concat(teams)
    text = games.weather.fillna("").str.lower()
    said = text.str.split("temp:").str[0]
    outdoor = games.roof.isin(["outdoors", "open"])
    games["snow"] = outdoor & said.str.contains(r"snow|flurr|sleet|wintry")
    games["rain"] = (outdoor & ~games.snow & said.str.contains(r"rain|shower|drizzle|storm|wet")
                     & ~said.str.contains("chance|possible|threat"))
    wind = games.wind.fillna(pd.to_numeric(text.str.extract(r"wind:\s*[a-z ]*?(\d+)")[0], errors="coerce"))
    games["wind_mph"] = wind.where(outdoor, 0).fillna(0)
    games["wind_over"] = (games.wind_mph - 10).clip(lower=0)
    return games, teams.merge(games, on=["game_id", "season"])


def line(label, rows, column="miss"):
    if len(rows) == 0:
        return
    value = rows[column]
    decided = (value != 0).sum()
    print(f"  {label:26s} {len(rows):5d} games  {value.mean():+5.2f} (+/-{value.std() / np.sqrt(len(rows)):.2f})"
          f"  under {(value < 0).sum() / max(decided, 1):.1%}")


def scoring(games):
    played = games.loc[games.total.notna() & games.total_line.notna()].copy()
    played["miss"] = played.total - played.total_line
    dry = ~played.rain & ~played.snow
    print("Final total minus closing total")
    line("rain", played[played.rain]); line("  rain, wind under 10", played[played.rain & (played.wind_mph < 10)])
    line("  rain, wind 10+", played[played.rain & (played.wind_mph >= 10)]); line("snow", played[played.snow])
    for low, high in ((0, 10), (10, 15), (15, 20), (20, 99)):
        line(f"dry outdoors, wind {low}-{high}", played[dry & played.roof.isin(["outdoors", "open"])
                                                       & played.wind_mph.between(low, high - .01)])
    line("indoors", played[~played.roof.isin(["outdoors", "open"])])
    try:
        model = pd.read_csv("data/processed/backtest_predictions.csv", low_memory=False)
    except FileNotFoundError:
        return
    model = model.merge(played[["game_id", "rain", "snow", "wind_mph"]], on="game_id")
    model = model.loc[model.projected_total.notna() & model.actual_total.notna()].copy()
    model["miss"] = model.actual_total - model.projected_total
    print("Final total minus this model's total (walk-forward)")
    line("rain", model[model.rain]); line("snow", model[model.snow]); line("neither", model[~model.rain & ~model.snow])
    rain = model.loc[model.rain & model.total_line.notna()]
    result = rain.actual_total - rain.total_line
    print("Model total picks in rain, with the model's total lowered")
    for points in (0, 1, 2, 3, 4):
        over = rain.projected_total - points >= rain.total_line
        won = ((over & (result > 0)) | (~over & (result < 0))).sum()
        lost = ((over & (result < 0)) | (~over & (result > 0))).sum()
        print(f"  lowered {points}: {won}-{lost} ({won / max(won + lost, 1):.1%}), {int(over.sum())} Overs")


def team_stats(teams):
    teams = teams.copy()
    home = teams.posteam.eq(teams.home_team)
    teams["implied"] = np.where(home, teams.total_line + teams.spread_line, teams.total_line - teams.spread_line) / 2
    teams["completion_rate"] = teams.completions / teams.pass_attempts
    teams = teams.dropna(subset=["implied", "completion_rate"])
    x = np.column_stack([teams.rain, teams.snow, teams.wind_over, home.loc[teams.index], teams.implied]).astype(float)
    rows = np.arange(len(teams))
    offence = pd.Categorical(teams.season.astype(str) + teams.posteam).codes
    defence = pd.Categorical(teams.season.astype(str) + teams.defteam).codes
    design = sp.hstack([sp.csr_matrix(x), sp.csr_matrix((np.ones(len(teams)), (rows, offence))),
                        sp.csr_matrix((np.ones(len(teams)), (rows, defence)))]).tocsr()
    print(f"Team stats with the market's team points, the offence and the defence held fixed "
          f"({int(teams.rain.sum())} rain, {int(teams.snow.sum())} snow team-games)")
    print(f"  {'':16s} {'average':>8s} {'rain':>8s} {'snow':>8s} {'per mph over 10':>16s}")
    for stat in ("pass_attempts", "completions", "completion_rate", "passing_yards", "rush_attempts",
                 "rushing_yards", "passing_tds", "rushing_tds", "interceptions"):
        fit = lsqr(design, teams[stat].to_numpy(float), atol=1e-10, btol=1e-10, iter_lim=5000)[0]
        print(f"  {stat:16s} {teams[stat].mean():8.3f} {fit[0]:+8.3f} {fit[1]:+8.3f} {fit[2]:+16.4f}")


if __name__ == "__main__":
    first = int(sys.argv[1]) if len(sys.argv) > 1 else 2016
    last = int(sys.argv[2]) if len(sys.argv) > 2 else 2026
    all_games, all_teams = load(first, last)
    scoring(all_games)
    team_stats(all_teams)
