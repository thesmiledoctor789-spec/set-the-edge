"""Descriptive, trade-confirmed cohort. No inference changes or ledger writes.

New-team games count team opportunities, including zero participation. Missing
snap records remain unknown. Steady state is games 4–8, a retrospective outcome,
not an inference input. Route proxy = snap share, NOT measured routes.
"""
from pathlib import Path
import numpy as np
import pandas as pd
from src.data_loader import load_dataset

OUT = Path("generated-artifacts/trade-research")
ALIASES = {"OAK": "LV", "SD": "LAC", "STL": "LA", "LAR": "LA", "JAC": "JAX"}


def read(kind, year):
    return load_dataset(kind, year).to_pandas()


def run():
    OUT.mkdir(parents=True, exist_ok=True)
    trades = pd.read_csv("generated-artifacts/trades-source.csv").dropna(subset=["pfr_id"])
    # Picks can carry the eventual draftee's ID/name. They are NOT traded players.
    trades = trades.loc[trades.pick_season.isna() & trades.pick_round.isna()]
    rows, coverage = [], []
    for year in range(2016, 2026):
        schedule = read("schedules", year)
        schedule = schedule.loc[schedule.game_type.eq("REG")].copy()
        schedule["gameday"] = pd.to_datetime(schedule.gameday)
        tx = trades.loc[trades.season.eq(year)].copy()
        tx["date"] = pd.to_datetime(tx.trade_date)
        tx = tx.loc[tx.date.between(schedule.gameday.min(), schedule.gameday.max())]
        if tx.empty:
            continue
        stats, roster, snaps = read("player_stats", year), read("rosters", year), read("snap_counts", year)
        stats = stats.loc[stats.season_type.eq("REG")].copy()
        for frame in (stats, roster, snaps):
            frame["team"] = frame.team.replace(ALIASES)
        totals = stats.groupby(["week", "team"])[["targets", "carries"]].sum()
        ids = roster.dropna(subset=["pfr_id", "gsis_id"]).drop_duplicates("pfr_id").set_index("pfr_id")
        for t in tx.itertuples():
            if t.pfr_id not in ids.index:
                coverage.append(dict(year=year, player=t.pfr_name, reason="No roster ID"))
                continue
            identity = ids.loc[t.pfr_id]
            pos = identity.position
            if pos not in ("WR", "TE", "RB", "QB"):
                continue
            old, new = ALIASES.get(t.gave, t.gave), ALIASES.get(t.received, t.received)
            own = stats.loc[stats.player_id.eq(identity.gsis_id)]
            games = schedule.loc[(schedule.home_team.replace(ALIASES).eq(new) |
                                  schedule.away_team.replace(ALIASES).eq(new)) &
                                 schedule.gameday.gt(t.date)].sort_values("gameday").head(8)
            preweeks = schedule.loc[(schedule.home_team.replace(ALIASES).eq(old) |
                                     schedule.away_team.replace(ALIASES).eq(old)) &
                                    schedule.gameday.lt(t.date)].sort_values("gameday").tail(4)
            # Cross-check the trade's direction against actual team participation.
            # A trade without observable play on both sides is censored, not a
            # zero-usage ramp example (e.g. suspended Calvin Ridley).
            if (not own.loc[own.team.eq(old) & own.week.isin(preweeks.week), ["targets", "carries", "attempts"]].sum().sum()
                    or not own.loc[own.team.eq(new) & own.week.isin(games.week), ["targets", "carries", "attempts"]].sum().sum()):
                coverage.append(dict(year=year, player=t.pfr_name,
                                     reason="No observed pre/post opportunities; censored or direction conflict"))
                continue

            def observation(week, team):
                p = own.loc[own.week.eq(week) & own.team.eq(team)]
                snap = snaps.loc[snaps.pfr_player_id.eq(t.pfr_id) & snaps.week.eq(week) & snaps.team.eq(team)]
                total = totals.loc[(week, team)] if (week, team) in totals.index else None
                result = {"snap_share": float(snap.offense_pct.iloc[0]) if len(snap) else np.nan}
                result["route_proxy"] = result["snap_share"]
                for metric, count in (("target_share", "targets"), ("carry_share", "carries")):
                    result[metric] = (float(p[count].sum()) / total[count]
                                      if total is not None and total[count] > 0 else np.nan)
                return result

            before = pd.DataFrame([observation(w, old) for w in preweeks.week])
            after = pd.DataFrame([observation(w, new) for w in games.week])
            if before.empty or after.empty:
                coverage.append(dict(year=year, player=t.pfr_name, reason="No pre/post team games"))
                continue
            pre = before.median()
            steady = after.iloc[3:8].median() if len(after) >= 6 else pd.Series(dtype=float)
            role = "lead" if pre.get("target_share", 0) >= .20 or (
                pos == "RB" and pre.get("carry_share", 0) >= .40) else "depth"
            for i, values in after.head(3).iterrows():
                for metric, value in values.items():
                    for baseline, base in (("pre_trade", pre.get(metric)), ("steady_games_4_8", steady.get(metric))):
                        rows.append(dict(season=year, player=t.pfr_name, position=pos, role=role,
                                         old_team=old, new_team=new, trade_date=t.trade_date,
                                         game=i+1, metric=metric, baseline=baseline, share=value,
                                         baseline_share=base, ratio=value/base if pd.notna(base) and base > 0 else np.nan))
        print(year, "processed", flush=True)
    data = pd.DataFrame(rows)
    data.to_csv(OUT / "observations.csv", index=False)
    pd.DataFrame(coverage).to_csv(OUT / "coverage-gaps.csv", index=False)
    summary = data.groupby(["position", "role", "game", "metric", "baseline"]).agg(
        n=("ratio", "count"), median_ratio=("ratio", "median"),
        p25=("ratio", lambda s: s.quantile(.25)), p75=("ratio", lambda s: s.quantile(.75)),
        median_share=("share", "median")).reset_index()
    summary.to_csv(OUT / "summary.csv", index=False)
    import json
    from src.trade_ramp import fit
    policy = fit(data)
    Path("src/trade_ramp_policy.json").write_text(json.dumps(policy, indent=2) + "\n")
    pd.DataFrame([dict(group=group, metric=metric, **values)
                  for group, metrics in policy.items() for metric, values in metrics.items()]
                 ).to_csv(OUT / "ramp-policy.csv", index=False)
    print(summary.to_string(index=False))


if __name__ == "__main__":
    run()
