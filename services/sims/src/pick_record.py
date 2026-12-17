"""Read-only official pick grading: python -m src.pick_record [--season 2026]."""

import argparse

import numpy as np
import pandas as pd

from src import config
from src.data_loader import load_dataset
from src.odds import load_snapshots
from src.odds_history import closing_lines
from src.picks import read_picks
from src.prediction_log import kickoff_time
from src.ratings_cache import current_week


def outcome(side, actual, line):
    if not side:
        return "N"
    if not np.isfinite([actual, line]).all():
        return ""
    difference = side * (actual - line)
    return "P" if abs(difference) <= config.OUTCOME_TOLERANCE else "W" if difference > 0 else "L"


def grade_picks(picks, schedules, history):
    lookup = {g.game_id: g for g in schedules.itertuples(index=False)}
    graded = []
    for pick in picks:
        row = dict(pick)
        row["season"], row["week"] = int(pick["season"]), int(pick["week"])
        row.update(ats_result="", ou_result="", final_ats_result="", final_ou_result="",
                   final_spread=np.nan, final_total=np.nan,
                   final_spread_source="missing", final_total_source="missing", status="pending")
        game = lookup.get(pick["game_id"])
        if game is None:
            row["status"] = "schedule_missing"
        else:
            kickoff = kickoff_time(game)
            # Final schedule timing catches any game moved earlier after lock.
            if kickoff is None or pd.Timestamp(pick["locked_at"]) >= pd.Timestamp(kickoff):
                row["status"] = "invalid_lock_timing"
            elif pd.notna(game.home_score) and pd.notna(game.away_score):
                row["status"] = "graded"
                margin, total = float(game.home_score - game.away_score), float(game.home_score + game.away_score)
                ats_side = (1 if pick["ats_pick_team"] == game.home_team else -1) if pick["ats_pick_team"] else 0
                ou_side = {"Over": 1, "Under": -1, "": 0}[pick["ou_direction"]]
                row["ats_result"] = outcome(ats_side, margin, float(pick["consensus_spread"]))
                row["ou_result"] = outcome(ou_side, total, float(pick["consensus_total"]))
                closing = closing_lines(history, game)
                for market, field in (("spread", "spread_line"), ("total", "total_line")):
                    value = getattr(game, field, np.nan)
                    if pd.notna(value) and np.isfinite(float(value)):
                        row[f"final_{market}"], row[f"final_{market}_source"] = float(value), "nflverse_close"
                    elif np.isfinite(closing[market]):
                        row[f"final_{market}"] = closing[market]
                        row[f"final_{market}_source"] = "last_saved_pre_kickoff"
                    row[f"final_{market}_timestamp"] = closing[f"{market}_timestamp"] if row[f"final_{market}_source"] == "last_saved_pre_kickoff" else ""
                # Keep the LOCKED side; never select a new side at the final line.
                row["final_ats_result"] = outcome(ats_side, margin, row["final_spread"])
                row["final_ou_result"] = outcome(ou_side, total, row["final_total"])
        graded.append(row)
    return pd.DataFrame(graded)


def _record(values):
    return f"{values.eq('W').sum()}-{values.eq('L').sum()}-{values.eq('P').sum()}"


def record_table(graded):
    rows = []
    for season, data in graded.groupby("season", sort=True):
        groups = [(f"week {int(w)}", g) for w, g in data.groupby("week", sort=True)]
        groups.append(("season-to-date", data))
        for label, group in groups:
            for market, prefix in (("ATS", "ats"), ("O/U", "ou")):
                rows.append(dict(season=int(season), period=label, market=market, picks=len(group),
                                 w_l_p=_record(group[f"{prefix}_result"]),
                                 final_line_w_l_p=_record(group[f"final_{prefix}_result"]),
                                 pending=int(group.status.eq("pending").sum()),
                                 excluded=int((~group.status.isin(["pending", "graded"])).sum()),
                                 no_picks=int(group[f"{prefix}_result"].eq("N").sum()),
                                 missing_final_line=int((group.status.eq("graded") & group[f"final_{prefix}_result"].eq("")).sum())))
    return pd.DataFrame(rows)


def edge_table(graded):
    rows = []
    for season, data in graded.groupby("season", sort=True):
        for prefix in ("ats", "ou"):
            edge = pd.to_numeric(data[f"{prefix}_edge"]).abs()
            buckets = pd.cut(edge, [0, 1, 2, 3, np.inf], right=False, labels=["0-1", "1-2", "2-3", "3+"])
            for bucket in ["0-1", "1-2", "2-3", "3+"]:
                selected = data.loc[buckets.eq(bucket)]
                rows.append(dict(season=int(season), market=prefix.upper(), edge=bucket,
                                 picks=len(selected), w_l_p=_record(selected[f"{prefix}_result"]),
                                 final_line_w_l_p=_record(selected[f"final_{prefix}_result"]),
                                 pending=int(selected.status.eq("pending").sum()),
                                 no_picks=int(selected[f"{prefix}_result"].eq("N").sum())))
    return pd.DataFrame(rows)


def version_record_table(graded):
    outputs = []
    versions = graded.get("model_version", pd.Series("", index=graded.index)).fillna("").replace("", "legacy-unversioned")
    for version, group in graded.groupby(versions, sort=True):
        table = record_table(group)
        table.insert(0, "model_version", version)
        outputs.append(table)
    return pd.concat(outputs, ignore_index=True) if outputs else pd.DataFrame()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    parser.add_argument("--by-model-version", action="store_true")
    args = parser.parse_args(argv)
    schedules = load_dataset("schedules", args.season, refresh_current=True).to_pandas()
    picks = [p for p in read_picks() if int(p["season"]) == args.season]
    if args.season == config.CURRENT_SEASON:
        week = current_week(schedules)
        if args.season == 2026:
            week = max(week, 8)
        slate = schedules.loc[
            schedules.week.eq(week) & schedules.game_type.eq("REG")
            & schedules.home_score.isna() & schedules.away_score.isna()
        ].copy()
        locked_ids = {p["game_id"] for p in picks}
        now = pd.Timestamp.now(tz="UTC")
        pending = []
        for game in slate.itertuples(index=False):
            if game.game_id in locked_ids:
                continue
            kickoff = kickoff_time(game)
            if kickoff is not None and pd.Timestamp(kickoff) <= now:
                continue
            pending.append(game)
        print(f"\nPENDING LOCK - {args.season} week {week}")
        if pending:
            print(pd.DataFrame([{
                "game_id": g.game_id, "matchup": f"{g.away_team} @ {g.home_team}",
                "status": "pending lock",
                "kickoff_utc": kickoff_time(g).isoformat() if kickoff_time(g) else "UNKNOWN (cannot lock)",
            } for g in pending]).to_string(index=False))
        else:
            print("No unlocked, not-started games in the current week.")
    if not picks:
        print(f"No official picks for {args.season}. Record starts at 2026 week 8; no history backfilled.")
        return 0
    graded = grade_picks(picks, schedules, load_snapshots())
    print("OFFICIAL LOCKED PICKS - W-L-P; final-line comparison keeps the original picked side")
    print(record_table(graded).to_string(index=False))
    if not graded.empty:
        print("\nRECORD BY MODEL VERSION (blank historical versions remain legacy-unversioned)")
        print(version_record_table(graded).to_string(index=False))
    print("\nABSOLUTE EDGE AT LOCK - [0,1), [1,2), [2,3), [3,+inf)")
    print(edge_table(graded).to_string(index=False))
    print("\nFINAL LINE PROVENANCE: nflverse near-close when available; otherwise latest saved strictly pre-kickoff quote.")
    for market in ("spread", "total"):
        print(market + ": " + str(graded[f"final_{market}_source"].value_counts().to_dict()))
    print("Official picks and the existing prediction log were not modified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
