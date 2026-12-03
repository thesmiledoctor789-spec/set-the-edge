"""Private API prop snapshots; immutable evidence, manual precedence on read."""
from collections import defaultdict

from psycopg.types.json import Jsonb
from src import simlab_store as db
from src.shadow_picks import implied


def snapshots(rows):
    """Keep each book plus paired consensus and best available at each line.

    Consensus uses one real paired book nearest median implied Over price;
    best prices retain each side's real source book. Never synthesize an Under.
    """
    groups = defaultdict(list)
    for row in rows:
        groups[(row["player_id"], row["stat"], row["line"])].append(row)
    result = []
    for group in groups.values():
        result.extend(dict(r, quote_type="Book") for r in group)
        ordered = sorted(group, key=lambda r: implied(r["over_price"]))
        consensus = ordered[(len(ordered)-1)//2]
        result.append(dict(consensus, book="Consensus", quote_type="Consensus",
                           contributing_books=[r["book"] for r in group], consensus_book=consensus["book"]))
        over = min(group, key=lambda r: implied(r["over_price"]))
        unders = [r for r in group if r.get("under_price") is not None]
        under = min(unders, key=lambda r: implied(r["under_price"])) if unders else None
        result.append(dict(over, book="Best available", quote_type="Best available",
                           under_price=under["under_price"] if under else None,
                           over_book=over["book"], under_book=under["book"] if under else None))
    return result


def capture(conn, game_id, rows, pull_id, *, run_id=None):
    from src.shadow_store import validate_prop
    run = conn.execute(
        "SELECT * FROM ledger_shadow_runs WHERE game_id=%s AND (%s::bigint IS NULL OR id=%s) "
        "AND kickoff_at>clock_timestamp() ORDER BY recorded_at DESC,id DESC LIMIT 1",
        (game_id, run_id, run_id)).fetchone()
    if not run:
        return 0  # Never manufacture/backfill a Final just to attach quotes.
    count = 0
    for index, row in enumerate(snapshots(rows)):
        clean = validate_prop(run, dict(row, source="API"))
        clean.update(source="API", quote_type=row["quote_type"], quoted_at=row.get("quoted_at"),
                     pull_id=pull_id, stage_run_id=run["id"])
        for key in ("contributing_books", "consensus_book", "over_book", "under_book"):
            if key in row:
                clean[key] = row[key]
        inserted = conn.execute(
            "INSERT INTO ledger_shadow_props(run_id,game_id,kickoff_at,entry_key,payload) "
            "VALUES(%s,%s,%s,%s,%s) ON CONFLICT(entry_key) DO NOTHING RETURNING id",
            (run["id"], game_id, run["kickoff_at"], f"api:{pull_id}:{index}", Jsonb(db.safe_json(clean)))).fetchone()
        count += bool(inserted)
    return count


def effective(rows):
    """Latest quote per player/stat/book, with manual override before kickoff.

    Raw evidence stays append-only. Manual wins over API even if API is newer.
    """
    selected = {}
    for row in rows:
        data = row["payload"]
        key = (row["game_id"], data["player_id"], data["stat"], data["book"].casefold())
        prior = selected.get(key)
        rank = (data.get("source", "Manual") != "API", row["entered_at"], row["id"])
        if prior is None or rank > prior[0]:
            selected[key] = (rank, row)
    return [item[1] for item in selected.values()]
