"""Fill only grading fields and report logged outcomes/CLV: python -m src.grade_log."""

from datetime import datetime, timezone

import numpy as np
import pandas as pd

from src import config
from src.data_loader import load_dataset
from src.market_diagnostic import wilson_interval
from src.prediction_log import FORECAST_FIELDS, LOG_FIELDS, kickoff_time, log_lock, read_log_rows, write_log_rows


def _number(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return float("nan")


def _outcome(model, market, actual):
    if not np.isfinite([model, market, actual]).all():
        return ""
    edge = model - market
    if abs(edge) <= config.OUTCOME_TOLERANCE:
        return "N"
    performance = np.sign(edge) * (actual - market)
    return "P" if abs(performance) <= config.OUTCOME_TOLERANCE else ("W" if performance > 0 else "L")


def grade_predictions(schedules: pd.DataFrame, *, path=None, odds_history=None) -> pd.DataFrame:
    from src.odds import load_snapshots
    from src.odds_history import closing_lines
    odds_history = load_snapshots() if odds_history is None else odds_history
    path = path or config.PREDICTIONS_LOG_PATH
    lookup = {row.game_id: row for row in schedules.itertuples(index=False)}
    with log_lock(path):
        if not path.exists():
            return pd.DataFrame(columns=LOG_FIELDS)
        rows, _ = read_log_rows(path)
        before = [{key: row[key] for key in FORECAST_FIELDS} for row in rows]
        for row in rows:
            game = lookup.get(row["game_id"])
            if game is None or pd.isna(game.home_score) or pd.isna(game.away_score):
                continue
            margin, total = float(game.home_score - game.away_score), float(game.home_score + game.away_score)
            closing = closing_lines(odds_history, game)
            final_spread = closing["spread"] if np.isfinite(closing["spread"]) else game.spread_line
            final_total = closing["total"] if np.isfinite(closing["total"]) else game.total_line
            row.update({
                "graded_at": datetime.now(timezone.utc).isoformat(),
                "actual_home_score": game.home_score, "actual_away_score": game.away_score,
                "actual_margin": margin, "actual_total": total,
                "final_spread_line": final_spread if pd.notna(final_spread) else "",
                "final_total_line": final_total if pd.notna(final_total) else "",
                "final_spread_source": "odds_snapshot" if np.isfinite(closing["spread"]) else "nflverse",
                "final_total_source": "odds_snapshot" if np.isfinite(closing["total"]) else "nflverse",
                "final_spread_pull_timestamp": closing["spread_timestamp"],
                "final_total_pull_timestamp": closing["total_timestamp"],
            })
            for prefix, model, market, actual, final in (
                ("ats", "model_margin", "market_spread", margin, final_spread),
                ("ou", "model_total", "market_total", total, final_total),
            ):
                predicted, logged = _number(row[model]), _number(row[market])
                row[f"{prefix}_result"] = _outcome(predicted, logged, actual)
                clv_key = "spread_clv" if prefix == "ats" else "total_clv"
                if np.isfinite([predicted, logged, final]).all() and abs(predicted - logged) > config.OUTCOME_TOLERANCE:
                    row[clv_key] = float(np.sign(predicted - logged) * (final - logged))
                else:
                    row[clv_key] = ""
        if before != [{key: row[key] for key in FORECAST_FIELDS} for row in rows]:
            raise AssertionError("Grading must never change original forecast fields.")
        write_log_rows(path, rows)
    result = pd.DataFrame(rows, columns=LOG_FIELDS)
    # Use final schedule timing for record selection after a reschedule, without
    # rewriting the immutable kickoff timestamp recorded with the forecast.
    def grading_kickoff(game_id):
        game = lookup.get(game_id)
        if game is None:
            return None
        kickoff = kickoff_time(game)
        return kickoff.isoformat() if kickoff else ""
    result["grading_kickoff_utc"] = result["game_id"].map(grading_kickoff)
    return result


def print_logged_record(log: pd.DataFrame) -> None:
    """All row-level grades remain; official accounting is one first row/game."""
    if log.empty:
        print("No logged predictions.")
        return
    print(f"Logged rows retained: {len(log)} across {log['game_id'].nunique()} unique games.")
    official, latest = select_bet_records(log)
    print("\nOFFICIAL BET RECORD - FIRST LOGGED ROW PER GAME")
    _print_record(official)
    print("\nSEPARATE COMPARISON - LAST PRE-KICKOFF ROW PER GAME (NOT ADDITIONAL BETS)")
    _print_record(latest)


def select_bet_records(log):
    # Append order, not a new backdated timestamp, determines the official bet.
    log = log.copy()
    timestamp = pd.to_datetime(log["run_timestamp"], utc=True, format="mixed", errors="coerce")
    timing = log["kickoff_utc"]
    if "grading_kickoff_utc" in log:
        timing = log["grading_kickoff_utc"].where(log["grading_kickoff_utc"].notna(), timing)
    kickoff = pd.to_datetime(timing, utc=True, format="mixed", errors="coerce")
    valid = timestamp.notna() & kickoff.notna() & timestamp.lt(kickoff)
    valid &= log["prospective"].astype(str).str.lower().eq("true")
    log["prospective"] = valid
    official = log.drop_duplicates("game_id", keep="first").copy()
    latest = log.loc[valid].assign(_timestamp=timestamp.loc[valid])
    latest = latest.sort_values("_timestamp", kind="stable").drop_duplicates("game_id", keep="last")
    return official, latest.drop(columns="_timestamp")


def _print_record(log: pd.DataFrame) -> None:
    if log.empty:
        print("No logged predictions.")
        return
    prospective = log["prospective"].astype(str).str.lower().eq("true")
    graded = log["actual_margin"].astype(str).ne("") & log["actual_margin"].notna()
    print(f"Logged rows: {len(log)} across {log['game_id'].nunique()} unique games.")
    print(
        f"Prospective graded rows: {int((prospective & graded).sum())}; "
        f"pending: {int((prospective & ~graded).sum())}; "
        f"retrospective/unknown-time rows excluded: {int((~prospective).sum())}."
    )
    for prefix, name, clv_field in (("ats", "ATS", "spread_clv"), ("ou", "O/U", "total_clv")):
        data = log.loc[prospective & graded]
        outcomes = data[f"{prefix}_result"]
        w, l, p, no_pick = (int(outcomes.eq(value).sum()) for value in ("W", "L", "P", "N"))
        low, high = wilson_interval(w, l)
        percentage = f"{100 * w / (w + l):.2f}%" if w + l else "N/A"
        interval = f"[{low:.2f}, {high:.2f}]" if w + l else "N/A"
        print(f"{name}: {w}-{l}-{p}, win {percentage}, Wilson 95% {interval}, no-picks {no_pick}.")
        clv = pd.to_numeric(data[clv_field], errors="coerce")
        selected = clv.dropna()
        if not selected.empty:
            toward_all = int(selected.gt(config.OUTCOME_TOLERANCE).sum())
            print(f"{name} CLV: mean signed CLV {selected.mean():.3f} points across {len(selected)} selected rows "
                  f"(unchanged included); toward model {toward_all}/{len(selected)} "
                  f"({100 * toward_all / len(selected):.2f}%).")
        changed = clv.loc[clv.notna() & clv.abs().gt(config.OUTCOME_TOLERANCE)]
        if changed.empty:
            print(f"{name} CLV: no completed selected logs with a changed final line.")
        else:
            toward = int(changed.gt(0).sum())
            print(
                f"{name} CLV: line moved toward model on {toward}/{len(changed)} "
                f"changed-line rows ({100 * toward / len(changed):.2f}%); "
                f"changed-line-only mean signed CLV {changed.mean():.3f} points."
            )
    print("One selected row per game; first and last views must not be combined.")


def main() -> None:
    path = config.PREDICTIONS_LOG_PATH
    if not path.exists() or path.stat().st_size == 0:
        print("No logged predictions yet. Run python run_weekly.py first.")
        return
    with log_lock(path):
        seasons = pd.read_csv(path)["season"].dropna().astype(int).unique()
    if len(seasons) == 0:
        print("No logged predictions.")
        return
    schedules = pd.concat([
        load_dataset("schedules", int(season), refresh_current=True).to_pandas()
        for season in seasons
    ], ignore_index=True)
    print_logged_record(grade_predictions(schedules))


if __name__ == "__main__":
    main()
