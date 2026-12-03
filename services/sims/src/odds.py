"""One-call US NFL spread/total pulls, secure errors, and append-only history."""

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import uuid4

import numpy as np
import pandas as pd

from src import config
from src.prediction_log import kickoff_time, log_lock


class OddsError(RuntimeError):
    pass


TEAM_NAMES = dict(zip((
    "Arizona Cardinals", "Atlanta Falcons", "Baltimore Ravens", "Buffalo Bills",
    "Carolina Panthers", "Chicago Bears", "Cincinnati Bengals", "Cleveland Browns",
    "Dallas Cowboys", "Denver Broncos", "Detroit Lions", "Green Bay Packers",
    "Houston Texans", "Indianapolis Colts", "Jacksonville Jaguars", "Kansas City Chiefs",
    "Los Angeles Rams", "Los Angeles Chargers", "Las Vegas Raiders", "Miami Dolphins",
    "Minnesota Vikings", "New England Patriots", "New Orleans Saints", "New York Giants",
    "New York Jets", "Philadelphia Eagles", "Pittsburgh Steelers", "Seattle Seahawks",
    "San Francisco 49ers", "Tampa Bay Buccaneers", "Tennessee Titans", "Washington Commanders",
), config.TEAMS))
TEAM_NAMES.update({"Washington Football Team": "WAS", "Washington Redskins": "WAS",
                   "Oakland Raiders": "LV", "San Diego Chargers": "LAC", "St. Louis Rams": "LA"})

ODDS_COLUMNS = (
    "pull_id", "pull_timestamp", "event_id", "game_id", "commence_time",
    "home_team", "away_team", "book", "book_title",
    "home_spread", "home_price", "away_spread", "away_price",
    "total", "over_price", "under_price", "spread_updated", "total_updated",
)


def utc_now():
    return datetime.now(timezone.utc)


def load_snapshots(path=None) -> pd.DataFrame:
    path = Path(path or config.ODDS_SNAPSHOTS_PATH)
    return pd.read_parquet(path) if path.exists() else pd.DataFrame(columns=ODDS_COLUMNS)


def read_pulls(path=None) -> list[dict]:
    path = Path(path or config.ODDS_PULLS_PATH)
    if not path.exists():
        return []
    with path.open() as stream:
        return [json.loads(line) for line in stream if line.strip()]


def _record_pull(record, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as stream:
        stream.write(json.dumps(record, allow_nan=False) + "\n")
        stream.flush()
        os.fsync(stream.fileno())


def _remaining(headers):
    value = headers.get("x-requests-remaining")
    try:
        return int(float(value)) if value is not None else None
    except (TypeError, ValueError):
        return None


def _fetch(params, *, historical=False):
    """Never expose HTTP exception text: it may embed the credential-bearing URL."""
    route = "historical/sports" if historical else "sports"
    request = Request(f"https://api.the-odds-api.com/v4/{route}/americanfootball_nfl/odds/?" + urlencode(params))
    try:
        with urlopen(request, timeout=config.ODDS_TIMEOUT_SECONDS) as response:
            headers = dict((k.lower(), v) for k, v in response.headers.items())
            body = response.read()
    except HTTPError as error:
        return None, dict((k.lower(), v) for k, v in (error.headers or {}).items()), error.code
    except (URLError, TimeoutError, OSError):
        raise OddsError("Odds API network request failed; no retry made. Credentials/URL omitted.") from None
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeError):
        return None, headers, "invalid JSON"
    return payload, headers, None


def normalize_events(events, schedules, timestamp, pull_id) -> tuple[pd.DataFrame, list[str]]:
    if not isinstance(events, list):
        raise OddsError("Odds API returned an unexpected response schema.")
    schedule_rows = list(schedules.itertuples(index=False))
    rows, unmatched = [], []
    now = pd.Timestamp(timestamp)
    for event in events:
        home, away = TEAM_NAMES.get(event.get("home_team")), TEAM_NAMES.get(event.get("away_team"))
        commence = pd.to_datetime(event.get("commence_time"), utc=True, errors="coerce")
        if pd.isna(commence):
            unmatched.append(f"{event.get('away_team')} @ {event.get('home_team')}: missing/invalid kickoff")
            continue
        if commence <= now:
            continue  # No in-play pulls.
        matches = []
        for game in schedule_rows:
            if home != config.TEAM_ALIASES.get(game.home_team, game.home_team) or away != config.TEAM_ALIASES.get(game.away_team, game.away_team):
                continue
            kickoff = kickoff_time(game)
            if kickoff and abs((commence - kickoff).total_seconds()) <= config.ODDS_MATCH_TOLERANCE_HOURS * 3600:
                matches.append(game.game_id)
        game_id = matches[0] if len(matches) == 1 else None
        if game_id is None:
            unmatched.append(f"{event.get('away_team')} @ {event.get('home_team')} at {commence.isoformat()} "
                             f"({len(matches)} schedule matches)")
        for book in event.get("bookmakers", []):
            row = dict.fromkeys(ODDS_COLUMNS)
            row.update({
                "pull_id": pull_id, "pull_timestamp": timestamp.isoformat(), "event_id": event["id"],
                "game_id": game_id, "commence_time": commence.isoformat(), "home_team": home,
                "away_team": away, "book": book["key"], "book_title": book.get("title", book["key"]),
            })
            for market in book.get("markets", []):
                kind = market.get("key")
                if kind not in ("spreads", "totals"):
                    continue
                updated = pd.to_datetime(market.get("last_update"), utc=True, errors="coerce")
                if pd.notna(updated) and updated > now:
                    print(f"DATA GAP: future-dated {kind} quote excluded for {event['id']}/{book['key']}.")
                    continue
                outcomes = {outcome["name"]: outcome for outcome in market.get("outcomes", [])}
                first_name, second_name = (
                    (event["home_team"], event["away_team"]) if kind == "spreads" else ("Over", "Under")
                )
                first, second = outcomes.get(first_name, {}), outcomes.get(second_name, {})
                try:
                    values = [float(first["point"]), float(second["point"]),
                              float(first["price"]), float(second["price"])]
                except (KeyError, TypeError, ValueError):
                    continue  # Keep unavailable markets explicitly missing.
                if not np.isfinite(values).all():
                    continue
                a, b, ap, bp = values
                if kind == "spreads" and np.isclose(a, -b):
                    row.update(home_spread=a, away_spread=b, home_price=ap, away_price=bp,
                               spread_updated=updated.isoformat() if pd.notna(updated) else None)
                elif kind == "totals" and np.isclose(a, b):
                    row.update(total=a, over_price=ap, under_price=bp,
                               total_updated=updated.isoformat() if pd.notna(updated) else None)
            rows.append(row)
    result = pd.DataFrame(rows, columns=ODDS_COLUMNS)
    if result.duplicated(["event_id", "book"]).any():
        raise OddsError("Duplicate event/book quotes in one response; snapshot not appended.")
    if result.loc[result["game_id"].notna()].duplicated(["game_id", "book"]).any():
        raise OddsError("Multiple API events map to the same game/book; snapshot not appended.")
    return result, unmatched


def pull_odds(schedules, *, force=True, recheck_quota=False, now=None,
              snapshots_path=None, pulls_path=None, fetcher=None):
    """One combined request, no retries. Hold a lock across freshness check/pull/write."""
    explicit_time = now is not None
    now = now or utc_now()
    if now.tzinfo is None:
        raise ValueError("Pull timestamps must be timezone-aware.")
    snapshots_path = Path(snapshots_path or config.ODDS_SNAPSHOTS_PATH)
    pulls_path = Path(pulls_path or config.ODDS_PULLS_PATH)
    quota_lock = (config.ODDS_DIR if pulls_path == config.ODDS_PULLS_PATH else snapshots_path.parent) / "quota_guard"
    with log_lock(snapshots_path), log_lock(quota_lock):
        pulls = read_pulls(pulls_path)
        successes = [p for p in pulls if p.get("status") == "ok"]
        if not force and successes:
            latest = successes[-1]
            age = (now - datetime.fromisoformat(latest["pull_timestamp"])).total_seconds() / 3600
            if 0 <= age <= config.ODDS_MAX_AGE_HOURS:
                print(f"Odds snapshot is fresh ({age:.2f} hours old); no API request made.")
                return latest
        quota_history = pulls
        if pulls_path == config.ODDS_PULLS_PATH:
            quota_history = pulls + read_pulls(config.HISTORICAL_PULLS_PATH)
            quota_history.sort(key=lambda p: p.get("retrieved_at", p["pull_timestamp"]))
        known = [p for p in quota_history if p.get("remaining") is not None
                 or p.get("status") == "quota_unknown" or p.get("quota_unknown")]
        if known and not recheck_quota:
            last = known[-1]
            if (last.get("remaining") is None
                    or last["remaining"] < config.ODDS_MIN_REQUESTS_REMAINING + config.ODDS_LIVE_CALL_CREDITS):
                raise OddsError("Odds quota low/unknown from last pull; no request made. "
                                "After replenishing quota use python -m src.odds_pull --recheck-quota.")
        key = os.environ.get("ODDS_API_KEY")
        if not key:
            raise OddsError("ODDS_API_KEY is missing. Add it securely in project Secrets; never put it in code.")
        params = {"apiKey": key, "regions": "us", "markets": "spreads,totals",
                  "oddsFormat": "american", "dateFormat": "iso",
                  "commenceTimeFrom": now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
        payload, headers, error = (fetcher or _fetch)(params)
        # Record when the response was actually available, not request start.
        if not explicit_time:
            now = utc_now()
        remaining = _remaining(headers)
        print(f"Odds API requests remaining: {remaining if remaining is not None else 'UNKNOWN'}")
        record = {"pull_id": str(uuid4()), "pull_timestamp": now.isoformat(), "remaining": remaining,
                  "status": "error", "games_matched": 0, "books": [], "unmatched": []}
        if error is not None:
            record["error"] = f"HTTP/response error {error}"
            _record_pull(record, pulls_path)
            raise OddsError(f"Odds API HTTP/response error {error}; no retry made. Response body/URL omitted.")
        try:
            frame, unmatched = normalize_events(payload, schedules, now, record["pull_id"])
        except (OddsError, KeyError, TypeError, ValueError):
            record["error"] = "Invalid event schema or ambiguous duplicate mapping"
            _record_pull(record, pulls_path)
            raise OddsError("Odds response schema/mapping invalid; no snapshot appended. "
                            "Quota header recorded; no retry made.") from None
        for message in unmatched:
            print("UNMATCHED ODDS GAME: " + message)
        old = load_snapshots(snapshots_path)
        combined = frame if old.empty else pd.concat([old, frame], ignore_index=True)
        # Atomic file replacement implements logical append-only parquet history.
        # Existing rows are never deduplicated, corrected, or replaced.
        temporary = snapshots_path.with_suffix(".parquet.tmp")
        combined.to_parquet(temporary, index=False, compression=config.PARQUET_COMPRESSION)
        temporary.replace(snapshots_path)
        record.update(status="ok" if remaining is not None else "quota_unknown",
                      games_matched=int(frame["game_id"].nunique()),
                      books=sorted(frame["book"].dropna().unique().tolist()), unmatched=unmatched)
        _record_pull(record, pulls_path)
        print(f"Snapshot: {record['games_matched']} games matched; {len(record['books'])} books: "
              + ", ".join(record["books"]))
        if remaining is None or remaining <= config.ODDS_MIN_REQUESTS_REMAINING:
            raise OddsError("Snapshot saved, but requests remaining are low/unknown; stopping to protect quota.")
        return record
