"""Refresh Week 7 public source data until complete, then report current QB assumptions."""

import argparse
import time

from src import config
from src.data_loader import DataUnavailableError, load_dataset
from src.lock_picks import main as lock_main
from src.pick_context import prior_week_errors
from src.player_data import require_prior_player_week


def watch(*, season=2026, week=8, interval_seconds=600, timeout_hours=48):
    deadline = time.monotonic() + timeout_hours * 3600
    while time.monotonic() < deadline:
        try:
            # Schedule requests are small. Refresh PBP only after nflverse
            # publishes final Week 7 scores, then wait for its game rows.
            schedules = load_dataset("schedules", season, refresh_current=True).to_pandas()
            schedule_errors = prior_week_errors(schedules, season, week)
            not_final = [e for e in schedule_errors if e.startswith("Prior-week games not final:")]
            if not not_final:
                load_dataset("pbp", season, refresh_current=True)
                schedule_errors = prior_week_errors(schedules, season, week)
            if not schedule_errors:
                # Weekly player totals can publish later than PBP. Keep waiting
                # rather than silently omit the just-finished Monday game.
                require_prior_player_week(season, week, refresh_current=True)
                from src import config
                if config.AVAILABILITY_ENABLED:
                    from src.availability import require_snap_coverage
                    snaps = load_dataset("snap_counts", season, refresh_current=True).to_pandas()
                    require_snap_coverage(snaps, schedules.loc[schedules.week.lt(week)], season)
                print("Week 7 schedule and play-by-play are complete. Refreshing Week 8 QB assumptions now.", flush=True)
                result = lock_main(["--season", str(season), "--week", str(week), "--preview"])
                if result:
                    return result
                from src.simulate import main as simulate_main
                print("Rebuilding the Week 8 team simulation with refreshed DAL/PHI inputs.", flush=True)
                result = simulate_main(["--season", str(season), "--week", str(week)])
                if result:
                    return result
                from src.player_project import main as player_main
                print("Generating the Week 8 player projections from the refreshed team draws.", flush=True)
                return player_main(["--season", str(season), "--week", str(week)])
            print("Week 7 data not ready; will recheck: " + "; ".join(schedule_errors), flush=True)
        except (DataUnavailableError, OSError, ValueError) as exc:
            # Public-source publication can briefly lag the scoreboard.
            print(f"Week 7 source recheck delayed: {exc}", flush=True)
        time.sleep(interval_seconds)
    print(f"Stopped after {timeout_hours:g} hours; rerun python -m src.watch_week8 to check again.", flush=True)
    return 1


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    parser.add_argument("--week", type=int, default=8)
    parser.add_argument("--interval-minutes", type=int, default=10)
    parser.add_argument("--timeout-hours", type=float, default=48)
    args = parser.parse_args(argv)
    if args.interval_minutes < 1 or args.timeout_hours <= 0:
        parser.error("Polling interval and timeout must be positive.")
    try:
        return watch(season=args.season, week=args.week,
                     interval_seconds=args.interval_minutes * 60, timeout_hours=args.timeout_hours)
    except KeyboardInterrupt:
        print("Week 8 QB recheck cancelled.")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
