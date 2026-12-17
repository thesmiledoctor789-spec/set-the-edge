"""Fresh, QB-confirmed official picks: python -m src.lock_picks --season 2026 --week 8."""

import argparse
import hashlib
import sys

import pandas as pd

from src import config
from src.data_loader import DataUnavailableError
from src.odds import OddsError, load_snapshots, pull_odds, utc_now
from src.odds_history import summarize_odds
from src.pick_context import load_week, prior_week_errors, provisional_assumptions, prepare_projections
from src.picks import (
    check_before_kickoff, load_review_holds, lock_picks, qb_confirmation_token,
    read_picks, remaining_games, select_lock_games, validate_official_week,
)
from src.prediction_log import kickoff_time, log_lock
from src.qb_features import load_overrides


def override_fingerprint():
    from src.simlab_store import enabled
    if enabled():
        return hashlib.sha256(load_overrides().to_csv(index=False).encode()).hexdigest()
    return hashlib.sha256(config.QB_OVERRIDES_PATH.read_bytes()).hexdigest()


def confirm_qbs(assumptions, token=None, input_fn=input):
    expected = qb_confirmation_token(assumptions)
    if token:
        if token != expected:
            raise ValueError("QB confirmation is stale or incorrect. Review the current assumptions again.")
        return
    try:
        reply = input_fn("Review QBs above. Type LOCK to confirm, or anything else to stop: ")
    except EOFError:
        reply = ""
    if reply.strip() != "LOCK":
        raise ValueError("Not confirmed: no odds request or pick write. Fix data/overrides/qb_overrides.csv and rerun.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    parser.add_argument("--week", type=int, required=True)
    parser.add_argument("--games", help="Comma-separated game IDs or team abbreviations")
    parser.add_argument("--window", choices=("thursday", "sunday", "monday"),
                        help="Select kickoffs in Eastern Time; combines with --games if both supplied")
    parser.add_argument("--preview", action="store_true", help="Show QBs only; no paid odds call or picks")
    parser.add_argument("--confirm-qbs", help="Noninteractive confirmation token from the reviewed QB table")
    args = parser.parse_args(argv)
    try:
        validate_official_week(args.season, args.week)
        schedules, all_games = load_week(args.season, args.week)
        old_rows = read_picks()
        locked = {row["game_id"] for row in old_rows}
        requested = all_games
        if args.games:
            # Validate tokens against the complete slate, including already-locked
            # games so reruns report them as skipped instead of treating them as invalid.
            selection_pool = select_lock_games(
                all_games, [], selectors=args.games, now="1900-01-01T00:00:00Z",
            )
            requested = selection_pool
        if args.window:
            if args.games:
                ids = set(requested.game_id)
                pool = all_games.loc[all_games.game_id.isin(ids)]
            else:
                pool = all_games
            requested = select_lock_games(pool, [], window=args.window, now="1900-01-01T00:00:00Z")
        candidates = requested.loc[~requested.game_id.isin(locked)].copy()
        # Filter past/unknown kickoffs without letting them block a later wave.
        current_time = utc_now()
        started_candidates = [
            game.game_id for game in candidates.itertuples(index=False)
            if (kickoff_time(game) is None or kickoff_time(game) <= current_time
                or pd.notna(game.home_score) or pd.notna(game.away_score))
        ]
        games = select_lock_games(candidates, [], now=current_time)
        for game_id in sorted(started_candidates):
            print(f"SKIPPED: {game_id} has started/completed or has unknown kickoff; no pick will be made.")
        if games.empty:
            print("No unlocked, unstarted games match this selection. No odds request made.")
            return 0
        overrides = load_overrides()
        review_holds = load_review_holds(args.season, args.week, overrides)
        hold_games = games.loc[
            games.home_team.isin(review_holds) | games.away_team.isin(review_holds)
        ]
        if not args.preview and args.games and not hold_games.empty:
            held = sorted(set(hold_games.home_team) | set(hold_games.away_team))
            raise ValueError(
                "Selected games include unreviewed QB assumptions for "
                + ", ".join(team for team in held if team in review_holds)
                + ". Confirm the starter with a season/week QB override before locking."
            )
        if not args.games and not args.preview and not hold_games.empty:
            print("QB REVIEW HOLD - these games remain unlocked until an explicit QB override is supplied:")
            for row in hold_games.itertuples(index=False):
                pending_teams = [t for t in (row.away_team, row.home_team) if t in review_holds]
                print(f"  {row.game_id}: {', '.join(pending_teams)}")
            games = games.loc[~games.game_id.isin(hold_games.game_id)]
            if games.empty:
                print("All remaining games are held for QB review. No odds request made.")
                return 0
        elif not args.preview:
            hold_games = games.iloc[0:0]
        check_before_kickoff(games)
        errors = prior_week_errors(schedules, args.season, args.week)
        if errors:
            if not args.preview:
                raise DataUnavailableError("; ".join(errors) + ". Use --preview for provisional QBs only.")
            assumptions = provisional_assumptions(games, schedules, args.season, args.week)
            print("PROVISIONAL QB PREVIEW - not lock-ready:\n" + "\n".join(errors))
        else:
            override_version = override_fingerprint()
            predictions, assumptions = prepare_projections(games, args.season, args.week)
            print("LOCK-READY QB ASSUMPTIONS")
        print(assumptions[["game_id", "team", "qb_name", "source"]].to_string(index=False))
        print("QB confirmation token: " + qb_confirmation_token(assumptions))
        config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
        assumptions.to_csv(config.PROCESSED_DIR / f"qb_assumptions_{args.season}_week_{args.week}.csv", index=False)
        if args.preview:
            if not hold_games.empty:
                print("QB REVIEW HOLD (preview only; no lock until override): "
                      + ", ".join(sorted(review_holds)))
            print("Preview only: no Odds API request and no official picks written.")
            return 0
        confirm_qbs(assumptions, args.confirm_qbs)
        if override_version != override_fingerprint():
            raise ValueError("QB overrides changed during review. Rerun to project and confirm the updated starters.")
        run_guard = config.OFFICIAL_PICKS_PATH.with_name(config.OFFICIAL_PICKS_PATH.stem + "_run")
        with log_lock(run_guard):
            # A concurrent confirmed CLI run may already have locked them.
            games = remaining_games(games, read_picks())
            if games.empty:
                print("Another run already locked these games; no odds request made.")
                return 0
            check_before_kickoff(games)
            # Exactly one US spreads+totals board. No historical endpoint and no
            # stale-cache reuse: every newly locked game must use this pull.
            pull = pull_odds(schedules, force=True)
            history = load_snapshots()
            fresh = history.loc[history.pull_id.eq(pull["pull_id"])]
            quotes = summarize_odds(fresh, games, as_of=utc_now())
            current = predictions.loc[predictions.game_id.isin(games.game_id)]
            current = current.merge(quotes, on="game_id", validate="one_to_one")
            count = lock_picks(current, games, pull)
        print(f"Locked {count} official picks in {config.OFFICIAL_PICKS_PATH.relative_to(config.PROJECT_ROOT)}.")
        print("Existing official rows and the separate prediction log were not changed.")
        return 0
    except (DataUnavailableError, OddsError, ValueError, OSError) as exc:
        print(f"PICK LOCK STOPPED: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    exit_code = main()
    if exit_code == 0:
        try:
            from src.publish import publish_current

            cli = argparse.ArgumentParser(add_help=False)
            cli.add_argument("--season", type=int, default=config.CURRENT_SEASON)
            cli.add_argument("--week", type=int, required=True)
            selected = cli.parse_known_args()[0]
            result = publish_current(selected.season, selected.week)
            print(f"Published display snapshot ({result['bytes']} bytes).")
        except Exception as exc:
            print(f"PICK RUN FINISHED, BUT DISPLAY PUBLISH FAILED: {exc}", file=sys.stderr)
            exit_code = 2
    raise SystemExit(exit_code)
