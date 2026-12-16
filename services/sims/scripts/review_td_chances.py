"""Walk-forward check of the sim's TD chances against who actually scored.

Each past week is forecast from earlier data only (prior-week injury reports), then
the anytime TD chances are compared with the box scores for players who took a snap.
Needs the public data cached first (`python -m src.player_data`, `data_loader.cache_all_seasons()`).

    PYTHONPATH=. python scripts/review_td_chances.py            # 2025 to now, about 9 minutes
    FIRST=2026 PYTHONPATH=. python scripts/review_td_chances.py
"""
import sys, time, os
import numpy as np, pandas as pd
from src import config
from src.player_efficiency import PlayerEfficiency
from src.player_project import prepare_team, project_prepared
from src.player_usage import build_history
from src.prediction_log import kickoff_time
from src.qb_cache import precompute_qb_ratings
from src.ratings_cache import load_schedules, precompute_ratings
from src.simulation import residual_pool, simulate_game
from src.team_stats import STATS, build_components

FIRST = int(os.environ.get("FIRST", 2025)); OUT = os.environ.get("OUT", "generated-artifacts/td_chances")
os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
data = build_history(); efficiency = PlayerEfficiency(data); schedules = load_schedules()
ratings, qbs = precompute_ratings(schedules), precompute_qb_ratings(schedules)
_, _, predictions, pairs = build_components(schedules, ratings, qbs, season=config.CURRENT_SEASON)
fixture_map = schedules.set_index("game_id")
rows, teams_out, fails = [], [], []
KEEP = ["player_id", "player_name", "position", "role", "target_share", "carry_share", "red_zone_target_share",
        "red_zone_carry_share", "goal_line_carry_share", "sample_games", "usage_reliability", "is_out",
        "rz_targets", "team_rz_targets", "rz_carries", "team_rz_carries", "gl_carries", "team_gl_carries"]
for season in range(FIRST, config.CURRENT_SEASON + 1):
    _, pool = residual_pool(pairs, season)
    target = predictions.loc[predictions.season.eq(season)].dropna(subset=list(STATS))
    for week, weekly in target.groupby("week", sort=True):
        tick = time.perf_counter()
        for game_id, teams in weekly.groupby("game_id", sort=True):
            fixture = fixture_map.loc[game_id]
            if pd.isna(fixture.home_score): continue
            game = teams.iloc[0][["game_id", "season", "week", "home_team", "away_team"]].to_dict()
            raw = simulate_game(game, teams, pool)
            if os.environ.get("ANCHOR", "on") != "off":   # player numbers lean on the market's team scoring
                from src import prop_anchor
                anchor = prop_anchor.targets(raw, fixture.spread_line, fixture.total_line)
                if anchor is not None:
                    raw = prop_anchor.redraw(raw, anchor, int(season) * 100 + int(week))
            for side, other in (("home", "away"), ("away", "home")):
                team, opponent = fixture[side + "_team"], fixture[other + "_team"]
                team_raw = raw[[c for c in raw if c.startswith(side + "_")]].rename(columns=lambda c: c.removeprefix(side + "_"))
                qb_name = teams.loc[teams.side.eq(side), "qb_name"].iloc[0]
                actual = data.history.loc[data.history.season.eq(season) & data.history.week.eq(week) & data.history.team.eq(team)]
                if actual.empty: continue
                try:
                    players, _, fallback = prepare_team(data, efficiency, season=season, week=week, team=team, opponent=opponent,
                                                        qb_name=qb_name, cutoff=kickoff_time(fixture), historical=True)
                    sink = {}
                    project_prepared(players, team_raw, season=season, week=week, team=team, opponent=opponent, fallback=fallback,
                                     phase8=True, shadow_sink=sink)
                except Exception as exc:
                    fails.append((game_id, team, str(exc)[:120])); continue
                got = actual.set_index("player_id")
                frame = players[[c for c in KEEP if c in players]].copy()
                frame["player_id"] = frame.player_id.astype(str)
                for pid in frame.player_id:
                    d = sink[pid]
                    i = frame.index[frame.player_id.eq(pid)][0]
                    frame.loc[i, ["p_any", "p_two", "x_rush", "x_rec"]] = [np.mean(d["anytime_td"] >= 1), np.mean(d["anytime_td"] >= 2), d["rushing_tds"].mean(), d["receiving_tds"].mean()]
                    played = pid in got.index
                    frame.loc[i, ["played", "a_rush", "a_rec", "a_snap"]] = [played, got.rushing_tds.get(pid, 0) if played else 0, got.receiving_tds.get(pid, 0) if played else 0, got.snap_share.get(pid, 0) if played else 0]
                frame["season"], frame["week"], frame["team"], frame["game_id"] = season, week, team, game_id
                rows.append(frame)
                teams_out.append(dict(season=season, week=week, team=team, game_id=game_id,
                    sim_pass_td=team_raw.passing_tds.mean(), sim_rush_td=team_raw.rushing_tds.mean(), sim_points=team_raw.points.mean() if "points" in team_raw else np.nan,
                    act_pass_td=actual.passing_tds.sum(), act_rush_td=actual.rushing_tds.sum(), act_points=fixture[side + "_score"]))
        print(season, week, f"{time.perf_counter()-tick:.1f}s", flush=True)
p = pd.concat(rows, ignore_index=True)
p.to_parquet(OUT + "_players.parquet")
pd.DataFrame(teams_out).to_parquet(OUT + "_teams.parquet")
print("failures", len(fails), fails[:5])

p = p[~p.is_out & (p.a_snap > 0)].copy()
p["hit"] = (p.a_rush + p.a_rec) >= 1
p["bin"] = pd.cut(p.p_any, [0, .05, .10, .20, .30, .40, .50, .60, 1], right=False)
table = p.groupby("bin", observed=True).agg(players=("hit", "size"), model=("p_any", "mean"), actual=("hit", "mean"))
print((table * [1, 100, 100]).round(1).to_string())
top = p.sort_values("p_any", ascending=False).groupby(["season", "week"]).head(40)
print("Top 40 a week: model %.1f%%, actual %.1f%%. Brier %.5f" % (100 * top.p_any.mean(), 100 * top.hit.mean(), ((p.p_any - p.hit) ** 2).mean()))
roles = p.groupby("role").agg(model=("p_any", "mean"), actual=("hit", "mean"))
print((roles * 100).round(1).T.to_string())
