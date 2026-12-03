"""Take one US NFL spreads/totals snapshot: python -m src.odds_pull."""

import argparse
import sys

from src import config
from src.data_loader import DataUnavailableError, load_dataset
from src.odds import OddsError, pull_odds


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recheck-quota", action="store_true",
                        help="Permit one request after you have replenished previously low/unknown quota")
    args = parser.parse_args()
    try:
        schedules = load_dataset("schedules", config.CURRENT_SEASON, refresh_current=True).to_pandas()
        pull_odds(schedules, recheck_quota=args.recheck_quota)
    except (OddsError, DataUnavailableError, ValueError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
