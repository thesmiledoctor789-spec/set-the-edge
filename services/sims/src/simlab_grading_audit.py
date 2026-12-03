"""Pure regrade comparison for an exported read-only evidence snapshot."""
import pandas as pd

from src.simlab_record import grade_record, graded_text, record_summary


def compare(schedules, picks, observations, history):
    before = grade_record(schedules, picks, observations, history, closing_lines=False)
    after = grade_record(schedules, picks, observations, history)
    old = {} if before.empty else before.set_index("game_id").to_dict("index")
    rows = []
    for record in after.to_dict("records"):
        if record["tier"] != "Unlocked":
            continue
        previous = old[record["game_id"]]
        rows.append({
            "Game": record["away_team"]+" @ "+record["home_team"],
            "Old Graded Picks": graded_text(previous).removeprefix("Graded: ") or "Pending",
            "New Graded Picks": graded_text(record).removeprefix("Graded: ") or "Pending",
            "Simulation Time": record["sim_timestamp"],
            "Spread Line Time": record["spread_timestamp"],
            "Total Line Time": record["total_timestamp"],
            "Sim-Time Fallback": bool(record["spread_fallback"] or record["total_fallback"]),
        })
    return pd.DataFrame(rows), after


def tier_table(records):
    rows = []
    for tier in ("Locked", "Unlocked", "Retro"):
        data = records.loc[records.tier.eq(tier)] if not records.empty else records
        table = record_summary(data)
        table["Group"] = tier
        rows.append(table)
    rows.append(record_summary(records))
    return pd.concat(rows, ignore_index=True)
