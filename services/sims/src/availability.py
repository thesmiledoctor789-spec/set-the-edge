"""Roster-wide missing personnel, with explicitly labeled historical zero-snap proxy."""

from functools import lru_cache
import json

import numpy as np
import pandas as pd

from src import config
from src.data_loader import DataUnavailableError, load_dataset
from src.player_usage import name_key, regular

UNIT_MAP = {
    "T": "OT", "OT": "OT", "LT": "OT", "RT": "OT", "G": "OG", "OG": "OG",
    "LG": "OG", "RG": "OG", "C": "C", "DE": "EDGE", "EDGE": "EDGE", "OLB": "EDGE",
    "DT": "IDL", "NT": "IDL", "DL": "IDL", "IDL": "IDL", "LB": "LB", "ILB": "LB",
    "MLB": "LB", "CB": "CB", "DB": "CB", "S": "S", "SS": "S", "FS": "S",
    "QB": "QB", "WR": "WR", "TE": "TE", "RB": "RB", "FB": "RB",
}
UNITS = ("OT", "OG", "C", "EDGE", "IDL", "LB", "CB", "S", "QB", "RB", "WR", "TE")
OFFENSE = ("OL", "QB", "RB", "WR", "TE")
DEFENSE = ("EDGE", "IDL", "LB", "CB", "S")
MODEL_UNITS = OFFENSE + DEFENSE


def completed_team_weeks(schedule):
    complete = schedule.dropna(subset=["home_score", "away_score"])
    return {(int(g.week), config.TEAM_ALIASES.get(team, team))
            for g in complete.itertuples() for team in (g.home_team, g.away_team)}


def covered_snap_weeks(snaps):
    s = snaps.copy()
    s["team"] = s.team.replace(config.TEAM_ALIASES)
    totals = s.groupby(["week", "team"])[["offense_pct", "defense_pct"]].sum()
    return set(totals.loc[totals.offense_pct.gt(0) & totals.defense_pct.gt(0)].index)


def require_snap_coverage(snaps, schedule, season):
    """Missing team-week feeds must never masquerade as zero-player snaps."""
    missing = completed_team_weeks(schedule)-covered_snap_weeks(snaps)
    if missing:
        raise DataUnavailableError(
            f"Missing complete offense/defense PFR snap counts for {season}: "
            + ", ".join(f"week {week} {team}" for week,team in sorted(missing))
            + ". Wait for publication or refresh snap_counts; no inactive proxy inferred.")


def contract_records():
    """Contract histories, not today's top-level latest contract, supply signed-year APY."""
    path = config.RAW_DIR / "contracts.parquet"
    if not path.exists():
        import nflreadpy
        try:
            nflreadpy.load_contracts().write_parquet(path)
        except Exception as exc:
            return pd.DataFrame(), f"expected snaps only; contract source unavailable: {type(exc).__name__}"
    data = pd.read_parquet(path)
    rows = []
    for player in data.itertuples(index=False):
        if pd.isna(player.gsis_id):
            continue
        for record in player.contract_history if player.contract_history is not None else []:
            year, apy = record.get("year_signed"), record.get("apy")
            if year is not None and apy is not None and np.isfinite(float(apy)) and float(apy) > 0:
                rows.append(dict(player_id=player.gsis_id, position=player.position,
                                 year_signed=int(year), apy=float(apy)))
    return pd.DataFrame(rows), "contract-history APY percentile; signed strictly before forecast season; unknown players use weight 1"


class Availability:
    def __init__(self, history, rosters, injuries, contracts=None, quality_source="expected snaps only"):
        self.history, self.rosters, self.injuries = history, rosters, injuries
        self.contracts = contracts if contracts is not None else pd.DataFrame()
        self.quality_source = quality_source
        self.cache, self.quality_cache = {}, {}
        self._groups = {key: group for key, group in history.groupby(["season", "week", "team"], sort=False)}
        self._rosters = {key: group for key, group in rosters.groupby(["season", "team"], sort=False)}

    def quality(self, season):
        if season not in self.quality_cache:
            if self.contracts.empty:
                values = pd.Series(dtype=float)
            else:
                c = self.contracts.loc[self.contracts.year_signed.lt(season)].sort_values("year_signed")
                c = c.drop_duplicates("player_id", keep="last").copy()
                c["quality_weight"] = c.groupby("position").apy.rank(pct=True)
                values = c.set_index("player_id").quality_weight
            self.quality_cache[season] = values
        return self.quality_cache[season]

    def snapshot(self, season, week, team, *, historical=True, overrides=None):
        key = (season, week, team, historical)
        if historical and key in self.cache:
            return self.cache[key].copy()
        if historical:
            result = self._groups.get((season, week, team), pd.DataFrame()).copy()
            if result.empty:
                raise ValueError(f"No historical availability roster: {season}/{week}/{team}")
            result["is_out"] = result.expected_snap_share.gt(0) & result.snap_share.eq(0)
            result["availability_source"] = "historical_zero_snap_proxy_not_archived_inactives"
        else:
            roster = self._rosters.get((season, team), pd.DataFrame())
            roster = roster.loc[roster.week.le(week)]
            if roster.empty:
                raise ValueError(f"No live roster for {season}/{week}/{team}")
            result = roster.loc[roster.week.eq(roster.week.max())].copy()
            past = self.history.loc[self.history.player_id.isin(result.player_id)
                & ((self.history.season.lt(season)) | (self.history.season.eq(season) & self.history.week.lt(week)))].copy()
            tick = (season-2017)*20+week
            past["_weight"] = np.exp2(-(tick-past.tick)/config.PLAYER_HALF_LIFE_WEEKS)
            weighted = (past.snap_share*past._weight).groupby(past.player_id).sum()
            weight = past.groupby("player_id")._weight.sum()
            result["expected_snap_share"] = result.player_id.map(weighted/weight).fillna(0).clip(0, 1)
            inj = self.injuries.loc[self.injuries.season.eq(season) & self.injuries.week.le(week)
                & self.injuries.team.replace(config.TEAM_ALIASES).eq(team)].copy()
            report_week = int(inj.week.max()) if len(inj) else 0
            inj = inj.loc[inj.week.eq(report_week)].drop_duplicates("gsis_id", keep="last")
            result["injury_status"] = result.player_id.map(inj.set_index("gsis_id").report_status).fillna("")
            statuses = ["out", "doubtful", "ir", "injured reserve"]
            if not config.PLAYER_QUESTIONABLE_PLAYS:
                statuses.append("questionable")
            result["is_out"] = result.injury_status.str.lower().isin(statuses) | result.status.isin(["IR", "RES"])
            result["availability_source"] = f"live injury report week {report_week}; roster reserves"
        result["quality_weight"] = result.player_id.map(self.quality(season)).fillna(1.)
        result["quality_source"] = np.where(result.player_id.isin(self.quality(season).index),
            "prior-signed-contract APY percentile", "expected snaps only (weight=1)")
        if not historical and overrides is not None and not overrides.empty:
            chosen = overrides.loc[overrides.season.eq(season) & overrides.week.eq(week) & overrides.team.eq(team)]
            for row in chosen.itertuples(index=False):
                mask = result.player_name.map(name_key).eq(row.name_key)
                if mask.sum() != 1:
                    raise ValueError(f"Availability override does not uniquely match {team}: {row.player_name}")
                result.loc[mask, "is_out"] = row.status == "out"
                result.loc[mask, "availability_source"] = "user_override"
                tier = getattr(row, "tier", "")
                if tier:
                    result.loc[mask, "quality_weight"] = config.AVAILABILITY_TIER_WEIGHTS[tier]
                    result.loc[mask, "quality_source"] = "user_tier_" + tier
        result["missing_index"] = result.expected_snap_share * result.quality_weight * result.is_out
        result["cb1_out"] = 0.
        corners = result.loc[result.unit.eq("CB") & result.expected_snap_share.gt(0)]
        if not corners.empty:
            best = (corners.expected_snap_share*corners.quality_weight).idxmax()
            result.loc[best, "cb1_out"] = float(result.loc[best, "is_out"])
        if historical:
            self.cache[key] = result
        return result.copy()

    def indices(self, season, week, team, **kwargs):
        if kwargs.get("historical", True):
            if not hasattr(self, "_index_map"):
                self.table()
            if (season, week, team) not in self._index_map:
                raise ValueError(f"No historical availability indices: {season}/{week}/{team}")
            return dict(self._index_map[(season, week, team)])
        p = self.snapshot(season, week, team, **kwargs)
        sums = p.groupby("unit").missing_index.sum()
        result = {unit: float(sums.get(unit, 0)) for unit in UNITS}
        result["OL"] = result["OT"]+result["OG"]+result["C"]
        result["cb1_out"] = float(p.cb1_out.sum())
        return result

    def table(self):
        if hasattr(self, "_table"):
            return self._table.copy()
        h = self.history[["season", "week", "team", "player_id", "unit", "snap_share", "expected_snap_share"]].copy()
        h["quality"] = 1.
        for season, group in h.groupby("season", sort=False):
            h.loc[group.index, "quality"] = group.player_id.map(self.quality(season)).fillna(1.)
        h["score"] = h.expected_snap_share*h.quality
        h["missing"] = h.score*h.snap_share.eq(0)
        keys = ["season", "week", "team"]
        table = h.groupby(keys+["unit"]).missing.sum().unstack("unit").reindex(columns=UNITS, fill_value=0).fillna(0)
        table["OL"] = table.OT+table.OG+table.C
        cb = h.loc[h.unit.eq("CB") & h.expected_snap_share.gt(0)]
        best = cb.groupby(keys).score.idxmax()
        missing_cb1 = h.loc[best].set_index(keys).snap_share.eq(0).astype(float)
        table["cb1_out"] = missing_cb1.reindex(table.index).fillna(0)
        self._index_map = table.to_dict("index")
        self._table = table.reset_index()
        return self._table.copy()


@lru_cache(maxsize=1)
def load_availability():
    parts, rosters, injuries = [], [], []
    for season in range(2017, config.CURRENT_SEASON+1):
        roster = regular(load_dataset("weekly_rosters", season).to_pandas()).copy()
        roster["player_id"], roster["player_name"] = roster.gsis_id, roster.full_name
        roster["team"] = roster.team.replace(config.TEAM_ALIASES)
        roster["unit"] = roster.depth_chart_position.map(UNIT_MAP).fillna(roster.position.map(UNIT_MAP))
        roster = roster.loc[roster.player_id.notna() & roster.unit.notna()].drop_duplicates(
            ["season", "week", "team", "player_id"], keep="last")
        cols = ["season", "week", "team", "player_id", "player_name", "position", "unit", "status", "pfr_id"]
        rosters.append(roster[cols])
        snap = regular(load_dataset("snap_counts", season,
            refresh_current=season == config.CURRENT_SEASON).to_pandas()).copy()
        schedule = regular(load_dataset("schedules", season).to_pandas())
        required = schedule
        if season == config.CURRENT_SEASON:
            unfinished = schedule.loc[schedule.home_score.isna() | schedule.away_score.isna(), "week"]
            current_week = int(unfinished.min()) if len(unfinished) else 19
            required = schedule.loc[schedule.week.lt(current_week)]
        require_snap_coverage(snap, required, season)
        covered = covered_snap_weeks(snap)
        snap["team"] = snap.team.replace(config.TEAM_ALIASES)
        snap["name_key"] = snap.player.map(name_key)
        snap["snap_share"] = np.where(snap.position.map(UNIT_MAP).isin(DEFENSE), snap.defense_pct, snap.offense_pct)
        snap = snap.groupby(["season", "week", "team", "pfr_player_id"], as_index=False).agg(
            snap_share=("snap_share", "max"), name_key=("name_key", "first"))
        joined = roster[cols].merge(snap.drop(columns="name_key"),
            left_on=["season", "week", "team", "pfr_id"], right_on=["season", "week", "team", "pfr_player_id"],
            how="left", validate="many_to_one")
        fallback = snap.groupby(["season", "week", "team", "name_key"]).snap_share.max()
        lookup = pd.MultiIndex.from_arrays([joined.season, joined.week, joined.team, joined.player_name.map(name_key)])
        joined["snap_share"] = joined.snap_share.fillna(pd.Series(fallback.reindex(lookup).to_numpy(), index=joined.index)).fillna(0).clip(0, 1)
        # Only final games are labeled; current/future rosters are not zero-snap outcomes.
        keys = completed_team_weeks(schedule) & covered
        joined = joined.loc[[(int(w), t) in keys for w, t in zip(joined.week, joined.team)]]
        parts.append(joined)
        injuries.append(load_dataset("injuries", season).to_pandas())
    h = pd.concat(parts, ignore_index=True).sort_values(["season", "week", "player_id", "team"], ignore_index=True)
    h["tick"] = (h.season-2017)*20+h.week
    scale = np.exp2(h.tick/config.PLAYER_HALF_LIFE_WEEKS)
    keys = [h.player_id, h.tick]
    numerator = (h.snap_share*scale).groupby(keys).sum()
    denominator = scale.groupby(keys).sum()
    before_num = numerator.groupby(level=0).cumsum()-numerator
    before_den = denominator.groupby(level=0).cumsum()-denominator
    lookup = pd.MultiIndex.from_frame(h[["player_id", "tick"]])
    h["expected_snap_share"] = (before_num/before_den.replace(0, np.nan)).reindex(lookup).to_numpy()
    h["expected_snap_share"] = h.expected_snap_share.fillna(0).clip(0, 1)
    contracts, source = contract_records()
    result = Availability(h, pd.concat(rosters, ignore_index=True), pd.concat(injuries, ignore_index=True), contracts, source)
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    (config.PROCESSED_DIR/"availability_source.json").write_text(json.dumps(dict(
        quality_source=source, contract_records=len(contracts), historical_rule="expected snaps > 0 and recorded snaps == 0",
        limitation="Zero snaps is a user-approved proxy, not proof of a published pre-kickoff inactive designation.",
        contract_timing="Contract-history signing year strictly before season; current top-level APY and later contracts excluded."), indent=2))
    return result
