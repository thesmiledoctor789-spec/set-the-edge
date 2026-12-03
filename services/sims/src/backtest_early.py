"""Early-line evaluation from saved historical odds; never makes paid requests."""

import argparse
import json
from time import perf_counter

import numpy as np
import pandas as pd

from src import config
from src.early_metrics import evaluate_early
from src.features import build_features
from src.game_model import walk_forward
from src.historical_backfill import historical_plan, successful_pulls
from src.odds import load_snapshots, read_pulls
from src.odds_history import summarize_odds
from src.prediction_log import kickoff_time
from src.qb_cache import precompute_qb_ratings
from src.ratings_cache import load_schedules, precompute_ratings


def fair_snapshot_features(features):
    """Kickoff observations are not Tuesday/Friday weather forecasts."""
    result = features.copy()
    result["temperature"] = np.nan
    result["wind"] = np.nan
    retractable = result["roof"].isin(["open", "closed"])
    result.loc[retractable, "roof"] = "retractable_unspecified"
    result.loc[retractable, "dome"] = np.nan
    return result


def historical_lines(schedules, history, pulls, *, now=None):
    plan = historical_plan(schedules, now=now)
    successes = successful_pulls(pulls)
    rows = []
    for request in plan.itertuples(index=False):
        games = schedules.loc[
            schedules["game_type"].eq("REG") & schedules["season"].eq(request.season)
            & schedules["week"].eq(request.week)
        ]
        pull = successes.get(request.requested_timestamp)
        subset = history.loc[history["pull_id"].eq(pull["pull_id"])] if pull else history.iloc[:0]
        quotes = summarize_odds(subset, games, as_of=pd.Timestamp(request.requested_timestamp)).set_index("game_id")
        for game in games.itertuples(index=False):
            kickoff = kickoff_time(game)
            pregame = kickoff is not None and kickoff > pd.Timestamp(request.requested_timestamp)
            quote = quotes.loc[game.game_id]
            spread, total = quote["consensus_spread"], quote["consensus_total"]
            if not pregame:
                spread = total = np.nan  # Including Thursday games at Friday noon.
            rows.append({
                "game_id": game.game_id, "snapshot": request.snapshot,
                "season": int(game.season), "week": int(game.week),
                "requested_timestamp": request.requested_timestamp,
                "fair_information": bool(request.fair_information),
                "unsafe_prior_games": request.unsafe_prior_games, "pregame": pregame,
                "snapshot_saved": pull is not None,
                "snapshot_status": ("already_started" if not pregame else
                                    "pending" if pull is None else "available" if
                                    np.isfinite([spread, total]).any() else "no_matched_quote"),
                "snapshot_spread": spread, "snapshot_total": total,
                "spread_pull_timestamp": quote["spread_pull_timestamp"],
                "total_pull_timestamp": quote["total_pull_timestamp"],
            })
    return pd.DataFrame(rows)


def coverage_summary(lines):
    rows = []
    for (season, snapshot), group in lines.groupby(["season", "snapshot"]):
        weeks = group.drop_duplicates("week")
        rows.append({
            "season": season, "snapshot": snapshot, "planned_weeks": len(weeks),
            "saved_weeks": int(weeks["snapshot_saved"].sum()),
            "pending_weeks": int((~weeks["snapshot_saved"]).sum()),
            "scheduled_games": len(group), "started_before_snapshot": int((~group["pregame"]).sum()),
            "unsafe_prior_week_games": int((~group["fair_information"]).sum()),
            "spread_quotes": int(group["snapshot_spread"].notna().sum()),
            "total_quotes": int(group["snapshot_total"].notna().sum()),
        })
    return pd.DataFrame(rows)


def historical_unmatched_report(history, pulls, schedules):
    columns = [
        "season", "week", "snapshot", "requested_timestamp", "pull_timestamp",
        "pull_id", "event_id", "home_team", "away_team", "commence_time",
        "books", "book_quote_rows", "target_week_candidate", "reason",
    ]
    if history.empty:
        return pd.DataFrame(columns=columns)
    lookup = {row["pull_id"]: row for row in pulls}
    rows = []
    for (pull_id, event_id), group in history.loc[history["game_id"].isna()].groupby(["pull_id", "event_id"]):
        metadata = lookup.get(pull_id, {})
        quote = group.iloc[0]
        candidates = schedules.loc[
            schedules["game_type"].eq("REG") & schedules["season"].eq(metadata.get("season"))
            & schedules["week"].eq(metadata.get("week"))
            & schedules["home_team"].eq(quote["home_team"]) & schedules["away_team"].eq(quote["away_team"])
        ]
        rows.append({
            **{key: metadata.get(key) for key in ("season", "week", "snapshot", "requested_timestamp")},
            **{key: quote[key] for key in ("pull_timestamp", "home_team", "away_team", "commence_time")},
            "pull_id": pull_id, "event_id": event_id, "books": "|".join(sorted(group["book"].unique())),
            "book_quote_rows": len(group),
            "target_week_candidate": "|".join(candidates["game_id"].tolist()),
            "reason": ("target_week_team_pair_but_time_mismatch" if not candidates.empty
                       else "outside_target_week_or_no_scheduled_team_pair"),
        })
    return pd.DataFrame(rows, columns=columns)


def run_early_backtest(schedules, *, output_dir=None):
    started = perf_counter()
    output_dir = output_dir or config.PROCESSED_DIR
    output_dir.mkdir(parents=True, exist_ok=True)
    ratings = precompute_ratings(schedules)
    qbs = precompute_qb_ratings(schedules)
    predictions = []
    for mode in ("pre_week", "actual_starter"):
        features = fair_snapshot_features(build_features(schedules, ratings, qbs, qb_mode=mode))
        projected = walk_forward(features, list(range(2020, config.CURRENT_SEASON + 1)), include_qb=True)
        projected["qb_mode"] = mode
        predictions.append(projected)
    predictions = pd.concat(predictions, ignore_index=True)
    predictions = predictions.rename(columns={"spread_line": "closing_spread", "total_line": "closing_total"})
    predictions.to_csv(output_dir / "early_model_predictions.csv", index=False)
    history = load_snapshots(config.HISTORICAL_SNAPSHOTS_PATH)
    pulls = read_pulls(config.HISTORICAL_PULLS_PATH)
    historical_unmatched_report(history, pulls, schedules).to_csv(
        output_dir / "historical_unmatched.csv", index=False,
    )
    lines = historical_lines(schedules, history, pulls)
    lines.to_csv(output_dir / "historical_game_lines.csv", index=False)
    coverage = coverage_summary(lines)
    coverage.to_csv(output_dir / "backtest_early_coverage.csv", index=False)
    data = predictions.merge(
        lines.drop(columns=["season", "week"]), on="game_id", validate="many_to_many",
    )
    if data.duplicated(["game_id", "qb_mode", "snapshot"]).any():
        raise ValueError("Historical evaluation has duplicate game/mode/snapshot rows.")
    data.to_csv(output_dir / "backtest_early_games.csv", index=False)
    gaps = lines.loc[
        lines["snapshot_spread"].isna() | lines["snapshot_total"].isna()
        | ~lines["fair_information"] | ~lines["pregame"]
    ]
    gaps.to_csv(output_dir / "backtest_early_gaps.csv", index=False)
    mae, records, movement, clv = evaluate_early(data)
    for frame, name in ((mae, "early_mae"), (records, "early_records"),
                        (movement, "line_movement"), (clv, "simulated_clv")):
        frame.to_csv(output_dir / f"{name}.csv", index=False)
    report = {
        "seconds": perf_counter() - started, "historical_quote_rows": len(history),
        "saved_snapshots": len(successful_pulls(pulls)), "available_predictions": len(predictions),
        "evaluated_early_games_per_mode": data.loc[
            data["snapshot"].eq("EARLY") & data["fair_information"] & data["snapshot_spread"].notna()
        ].groupby("qb_mode").size().to_dict(),
        "evaluation_is_partial": bool(coverage["pending_weeks"].sum()),
        "weather_policy": "No kickoff temperature/wind or realized retractable-roof status in either mode.",
        "actual_starter_mode": "Hindsight/oracle comparison; not an implementable Tuesday starter forecast.",
        "inference": "Unadjusted game-level tests, not causal or independent evidence across tests.",
    }
    (output_dir / "backtest_early_run.json").write_text(json.dumps(report, indent=2) + "\n")
    print("\nHISTORICAL SNAPSHOT COVERAGE")
    print(coverage.to_string(index=False))
    print("\nEARLY-LINE MAE: ALL SEASONS AND HEADLINE HOLDOUT")
    print(mae.loc[mae["snapshot"].eq("EARLY")].to_string(index=False, float_format=lambda x: f"{x:.4f}", na_rep="N/A"))
    for title, frame in (
        ("HEADLINE EARLY ATS/O/U RECORDS", records),
        ("HEADLINE LINE-MOVEMENT TESTS", movement),
        ("HEADLINE SIMULATED CLV (STRICT > THRESHOLD)", clv),
    ):
        print("\n" + title)
        print(frame.loc[frame["scope"].eq("headline_holdout")].to_string(
            index=False, float_format=lambda x: f"{x:.5f}", na_rep="N/A",
        ))
    print("\nActual-starter mode is an oracle comparison, not a fair Tuesday strategy.")
    if history.empty:
        print("DATA GAP: no historical odds have been saved; all early-line statistics are N/A, not fabricated.")
    print("Run details: " + json.dumps(report))
    return mae, records, movement, clv


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    run_early_backtest(load_schedules())


if __name__ == "__main__":
    main()
