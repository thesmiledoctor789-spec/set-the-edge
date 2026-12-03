"""Historical coverage descriptors only. Never connected to projections."""
from pathlib import Path
import json
import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from src import config
from src.engine_intake import cached, join_charting
from src.engine_tables import num, scrimmage

LABEL = "2025 coverage data"
PLAYER_LABEL = "Based on 2022-2025 coverage data"
COACHES = config.PROJECT_ROOT / "data/overrides/coverage_coaching_changes.csv"
PBP_COLUMNS = ["game_id", "play_id", "season", "week", "season_type", "posteam", "defteam",
               "play_type", "no_play", "two_point_attempt", "qb_dropback", "pass_attempt",
               "sack", "passer_player_id", "passer_player_name", "receiver_player_id",
               "receiver_player_name", "complete_pass", "yards_gained", "passing_yards"]


def narrow_pbp(season, columns):
    path = config.RAW_DIR / f"pbp_{season}.parquet"
    if not path.exists():
        return pd.DataFrame()
    names = pq.ParquetFile(path).schema_arrow.names
    return pd.read_parquet(path, columns=[c for c in columns if c in names])


def coverage_plays(year):
    p = narrow_pbp(year, PBP_COLUMNS)
    chart = cached("participation", year)
    if p.empty or chart.empty:
        return pd.DataFrame()
    p = p.loc[p.season_type.eq("REG") & scrimmage(p)]
    p = p.loc[num(p, "qb_dropback").eq(1)]
    x = join_charting(p, chart, "part")
    raw = x.get("part__defense_man_zone_type", pd.Series("", index=x.index)).fillna("").str.upper()
    x["coverage"] = raw.map({"MAN_COVERAGE": "man", "ZONE_COVERAGE": "zone", "MAN": "man", "ZONE": "zone"})
    return x


def coach_config(teams):
    """Create an explicitly unreviewed template; never guess staffing changes."""
    if not COACHES.exists():
        COACHES.parent.mkdir(parents=True, exist_ok=True)
        pd.DataFrame([dict(team=t, head_coach_changed="", defensive_coordinator_changed="",
                            review_status="unreviewed", notes="Owner to review changes since 2025")
                      for t in sorted(teams)]).to_csv(COACHES, index=False)
    frame = pd.read_csv(COACHES, keep_default_na=False)
    if frame.team.duplicated().any():
        raise ValueError("Duplicate team in coverage coaching config")
    return frame.set_index("team")


def changed(value):
    text = str(value).strip().lower()
    if text in ("true", "1", "yes"):
        return True
    if text in ("false", "0", "no", ""):
        return False
    raise ValueError("Coach change flags must be true/false or blank")


def defense_profiles(x, teams, coaching):
    known = x.loc[x.coverage.isin(["man", "zone"])]
    league_man = known.coverage.eq("man").mean()
    calls = x.get("part__defense_coverage_type", pd.Series("", index=x.index)).fillna("")
    x = x.assign(coverage_call=calls)
    valid_calls = x.loc[x.coverage_call.ne("")]
    league_calls = valid_calls.coverage_call.value_counts(normalize=True)
    rows = []
    for team in sorted(teams):
        own = x.loc[x.defteam.eq(team)]
        observed = own.loc[own.coverage.notna()]
        entry = coaching.loc[team] if team in coaching.index else {}
        flag = changed(entry.get("head_coach_changed", "")) or changed(entry.get("defensive_coordinator_changed", ""))
        reviewed = (entry.get("review_status") == "reviewed" and
                    str(entry.get("head_coach_changed", "")).strip() != "" and
                    str(entry.get("defensive_coordinator_changed", "")).strip() != "")
        # Explicit research defaults, not fitted parameters: 400 pseudo-dropbacks.
        reliability = .25 if flag else 1.0 if reviewed else .5
        effective = len(observed) * reliability
        weight = effective / (effective + 400)
        raw = observed.coverage.eq("man").mean()
        man = weight * raw + (1 - weight) * league_man if len(observed) else league_man
        row = dict(team=team, coverage_data_label=LABEL, source_season=2025,
            coach_change_flag=flag, coaching_review_status="reviewed" if reviewed else "unreviewed",
            prior_reliability=reliability, observed_dropbacks=len(observed),
            coverage_fill_rate=len(observed) / len(own) if len(own) else np.nan,
            raw_man_rate=raw, raw_zone_rate=1-raw, league_man_rate=league_man,
            prior_team_weight=weight, man_rate=man, zone_rate=1-man,
            shell_note="Coverage-call mix; pre-snap shell is not separately observed")
        mix = own.loc[own.coverage_call.ne("")].coverage_call.value_counts(normalize=True)
        for call in league_calls.index:
            row["coverage_mix_" + call.lower()] = (weight * mix.get(call, 0) +
                                                   (1-weight) * league_calls[call])
        # Honest shell PROXIES based on reported coverage calls, not new tracking.
        mapping = {"COVER_0":"zero_high", "COVER_1":"single_high", "COVER_3":"single_high",
                   "COVER_2":"two_high", "2_MAN":"two_high", "COVER_4":"two_high",
                   "COVER_6":"two_high", "COVER_9":"two_high"}
        for shell in ("zero_high", "single_high", "two_high"):
            row["shell_proxy_" + shell] = sum(row.get("coverage_mix_"+c.lower(), 0)
                                               for c, group in mapping.items() if group == shell)
        rows.append(row)
    return pd.DataFrame(rows)


def player_splits(frames, *, positions=None, settings=None):
    settings = settings or json.loads((config.PROJECT_ROOT / "data/overrides/coverage_split_settings.json").read_text())
    for key in ("min_receiver_targets", "min_qb_attempts"):
        if not isinstance(settings[key], int) or settings[key] < 1:
            raise ValueError("Coverage opportunity thresholds must be positive integers")
    if positions is None:
        positions = {}
        for year in range(2022, 2026):
            roster = cached("rosters", year)
            if not roster.empty:
                positions.update(roster.dropna(subset=["gsis_id"]).set_index("gsis_id").position.to_dict())
    frames = [x for x in frames if not x.empty]
    if not frames:
        return pd.DataFrame()
    p = pd.concat(frames, ignore_index=True)
    attempts = num(p, "pass_attempt").eq(1) & num(p, "sack").ne(1)
    rows = []
    for role, idcol, namecol, pseudo in (
        ("Receiver", "receiver_player_id", "receiver_player_name", 100),
        ("QB", "passer_player_id", "passer_player_name", 200)):
        a = p.loc[attempts & p[idcol].notna()].copy()
        a["yards"] = (num(a, "yards_gained").where(num(a, "complete_pass").eq(1), 0)
                      if role == "Receiver" else num(a, "passing_yards").fillna(0))
        for pid, all_plays in a.groupby(idcol):
            position = positions.get(pid)
            minimum = settings["min_receiver_targets" if role == "Receiver" else "min_qb_attempts"]
            if (len(all_plays) < minimum or
                (role == "Receiver" and position not in settings["receiver_positions"]) or
                (role == "QB" and position != "QB")):
                continue
            overall = all_plays.yards.mean()
            for coverage in ("man", "zone"):
                group = all_plays.loc[all_plays.coverage.eq(coverage)]
                count = len(group)
                row = dict(player_id=pid, player_name=all_plays[namecol].dropna().iloc[-1],
                    role=role, position=position, minimum_overall_opportunities=minimum,
                    metric="Yards per target" if role == "Receiver" else "Yards per attempt",
                    coverage=coverage, coverage_data_label=PLAYER_LABEL,
                    split_source_seasons="2022-2025", opportunities=count,
                    overall_opportunities=len(all_plays), overall_yards_per_opportunity=overall,
                    raw_yards_per_opportunity=group.yards.mean(),
                    shrinkage_pseudo_opportunities=pseudo, split_weight=count/(count+pseudo),
                    shrunk_yards_per_opportunity=(group.yards.sum()+pseudo*overall)/(count+pseudo),
                    yards_per_route=np.nan,
                    route_note="Route column describes a target route; complete player-route denominators unavailable")
                rows.append(row)
    return pd.DataFrame(rows)


def build(teams):
    frames = [coverage_plays(y) for y in range(2022, 2026)]
    latest = frames[-1]
    if latest.empty:
        raise ValueError("2025 participation/PBP unavailable; cannot create coverage priors")
    return defense_profiles(latest, teams, coach_config(teams)), player_splits(frames)
