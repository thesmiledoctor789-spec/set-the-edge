"""Cost-gated, resumable whole-board historical pulls; no implicit paid requests."""

import argparse
import os
from datetime import datetime, timedelta, timezone
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

import pandas as pd

from src import config
from src.odds import (
    ODDS_COLUMNS, OddsError, _fetch, _record_pull, _remaining,
    load_snapshots, normalize_events, read_pulls, utc_now,
)
from src.prediction_log import kickoff_time, log_lock


def historical_plan(schedules, *, now=None):
    now = now or utc_now()
    eastern = ZoneInfo("America/New_York")
    coverage = pd.Timestamp(config.HISTORICAL_COVERAGE_START)
    regular = schedules.loc[schedules["game_type"].eq("REG")].copy()
    rows = []
    for (season, week), group in regular.groupby(["season", "week"], sort=True):
        starts = [kickoff_time(game) for game in group.itertuples(index=False)]
        starts = [start for start in starts if start is not None]
        if not starts:
            continue
        first = min(starts)
        local = first.astimezone(eastern)
        monday = local.date() - timedelta(days=local.weekday())
        tuesday = datetime.combine(monday + timedelta(days=1), datetime.min.time(), tzinfo=eastern).replace(hour=12)
        if tuesday > first:
            tuesday -= timedelta(days=7)
        previous = regular.loc[regular["season"].eq(season) & regular["week"].lt(week)]
        for label, offset in (("EARLY", 0), ("MIDWEEK", 3)):
            target = (tuesday + timedelta(days=offset)).astimezone(timezone.utc)
            if not coverage <= pd.Timestamp(target) <= pd.Timestamp(now):
                continue
            unsafe = []
            for game in previous.itertuples(index=False):
                kickoff = kickoff_time(game)
                if kickoff is None or kickoff + timedelta(hours=config.PRIOR_GAME_COMPLETION_BUFFER_HOURS) > target:
                    unsafe.append(game.game_id)
            rows.append({
                "season": int(season), "week": int(week), "snapshot": label,
                "requested_timestamp": target.isoformat(),
                "fair_information": not unsafe, "unsafe_prior_games": "|".join(unsafe),
                "estimated_credits": config.HISTORICAL_CALL_CREDITS,
            })
    return pd.DataFrame(rows, columns=[
        "season", "week", "snapshot", "requested_timestamp", "fair_information",
        "unsafe_prior_games", "estimated_credits",
    ])


def successful_pulls(records):
    return {r["requested_timestamp"]: r for r in records if r.get("status") in ("ok", "recovered")}


def pending_plan(plan, records):
    done = successful_pulls(records)
    return plan.loc[~plan["requested_timestamp"].isin(done)].copy()


def historical_backfill(schedules, *, approved_credits=0, now=None,
                        snapshots_path=None, pulls_path=None, live_pulls_path=None, fetcher=None):
    path = snapshots_path or config.HISTORICAL_SNAPSHOTS_PATH
    ledger = pulls_path or config.HISTORICAL_PULLS_PATH
    live_ledger = live_pulls_path or config.ODDS_PULLS_PATH
    plan = historical_plan(schedules, now=now)
    quota_lock = (config.ODDS_DIR if ledger == config.HISTORICAL_PULLS_PATH else path.parent) / "quota_guard"
    with log_lock(path), log_lock(quota_lock):
        records = read_pulls(ledger)
        pending = pending_plan(plan, records)
        estimate = int(pending["estimated_credits"].sum())
        print(f"Historical plan: {len(plan)} total snapshots; {len(plan)-len(pending)} saved; "
              f"{len(pending)} pending calls; estimated {estimate} credits.", flush=True)
        if not approved_credits:
            print("DRY RUN ONLY: no API request. Explicit credit confirmation is required.")
            return {"status": "approval_required", "pending_calls": len(pending), "estimated_credits": estimate}
        if approved_credits < estimate:
            raise OddsError(f"Approval covers {approved_credits} credits, below the displayed {estimate}-credit plan.")
        history = load_snapshots(path)
        if tuple(history.columns) != ODDS_COLUMNS:
            raise OddsError("Historical snapshot schema mismatch; no paid request made.")
        for saved in successful_pulls(records).values():
            if saved.get("rows", 0) and not history["pull_id"].eq(saved["pull_id"]).any():
                raise OddsError("Historical ledger references missing quote rows; restore the parquet before resuming.")
        # Headline holdout first; newest season first, both snapshots per week.
        pending["_headline"] = pending["season"].ge(config.HOLDOUT_START_SEASON)
        pending["_stage"] = pending["snapshot"].map({"EARLY": 0, "MIDWEEK": 1})
        pending = pending.sort_values(["_headline", "season", "week", "_stage"],
                                      ascending=[False, False, True, True])
        spent, unknown_costs, errors, status = 0, 0, [], "complete"
        initial_quota = read_pulls(live_ledger) + records
        initial_quota.sort(key=lambda r: pd.Timestamp(r.get("retrieved_at") or r["pull_timestamp"]))
        initial_known = [r for r in initial_quota if r.get("remaining") is not None
                         or r.get("status") == "quota_unknown" or r.get("quota_unknown")]
        remaining = initial_known[-1].get("remaining") if initial_known else None
        for request in pending.to_dict("records"):
            quota = read_pulls(live_ledger) + records
            quota.sort(key=lambda r: pd.Timestamp(r.get("retrieved_at") or r["pull_timestamp"]))
            known = [r for r in quota if r.get("remaining") is not None
                     or r.get("status") == "quota_unknown" or r.get("quota_unknown")]
            if known:
                remaining = known[-1].get("remaining")
                if remaining is None or remaining < config.HISTORICAL_MIN_REQUESTS_REMAINING + config.HISTORICAL_CALL_CREDITS:
                    status = "quota_stopped"
                    print(f"STOP: {remaining} credits remaining; next call could cross the "
                          f"{config.HISTORICAL_MIN_REQUESTS_REMAINING}-credit reserve. Progress saved.")
                    break
            if spent + config.HISTORICAL_CALL_CREDITS > approved_credits:
                status = "budget_stopped"
                break
            key = os.environ.get("ODDS_API_KEY")
            if not key:
                raise OddsError("ODDS_API_KEY is missing; add it securely in project Secrets.")
            target = pd.Timestamp(request["requested_timestamp"])
            pull_id = str(uuid5(NAMESPACE_URL, "nfl-us-spreads-totals-v1:" + target.isoformat()))
            # Recover a crash between atomic parquet save and ledger append
            # without paying for the same snapshot again.
            orphan = history.loc[history["pull_id"].eq(pull_id)]
            if not orphan.empty:
                record = {**request, "pull_id": pull_id, "pull_timestamp": orphan.iloc[0]["pull_timestamp"],
                          "retrieved_at": utc_now().isoformat(), "status": "recovered",
                          "rows": len(orphan), "remaining": None, "credits_used": None,
                          "quota_unknown": True,
                          "games_matched": int(orphan["game_id"].nunique()), "unmatched": [],
                          "recovery_warning": "Quota unknown after interrupted write; no repeated API call."}
                _record_pull(record, ledger)
                records.append(record)
                status = "quota_stopped"
                errors.append(record["recovery_warning"])
                break
            params = {"apiKey": key, "regions": "us", "markets": "spreads,totals",
                      "oddsFormat": "american", "dateFormat": "iso",
                      "date": target.strftime("%Y-%m-%dT%H:%M:%SZ")}
            print(f"Pulling {request['season']} week {request['week']} {request['snapshot']} "
                  f"at {target.isoformat()}", flush=True)
            record = {k: v for k, v in request.items() if not k.startswith("_")}
            record.update(pull_id=pull_id, pull_timestamp=target.isoformat(), retrieved_at=utc_now().isoformat(),
                          status="error", rows=0, remaining=None, credits_used=None, unmatched=[])
            try:
                payload, headers, error = (fetcher or (lambda p: _fetch(p, historical=True)))(params)
            except OddsError as error:
                record["error"] = "Historical network request failed; no automatic retry."
                _record_pull(record, ledger)
                records.append(record)
                errors.append(record["error"])
                status, unknown_costs = "error", unknown_costs + 1
                print("Remaining credits UNKNOWN: request failed before headers.")
                break
            new_remaining = _remaining(headers)
            cost_header = headers.get("x-requests-last")
            try:
                cost = int(float(cost_header)) if cost_header is not None else None
            except (ValueError, TypeError):
                cost = None
            if cost is None and remaining is not None and new_remaining is not None:
                cost = max(0, remaining - new_remaining)
            record.update(remaining=new_remaining, credits_used=cost, retrieved_at=utc_now().isoformat())
            print(f"Historical credits used this call: {cost}; requests remaining: {new_remaining}", flush=True)
            spent += cost if cost is not None else config.HISTORICAL_CALL_CREDITS
            unknown_costs += int(cost is None)
            remaining = new_remaining
            if error is not None:
                record["error"] = f"Historical API HTTP/response error {error}; no retry. Historical access requires a paid plan."
            else:
                try:
                    snapshot_time = pd.to_datetime(payload["timestamp"], utc=True)
                    lag = (target - snapshot_time).total_seconds() / 60
                    if not 0 <= lag <= config.HISTORICAL_MAX_SNAPSHOT_LAG_MINUTES:
                        raise ValueError("Historical timestamp is future-dated or excessively stale.")
                    frame, unmatched = normalize_events(payload["data"], schedules, snapshot_time.to_pydatetime(), pull_id)
                    for message in unmatched:
                        print("UNMATCHED HISTORICAL GAME: " + message, flush=True)
                    combined = frame if history.empty else pd.concat([history, frame], ignore_index=True)
                    temporary = path.with_suffix(".parquet.tmp")
                    combined.to_parquet(temporary, index=False, compression=config.PARQUET_COMPRESSION)
                    temporary.replace(path)
                    history = combined
                    record.update(pull_timestamp=snapshot_time.isoformat(), rows=len(frame),
                                  games_matched=int(frame["game_id"].nunique()),
                                  books=sorted(frame["book"].dropna().unique().tolist()), unmatched=unmatched,
                                  status="ok" if remaining is not None else "quota_unknown")
                except (KeyError, TypeError, ValueError, OddsError):
                    record["error"] = "Historical response schema/timestamp invalid; no quote rows appended."
            _record_pull(record, ledger)
            records.append(record)
            if "error" in record:
                errors.append(record["error"])
                print("ERROR: " + record["error"], flush=True)
                status = "error"
                break
            if remaining is None or remaining < config.HISTORICAL_MIN_REQUESTS_REMAINING:
                status = "quota_stopped"
                print("STOP: low/unknown remaining credits; snapshot saved.")
                break
        pending_after = pending_plan(plan, records)
        result = {
            "status": status, "approved_credits": approved_credits,
            "credits_used_this_run": None if unknown_costs else spent,
            "credits_reserved_or_used_this_run": spent, "unknown_cost_calls": unknown_costs,
            "remaining": remaining, "saved_snapshots": len(plan) - len(pending_after),
            "pending_calls": len(pending_after),
            "estimated_pending_credits": int(pending_after["estimated_credits"].sum()), "errors": errors,
            "credits_used_all_recorded_calls": sum(r.get("credits_used") or 0 for r in records),
            "calls_with_unknown_cost": sum(r.get("credits_used") is None for r in records),
        }
        print(result, flush=True)
        return result


def main():
    import json
    from src.ratings_cache import load_schedules
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-credits", type=int, default=0,
                        help="Approve the displayed remaining plan up to this credit amount; omitted means dry run")
    args = parser.parse_args()
    try:
        schedules = load_schedules()
        plan = historical_plan(schedules)
        config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
        plan.to_csv(config.PROCESSED_DIR / "historical_backfill_plan.csv", index=False)
        result = historical_backfill(schedules, approved_credits=args.confirm_credits)
        (config.PROCESSED_DIR / "historical_backfill_run.json").write_text(json.dumps(result, indent=2) + "\n")
        return 1 if result["status"] == "error" else 0
    except (OddsError, ValueError) as error:
        print(f"ERROR: {error}")
        return 1
