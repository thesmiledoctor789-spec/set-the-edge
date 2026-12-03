"""Immutable official picks; independent of the existing prediction log."""

import csv
import hashlib
import io
import json
import os
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from src import config
from src.model_version import model_version
from src.odds import utc_now
from src.prediction_log import kickoff_time, log_lock

PICK_FIELDS = (
    "lock_id", "locked_at", "season", "week", "game_id", "home_team", "away_team",
    "kickoff_utc", "home_qb_id", "home_qb_name", "home_qb_source",
    "away_qb_id", "away_qb_name", "away_qb_source", "model_version",
    "model_margin", "model_total", "consensus_spread", "consensus_total",
    "odds_pull_id", "odds_pull_timestamp", "ats_pick_team", "ats_handicap",
    "ats_pick", "ou_direction", "ou_pick", "ats_edge", "ou_edge",
)


def validate_official_week(season, week):
    if not 1 <= week <= config.OFFICIAL_MAX_REGULAR_WEEK:
        raise ValueError("Week is outside the regular-season week range.")
    if (season, week) < (config.OFFICIAL_START_SEASON, config.OFFICIAL_START_WEEK):
        raise ValueError("The official pick record starts at 2026 week 8; no backdated picks.")
    if season > config.CURRENT_SEASON:
        raise ValueError("Future-season official picks are not available.")


def read_picks(path=None):
    from src.simlab_store import enabled, picks
    if path is None and enabled():
        return picks()
    path = Path(path or config.OFFICIAL_PICKS_PATH)
    if not path.exists():
        return []
    with path.open(newline="") as stream:
        reader = csv.DictReader(stream)
        if tuple(reader.fieldnames or ()) != PICK_FIELDS:
            raise ValueError("Official picks schema mismatch; file was not modified.")
        rows = list(reader)
    keys = [(r["season"], r["week"], r["game_id"]) for r in rows]
    if len(keys) != len(set(keys)):
        raise ValueError("Duplicate official picks; file was not modified.")
    return rows


def remaining_games(games, rows):
    locked = {r["game_id"] for r in rows}
    return games.loc[~games["game_id"].isin(locked)].copy()


def load_review_holds(season, week, overrides=None, path=None):
    """A held team is excluded until the user supplies an explicit override."""
    path = Path(path or config.QB_REVIEW_HOLDS_PATH)
    if not path.exists():
        return set()
    holds = pd.read_csv(path, dtype={"season": "int64", "week": "int64", "team": str})
    if list(holds.columns) != ["season", "week", "team"]:
        raise ValueError("QB review holds require columns season,week,team.")
    if holds.duplicated(["season", "week", "team"]).any():
        raise ValueError("Duplicate QB review hold.")
    if not holds.empty:
        holds["team"] = holds["team"].str.strip().str.upper().replace(config.TEAM_ALIASES)
        if (~holds.team.isin(config.TEAMS)).any():
            raise ValueError("Unknown team in QB review holds.")
    active = set(holds.loc[holds.season.eq(season) & holds.week.eq(week), "team"])
    if overrides is not None and not overrides.empty:
        explicit = set(overrides.loc[
            overrides.season.eq(season) & overrides.week.eq(week), "team",
        ])
        active -= explicit
    return active


def select_lock_games(all_games, locked_rows, *, selectors=None, window=None, now=None):
    """Select future games only; started/unstarted failures never receive a pick."""
    if window not in (None, "thursday", "sunday", "monday"):
        raise ValueError("--window must be thursday, sunday, or monday.")
    selected = all_games.copy()
    if selectors:
        requested = [item.strip().upper() for item in selectors.split(",") if item.strip()]
        if not requested:
            raise ValueError("--games needs at least one game ID or team abbreviation.")
        found = set()
        for item in requested:
            if item in set(all_games["game_id"].astype(str).str.upper()):
                found.update(all_games.loc[all_games.game_id.astype(str).str.upper().eq(item), "game_id"])
                continue
            team = config.TEAM_ALIASES.get(item, item)
            matched = all_games.loc[all_games.home_team.eq(team) | all_games.away_team.eq(team)]
            if matched.empty:
                raise ValueError(f"--games value {item!r} does not identify a game in this week.")
            found.update(matched["game_id"])
        selected = selected.loc[selected.game_id.isin(found)]
    if window:
        days = {"monday": 0, "thursday": 3, "sunday": 6}
        def matches_kickoff(game):
            kickoff = kickoff_time(game)
            return bool(kickoff and kickoff.astimezone(ZoneInfo("America/New_York")).weekday() == days[window])
        mask = [matches_kickoff(game) for game in selected.itertuples(index=False)]
        selected = selected.loc[mask]
        if selected.empty:
            raise ValueError(f"No selected games have a {window.title()} kickoff.")
    existing = {row["game_id"] for row in locked_rows}
    selected = selected.loc[~selected["game_id"].isin(existing)].copy()
    now = pd.Timestamp(now or utc_now())
    if now.tzinfo is None:
        now = now.tz_localize("UTC")
    future = []
    for game in selected.itertuples(index=False):
        kickoff = kickoff_time(game)
        if (kickoff is not None and pd.Timestamp(kickoff) > now
                and pd.isna(game.home_score) and pd.isna(game.away_score)):
            future.append(game.game_id)
    return selected.loc[selected.game_id.isin(future)].copy()


def check_before_kickoff(games, now=None):
    now = now or utc_now()
    bad = []
    for game in games.itertuples(index=False):
        kickoff = kickoff_time(game)
        if (kickoff is None or kickoff <= now
                or pd.notna(game.home_score) or pd.notna(game.away_score)):
            bad.append(game.game_id)
    if bad:
        raise ValueError("Cannot lock started/completed or unknown-kickoff games: " + ", ".join(bad))


def qb_confirmation_token(assumptions):
    """Any changed team, starter, source, or fixture invalidates confirmation."""
    columns = ["game_id", "season", "week", "team", "qb_id", "qb_name", "source", "kickoff_utc"]
    data = assumptions[columns].sort_values(["game_id", "team"]).fillna("").to_dict("records")
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()


def projection_assumptions(projections, games):
    lookup = {g.game_id: g for g in games.itertuples(index=False)}
    rows = []
    for p in projections.itertuples(index=False):
        game = lookup[p.game_id]
        for side in ("away", "home"):
            rows.append({
                "game_id": game.game_id, "season": int(game.season), "week": int(game.week),
                "team": getattr(game, side + "_team"),
                "qb_id": getattr(p, side + "_starter_qb_id"),
                "qb_name": getattr(p, side + "_starter_qb_name"),
                "source": getattr(p, side + "_qb_source"),
                "kickoff_utc": kickoff_time(game).isoformat(),
            })
    result = pd.DataFrame(rows)
    if result[["qb_id", "qb_name"]].isna().any().any():
        raise ValueError("QB assumptions are incomplete; correct overrides before locking.")
    return result


def lock_picks(projections, games, pull, *, path=None, now=None, inputs=None):
    """One atomic batch; already locked rows stay byte-for-byte unchanged."""
    from src import simlab_store as store
    if path is None and store.enabled():
        import tempfile
        with store.connect() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(739201)")
            from src.admin_lock_authority import require
            require("legacy", conn)
            old = [r["payload"] for r in conn.execute("SELECT payload FROM ledger_picks")]
            pending = remaining_games(games, old)
            if pending.empty:
                return 0
            with tempfile.TemporaryDirectory(prefix="ledger-picks-") as directory:
                generated = Path(directory)/"official.csv"
                lock_picks(projections, pending, pull, path=generated, now=now)
                rows = read_picks(generated)
                return store.append_picks(rows, inputs=inputs, conn=conn)
    path = Path(path or config.OFFICIAL_PICKS_PATH)
    with log_lock(path):
        old = read_picks(path)
        pending = remaining_games(games, old)
        if pending.empty:
            return 0
        # Recheck after confirmation, projection, and the network response.
        now = now or utc_now()
        check_before_kickoff(pending, now)
        if projections["game_id"].duplicated().any():
            raise ValueError("Duplicate projections; nothing locked.")
        table = projections.set_index("game_id")
        if not set(pending["game_id"]).issubset(table.index):
            raise ValueError("Every unlocked game needs a projection; nothing locked.")
        quote_time = pd.Timestamp(pull["pull_timestamp"])
        from src.market_freshness import max_hours
        if (pull.get("status") != "ok" or quote_time.tzinfo is None
                or quote_time > pd.Timestamp(now)
                or (pd.Timestamp(now) - quote_time).total_seconds() > max_hours() * 3600):
            raise ValueError("A successful fresh odds pull is required; nothing locked.")
        batch_id, records = str(uuid4()), []
        for game in pending.itertuples(index=False):
            validate_official_week(int(game.season), int(game.week))
            p = table.loc[game.game_id]
            if not np.isfinite(p[["projected_margin", "projected_total",
                                  "consensus_spread", "consensus_total"]].astype(float)).all():
                raise ValueError(f"{game.game_id}: incomplete model or fresh consensus; nothing locked.")
            for market in ("spread", "total"):
                if pd.Timestamp(p[f"{market}_pull_timestamp"]) != quote_time:
                    raise ValueError(f"{game.game_id}: {market} is not from this fresh pull; nothing locked.")
            spread, total = float(p.consensus_spread), float(p.consensus_total)
            ae, oe = float(p.projected_margin - spread), float(p.projected_total - total)
            home_pick = ae > 0
            team = game.home_team if home_pick else game.away_team
            handicap = -spread if home_pick else spread
            ats_pass, ou_pass = abs(ae) <= config.OUTCOME_TOLERANCE, abs(oe) <= config.OUTCOME_TOLERANCE
            direction = "Over" if oe > 0 else "Under"
            row = dict(
                lock_id=batch_id, locked_at=now.isoformat(), season=int(game.season), week=int(game.week),
                game_id=game.game_id, home_team=game.home_team, away_team=game.away_team,
                kickoff_utc=kickoff_time(game).isoformat(), model_version=model_version(),
                model_margin=float(p.projected_margin), model_total=float(p.projected_total),
                consensus_spread=spread, consensus_total=total,
                odds_pull_id=pull["pull_id"], odds_pull_timestamp=pull["pull_timestamp"],
                ats_pick_team="" if ats_pass else team, ats_handicap="" if ats_pass else handicap,
                ats_pick="PASS" if ats_pass else f"{team} {handicap:+g}",
                ou_direction="" if ou_pass else direction,
                ou_pick="PASS" if ou_pass else f"{direction} {total:g}", ats_edge=ae, ou_edge=oe,
            )
            for side in ("home", "away"):
                for field in ("id", "name", "source"):
                    key = f"{side}_qb_{field}"
                    row[key] = p[f"{side}_{'qb_source' if field == 'source' else 'starter_qb_' + field}"]
                    if pd.isna(row[key]) or not str(row[key]).strip():
                        raise ValueError(f"{game.game_id}: missing QB {field}; nothing locked.")
            records.append(row)
        output = io.StringIO(newline="")
        writer = csv.DictWriter(output, fieldnames=PICK_FIELDS)
        if not path.exists():
            writer.writeheader()
        writer.writerows(records)
        original = path.read_bytes() if path.exists() else b""
        temporary = path.with_suffix(".csv.tmp")
        with temporary.open("wb") as stream:
            stream.write(original + output.getvalue().encode())
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
        return len(records)
