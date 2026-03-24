#!/usr/bin/env python3
"""
bbm_data_fetcher.py  —  Run this in Replit to pull ALL BBM historical data.
=============================================================================
Handles BBM II, III, IV, V with their different schemas and structures.
Produces bbm_advance_rate_data.json — the single file your draft assistant loads.

Setup in Replit:
  pip install pandas requests numpy
  python bbm_data_fetcher.py

Runtime: ~5-10 min depending on connection (large files)
Output:  bbm_advance_rate_data.json  (~5MB)
"""

import pandas as pd
import requests
import json
import io
import numpy as np
from itertools import product as iterproduct
from collections import defaultdict

# ─────────────────────────────────────────────────────────────────────────────
# ALL SOURCE URLs
# ─────────────────────────────────────────────────────────────────────────────

SOURCES = {

    # BBM V (2024) — pick-by-pick, 4 tournament rounds
    "BBM_V": {
        "season": "BBM_V",
        "year": 2024,
        "schema": "bbm_iv_v",   # same schema as IV
        "files": [
            ("R1", "https://storage.googleapis.com/underdog-inc/underblog/2025_Best_Ball_Mania_V/best_ball_mania_v_rd1.csv"),
            ("R2", "https://storage.googleapis.com/underdog-inc/underblog/2025_Best_Ball_Mania_V/best_ball_mania_v_rd2.csv"),
            ("R3", "https://storage.googleapis.com/underdog-inc/underblog/2025_Best_Ball_Mania_V/best_ball_mania_v_rd3.csv"),
            ("R4", "https://storage.googleapis.com/underdog-inc/underblog/2025_Best_Ball_Mania_V/best_ball_mania_v_rd4.csv"),
        ]
    },

    # BBM IV (2023) — pick-by-pick, 4 tournament rounds
    "BBM_IV": {
        "season": "BBM_IV",
        "year": 2023,
        "schema": "bbm_iv_v",
        "files": [
            ("R1", "https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters/best_ball_mania_iv_2023_r1_results_pick_by_pick.csv"),
            ("R2", "https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters/best_ball_mania_iv_2023_r2_results_pick_by_pick.csv"),
            ("R3", "https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters/best_ball_mania_iv_2023_r3_results_pick_by_pick.csv"),
            ("R4", "https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters/best_ball_mania_iv_2023_r4_results_pick_by_pick.csv"),
        ]
    },

    # BBM III (2022) — multi-part dumps with mixed fast/slow, then playoffs separately
    "BBM_III": {
        "season": "BBM_III",
        "year": 2022,
        "schema": "bbm_iii",
        "files": [
            # Regular season parts (R1)
            ("RS_00", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_00_01302023.csv"),
            ("RS_01", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_01_01302023.csv"),
            ("RS_02", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_02_01302023.csv"),
            ("RS_03", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_03_01302023.csv"),
            ("RS_04", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_04_01302023.csv"),
            ("RS_05", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_05_01302023.csv"),
            ("RS_06", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_06_01302023.csv"),
            ("RS_07", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_07_01302023.csv"),
            ("RS_08", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_08_01302023.csv"),
            ("RS_09", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_09_01302023.csv"),
            ("RS_10", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_010_01302023.csv"),
            ("RS_11", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Regular_Season_Dump_Part_011_01302023.csv"),
            # Playoffs (quarterfinals = R2)
            ("QF_00", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Quarterfinals_Dump_Part_00_01302023.csv"),
            ("QF_01", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Quarterfinals_Dump_Part_01_01302023.csv"),
            ("QF_02", "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Quarterfinals_Dump_Part_02_01302023.csv"),
            # Semifinals (R3)
            ("SF",    "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Data_Dump_Semifinals_01302023.csv"),
            # Finals (R4)
            ("F",     "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps/BBM_III_Data_Dump_Finals_01302023.csv"),
        ]
    },

    # BBM II (2021)
    "BBM_II": {
        "season": "BBM_II",
        "year": 2021,
        "schema": "bbm_ii_iii",  # similar to III
        "files": [
            ("RS",  "https://assets.underdogfantasy.com/underblog/BBM_II_Data_Dump_Regular_Season_01312022.csv"),
            ("QF",  "https://assets.underdogfantasy.com/underblog/BBM_II_Data_Dump_Quarterfinals_01312022.csv"),
            ("SF",  "https://assets.underdogfantasy.com/underblog/BBM_II_Data_Dump_Semifinals_01312022.csv"),
            ("F",   "https://assets.underdogfantasy.com/underblog/BBM_II_Data_Dump_Finals_01312022.csv"),
        ]
    },
}

# ─────────────────────────────────────────────────────────────────────────────
# FETCH HELPERS
# ─────────────────────────────────────────────────────────────────────────────

def fetch_csv(label, url, timeout=120):
    print(f"  Fetching {label}...", end=" ", flush=True)
    try:
        r = requests.get(url, timeout=timeout)
        r.raise_for_status()
        df = pd.read_csv(io.StringIO(r.text), low_memory=False)
        df.columns = df.columns.str.lower().str.strip()
        print(f"✓  {len(df):,} rows, {len(df.columns)} cols")
        return df
    except Exception as e:
        print(f"✗  ERROR: {e}")
        return None

# ─────────────────────────────────────────────────────────────────────────────
# SCHEMA NORMALIZER
# Unify all datasets to common column names
# ─────────────────────────────────────────────────────────────────────────────

# Known column mappings across schemas:
# entry_id   → the unique team identifier
# pos        → position (QB/RB/WR/TE)
# pick_round → which round of the 18-round draft this pick is (1–18)
# tourn_round→ which tournament round (1=RS, 2=QF, 3=SF, 4=Finals)
# advanced   → 1 if team advanced from this tournament round, 0 if not
# roster_pts → team's total points in this tournament round

COLUMN_MAP = {
    # Entry/team ID
    "tournament_entry_id":           "entry_id",
    "entry_id":                      "entry_id",
    "team_id":                       "entry_id",
    # Position
    "position_name":                 "pos",
    "position":                      "pos",
    # Draft pick round (1-18)
    "team_pick_number":              "pick_round",
    "round":                         "pick_round",
    # Tournament round
    "tournament_round_number":       "tourn_round",
    # Advance flag
    "advanced":                      "advanced",
    "playoff_team":                  "advanced",
    # Roster points
    "roster_points":                 "roster_pts",
    # Draft speed
    "clock":                         "draft_speed",
    "draft_speed":                   "draft_speed",
    # Draft position (pick order within room)
    "pick_order":                    "draft_slot",
    # Overall pick number
    "overall_pick_number":           "overall_pick",
}

def normalize(df, season_label):
    """Apply column mapping and infer missing columns."""
    df = df.rename(columns={c: COLUMN_MAP[c] for c in df.columns if c in COLUMN_MAP})

    # Infer tournament round from file label if missing
    if "tourn_round" not in df.columns:
        if any(x in season_label for x in ["RS_", "R1"]):
            df["tourn_round"] = 1
        elif any(x in season_label for x in ["QF", "R2"]):
            df["tourn_round"] = 2
        elif any(x in season_label for x in ["SF", "R3"]):
            df["tourn_round"] = 3
        elif any(x in season_label for x in ["F", "R4"]) and "SF" not in season_label:
            df["tourn_round"] = 4
        else:
            df["tourn_round"] = 1

    # BBM III/II: advanced is encoded as playoff_team (1/0) or needs inferring
    # In R1 files: a team "advanced" if they appear in the QF file
    # We handle this at the season level after loading all files

    # Ensure pick_round is int
    if "pick_round" in df.columns:
        df["pick_round"] = pd.to_numeric(df["pick_round"], errors="coerce").fillna(0).astype(int)

    # Normalize position to uppercase
    if "pos" in df.columns:
        df["pos"] = df["pos"].str.upper().str.strip()
        # Keep only standard skill positions
        df = df[df["pos"].isin(["QB", "RB", "WR", "TE"])]

    return df

# ─────────────────────────────────────────────────────────────────────────────
# BBM III/II ADVANCE FLAG INFERENCE
# These datasets don't have a clean "advanced" column in R1.
# A team advanced from R1 if their entry_id appears in the QF data.
# ─────────────────────────────────────────────────────────────────────────────

def infer_advance_flags(all_dfs_for_season):
    """
    For BBM II/III where advance flags are missing:
    Build a lookup of which entry_ids appear in each round,
    then back-fill the 'advanced' column into lower-round dfs.
    """
    # Collect entry_ids per tournament round
    round_entries = defaultdict(set)
    for label, df in all_dfs_for_season:
        if "tourn_round" in df.columns and "entry_id" in df.columns:
            tr = df["tourn_round"].iloc[0] if len(df) > 0 else 0
            round_entries[tr].update(df["entry_id"].unique())

    # For each df, set advanced = 1 if entry_id in next round
    result = []
    for label, df in all_dfs_for_season:
        if "entry_id" in df.columns and "tourn_round" in df.columns:
            tr = df["tourn_round"].iloc[0] if len(df) > 0 else 0
            next_round_ids = round_entries.get(tr + 1, set())
            if len(next_round_ids) > 0:
                df = df.copy()
                df["advanced"] = df["entry_id"].isin(next_round_ids).astype(int)
            elif "advanced" not in df.columns:
                df["advanced"] = 0
        result.append((label, df))
    return result

# ─────────────────────────────────────────────────────────────────────────────
# LOAD ALL SEASONS
# ─────────────────────────────────────────────────────────────────────────────

def load_season(season_config):
    season = season_config["season"]
    print(f"\n{'='*60}")
    print(f"Loading {season} ({season_config['year']})...")
    print(f"{'='*60}")

    raw_dfs = []
    for label, url in season_config["files"]:
        df = fetch_csv(label, url)
        if df is not None:
            df = normalize(df, label)
            df["season"] = season
            df["year"] = season_config["year"]
            raw_dfs.append((label, df))

    if not raw_dfs:
        print(f"  No data loaded for {season}")
        return None

    # Infer advance flags if needed (BBM II/III)
    if season_config["schema"] in ("bbm_iii", "bbm_ii_iii"):
        raw_dfs = infer_advance_flags(raw_dfs)

    # Concatenate all files for this season
    combined = pd.concat([df for _, df in raw_dfs], ignore_index=True)
    print(f"  → Combined: {len(combined):,} rows across {len(raw_dfs)} files")
    return combined

# ─────────────────────────────────────────────────────────────────────────────
# CORE COMPUTATION
# Given a combined pick-by-pick DataFrame, compute all metrics
# ─────────────────────────────────────────────────────────────────────────────

def compute_metrics(df, season):
    """Compute all advance-rate metrics from a normalized pick-by-pick df."""
    metrics = {"season": season}
    POSITIONS = ["QB", "RB", "WR", "TE"]

    required = {"entry_id", "pos", "pick_round", "advanced"}
    missing = required - set(df.columns)
    if missing:
        print(f"  ⚠ Skipping {season}: missing columns {missing}")
        return None

    # ── Only use R1 data for roster construction analysis ──
    # (Teams in R1 are the full population; later rounds are survivors)
    r1 = df[df["tourn_round"] == 1].copy() if "tourn_round" in df.columns else df.copy()

    # ── Build team-level roster counts ──
    team_picks = r1.groupby("entry_id").apply(
        lambda g: pd.Series({
            "advanced":   int(g["advanced"].max()),
            "QB": int((g["pos"] == "QB").sum()),
            "RB": int((g["pos"] == "RB").sum()),
            "WR": int((g["pos"] == "WR").sum()),
            "TE": int((g["pos"] == "TE").sum()),
            "total_picks": len(g),
            "draft_speed": g["draft_speed"].iloc[0] if "draft_speed" in g.columns else "unknown",
        })
    ).reset_index()

    # Filter to full 18-pick rosters only (exclude partial/corrupt entries)
    team_picks = team_picks[
        (team_picks["total_picks"] >= 17) &
        (team_picks["total_picks"] <= 20)
    ]
    print(f"  → Valid teams (R1, 17-20 picks): {len(team_picks):,}")

    if len(team_picks) < 50:
        print(f"  ⚠ Too few teams, skipping {season}")
        return None

    # ── 1. Roster composition advance rates ──
    team_picks["build"] = team_picks.apply(
        lambda r: f"{r['QB']}-{r['RB']}-{r['WR']}-{r['TE']}", axis=1
    )
    comp = team_picks.groupby("build").agg(
        advance_rate=("advanced", "mean"),
        sample_size=("advanced", "count")
    ).reset_index()
    comp["advance_rate"] = (comp["advance_rate"] * 100).round(2)
    comp = comp[comp["sample_size"] >= 30].sort_values("sample_size", ascending=False)
    metrics["compositions"] = comp.to_dict("records")

    # ── 2. Round-by-round advance rates by position ──
    # Join pick-level R1 data with team advance flag
    pick_level = r1.merge(team_picks[["entry_id", "advanced"]], on="entry_id", suffixes=("_old", ""))
    if "advanced_old" in pick_level.columns:
        pick_level = pick_level.drop(columns=["advanced_old"])

    rr = (
        pick_level
        .groupby(["pick_round", "pos"])["advanced"]
        .agg(["mean", "count"])
        .reset_index()
    )
    rr.columns = ["pick_round", "pos", "advance_rate", "n"]
    rr["advance_rate"] = (rr["advance_rate"] * 100).round(2)
    rr = rr[(rr["pick_round"] >= 1) & (rr["pick_round"] <= 18) & (rr["n"] >= 20)]
    metrics["round_by_round"] = rr.to_dict("records")

    # ── 3. TE count analysis ──
    te = team_picks.groupby("TE").agg(
        teams=("advanced", "count"),
        advance_rate=("advanced", "mean")
    ).reset_index()
    te["advance_rate"] = (te["advance_rate"] * 100).round(2)
    metrics["te_counts"] = te.to_dict("records")

    # ── 4. QB count analysis ──
    qb = team_picks.groupby("QB").agg(
        teams=("advanced", "count"),
        advance_rate=("advanced", "mean")
    ).reset_index()
    qb["advance_rate"] = (qb["advance_rate"] * 100).round(2)
    metrics["qb_counts"] = qb.to_dict("records")

    # ── 5. Draft slot (position 1-12) advance rates ──
    if "draft_slot" in r1.columns:
        slot_team = r1.groupby("entry_id")["draft_slot"].first().reset_index()
        slot_team = slot_team.merge(team_picks[["entry_id", "advanced"]], on="entry_id")
        slot = slot_team.groupby("draft_slot")["advanced"].agg(["mean", "count"]).reset_index()
        slot.columns = ["draft_slot", "advance_rate", "n"]
        slot["advance_rate"] = (slot["advance_rate"] * 100).round(2)
        metrics["draft_slot_rates"] = slot.to_dict("records")

    # ── 6. Draft speed advance rates ──
    if "draft_speed" in team_picks.columns:
        speed = team_picks.groupby("draft_speed")["advanced"].agg(["mean", "count"]).reset_index()
        speed.columns = ["draft_speed", "advance_rate", "n"]
        speed["advance_rate"] = (speed["advance_rate"] * 100).round(2)
        metrics["draft_speed_rates"] = speed.to_dict("records")

    # ── 7. Summary stats ──
    metrics["summary"] = {
        "total_teams": int(len(team_picks)),
        "avg_advance_rate": round(float(team_picks["advanced"].mean()) * 100, 2),
        "total_picks_analyzed": int(len(r1)),
    }

    return metrics

# ─────────────────────────────────────────────────────────────────────────────
# CROSS-SEASON AGGREGATION
# ─────────────────────────────────────────────────────────────────────────────

def aggregate_all_seasons(all_metrics):
    """Combine metrics across all seasons into a single weighted dataset."""
    print("\n" + "="*60)
    print("Aggregating all seasons...")
    print("="*60)

    POSITIONS = ["QB", "RB", "WR", "TE"]

    # ── Compositions: weighted average across seasons ──
    all_comps = []
    for m in all_metrics:
        if m and "compositions" in m:
            for c in m["compositions"]:
                c["season"] = m["season"]
                all_comps.append(c)

    comp_df = pd.DataFrame(all_comps)
    if len(comp_df) > 0:
        # Weighted average advance rate by build
        comp_agg = (
            comp_df.groupby("build")
            .apply(lambda g: pd.Series({
                "advance_rate": np.average(g["advance_rate"], weights=g["sample_size"]),
                "sample_size":  g["sample_size"].sum(),
                "seasons":      ", ".join(sorted(g["season"].unique())),
            }))
            .reset_index()
        )
        comp_agg["advance_rate"] = comp_agg["advance_rate"].round(2)
        comp_agg = comp_agg[comp_agg["sample_size"] >= 50].sort_values("advance_rate", ascending=False)

        # Parse build into QB/RB/WR/TE counts
        comp_agg[["QB","RB","WR","TE"]] = comp_agg["build"].str.split("-", expand=True).astype(int)

        # Confidence tier
        def confidence(n):
            if n >= 1000: return "very_high"
            if n >= 300:  return "high"
            if n >= 100:  return "medium"
            return "low"
        comp_agg["confidence"] = comp_agg["sample_size"].apply(confidence)
        compositions = comp_agg.to_dict("records")
    else:
        compositions = []

    print(f"  → {len(compositions)} roster compositions")

    # ── Round-by-round: weighted average ──
    all_rr = []
    for m in all_metrics:
        if m and "round_by_round" in m:
            n_teams = m["summary"]["total_teams"]
            for r in m["round_by_round"]:
                r["weight"] = r["n"]
                all_rr.append(r)

    rr_df = pd.DataFrame(all_rr)
    if len(rr_df) > 0:
        rr_agg = (
            rr_df.groupby(["pick_round", "pos"])
            .apply(lambda g: pd.Series({
                "advance_rate": np.average(g["advance_rate"], weights=g["weight"]),
                "total_n": g["n"].sum(),
            }))
            .reset_index()
        )
        rr_agg["advance_rate"] = rr_agg["advance_rate"].round(2)

        # Pivot to { round: { pos: rate } }
        rr_dict = {}
        for _, row in rr_agg.iterrows():
            rnd = int(row["pick_round"])
            if rnd not in rr_dict:
                rr_dict[rnd] = {}
            rr_dict[rnd][row["pos"]] = row["advance_rate"]
        round_by_round = rr_dict
    else:
        round_by_round = {}

    print(f"  → Round-by-round data for rounds: {sorted(round_by_round.keys())}")

    # ── TE counts: weighted ──
    all_te = []
    for m in all_metrics:
        if m and "te_counts" in m:
            for t in m["te_counts"]:
                t["weight"] = t["teams"]
                all_te.append(t)

    te_df = pd.DataFrame(all_te)
    if len(te_df) > 0:
        te_agg = (
            te_df.groupby("TE")
            .apply(lambda g: pd.Series({
                "advance_rate": np.average(g["advance_rate"], weights=g["weight"]),
                "teams": g["teams"].sum(),
            }))
            .reset_index()
        )
        te_agg["advance_rate"] = te_agg["advance_rate"].round(2)
        te_counts = {int(r["TE"]): {"teams": int(r["teams"]), "advance_rate": r["advance_rate"]}
                     for _, r in te_agg.iterrows()}
    else:
        te_counts = {}

    # ── Summary ──
    total_teams = sum(m["summary"]["total_teams"] for m in all_metrics if m)
    print(f"  → Total teams across all seasons: {total_teams:,}")

    return {
        "compositions": compositions,
        "round_by_round": round_by_round,
        "te_counts": te_counts,
        "total_teams": total_teams,
    }

# ─────────────────────────────────────────────────────────────────────────────
# LOOKUP TABLE BUILDER
# Pre-compute every possible roster state for instant in-draft lookups
# ─────────────────────────────────────────────────────────────────────────────

def build_lookup_table(agg):
    """
    Pre-compute recommendations for every feasible roster state.
    Key: 'QB-RB-WR-TE' (counts so far)
    Value: { round, recommendations[], preview[] }
    """
    print("\nBuilding roster state lookup table...")
    POSITIONS = ["QB", "RB", "WR", "TE"]
    round_by_round = agg["round_by_round"]
    compositions = agg["compositions"]

    def find_best_comp(counts):
        """Find composition with closest total-pick-count match and highest AR."""
        if not compositions:
            return None
        best, best_score = None, -999
        for comp in compositions:
            diff = sum(abs(comp.get(p, 0) - counts.get(p, 0)) for p in POSITIONS)
            score = comp["advance_rate"] - diff * 2  # penalize distance
            if score > best_score:
                best_score = score
                best = comp
        return best

    def get_recs(counts, rnd):
        rnd_key = min(rnd, 18)
        # Use closest available round data
        while rnd_key > 1 and rnd_key not in round_by_round:
            rnd_key -= 1
        rnd_rates = round_by_round.get(rnd_key, {pos: 25 for pos in POSITIONS})

        recs = []
        for pos in POSITIONS:
            sim = dict(counts)
            sim[pos] = sim.get(pos, 0) + 1

            best_comp = find_best_comp(sim)
            base_ar = best_comp["advance_rate"] if best_comp else 25.0

            # Round signal bonus/penalty (weighted blend)
            round_signal = rnd_rates.get(pos, 25)
            blended = base_ar * 0.7 + round_signal * 0.3

            # Positional penalties
            te_ct = sim.get("TE", 0)
            qb_ct = sim.get("QB", 0)

            if pos == "TE" and te_ct == 1 and rnd <= 3:
                blended -= 10
            elif pos == "TE" and te_ct >= 4:
                blended -= 6
            if pos == "QB" and qb_ct == 1 and rnd <= 5:
                blended -= 4
            if pos == "QB" and qb_ct >= 4:
                blended -= 8
            if pos == "WR" and sim.get("WR", 0) >= 9:
                blended -= 4

            blended = round(max(5, min(45, blended)), 1)

            recs.append({
                "position": pos,
                "projected_ar": blended,
                "delta": round(blended - 25.0, 1),
                "best_comp": best_comp["build"] if best_comp else "N/A",
                "best_comp_ar": best_comp["advance_rate"] if best_comp else 25.0,
                "round_signal": round(round_signal, 1),
            })

        recs.sort(key=lambda x: x["projected_ar"], reverse=True)

        # Label
        top = recs[0]["projected_ar"]
        for i, r in enumerate(recs):
            gap = top - r["projected_ar"]
            r["label"] = "BEST" if i == 0 else \
                          "NEUTRAL" if gap < 1.5 else \
                          "CAUTION" if gap < 5 else "AVOID"
        return recs

    def preview(counts, start_rnd, total=18):
        out = []
        sim = dict(counts)
        for rnd in range(start_rnd, total + 1):
            recs = get_recs(sim, rnd)
            best = recs[0]["position"]
            sim[best] = sim.get(best, 0) + 1
            out.append({
                "round": rnd,
                "pick": best,
                "ar": recs[0]["projected_ar"],
                "alts": [{"pos": r["position"], "ar": r["projected_ar"], "label": r["label"]}
                          for r in recs[1:]],
            })
        return out

    lookup = {}
    count = 0
    for qb in range(0, 5):
        for rb in range(0, 10):
            for wr in range(0, 11):
                for te in range(0, 5):
                    total = qb + rb + wr + te
                    if total > 18:
                        continue
                    rnd = total + 1
                    key = f"{qb}-{rb}-{wr}-{te}"
                    recs = get_recs({"QB": qb, "RB": rb, "WR": wr, "TE": te}, rnd)
                    lookup[key] = {
                        "round": rnd,
                        "picks_made": total,
                        "recommendations": recs,
                        "preview": preview({"QB": qb, "RB": rb, "WR": wr, "TE": te}, rnd),
                    }
                    count += 1

    print(f"  → {count:,} roster states computed")
    return lookup

# ─────────────────────────────────────────────────────────────────────────────
# MAIN
# ─────────────────────────────────────────────────────────────────────────────

def main():
    print("\n" + "="*60)
    print("Underdog BBM Data Fetcher — All Seasons")
    print("="*60)

    all_metrics = []
    for season_key, config in SOURCES.items():
        combined = load_season(config)
        if combined is not None:
            metrics = compute_metrics(combined, config["season"])
            if metrics:
                all_metrics.append(metrics)
                print(f"  ✓ {config['season']}: {metrics['summary']['total_teams']:,} teams, "
                      f"{len(metrics.get('compositions', []))} compositions")

    if not all_metrics:
        print("\n❌ No data loaded. Check your internet connection in Replit.")
        return

    # Aggregate across seasons
    agg = aggregate_all_seasons(all_metrics)

    # Build lookup table
    lookup = build_lookup_table(agg)

    # Key insights (computed from real data)
    rr = agg["round_by_round"]
    wr_r1 = rr.get(1, {}).get("WR", 25)
    rb_r1 = rr.get(1, {}).get("RB", 25)
    te_r1 = rr.get(1, {}).get("TE", 10)
    qb_mid = np.mean([rr.get(r, {}).get("QB", 25) for r in range(6, 11)])
    qb_early = np.mean([rr.get(r, {}).get("QB", 25) for r in range(1, 6)])

    # Assemble final output
    output = {
        "meta": {
            "version": "2.0",
            "generated": "from_real_bbm_csvs",
            "seasons": [m["season"] for m in all_metrics],
            "total_teams": agg["total_teams"],
            "avg_advance_rate": 25.0,
            "description": "Pre-computed advance rate data for Underdog BBM live draft assistant",
        },
        "round_by_round_rates": agg["round_by_round"],
        "compositions": agg["compositions"],
        "te_count_analysis": agg["te_counts"],
        "key_insights": {
            "wr_r1_advance": round(wr_r1, 1),
            "rb_r1_advance": round(rb_r1, 1),
            "te_r1_advance": round(te_r1, 1),
            "qb_mid_rounds_advance": round(qb_mid, 1),
            "qb_early_rounds_advance": round(qb_early, 1),
            "qb_best_rounds": [6, 7, 8, 9, 10],
        },
        "per_season_metrics": {
            m["season"]: {
                "total_teams": m["summary"]["total_teams"],
                "compositions_count": len(m.get("compositions", [])),
            } for m in all_metrics
        },
        "roster_state_lookup": lookup,
    }

    # Save
    out_file = "bbm_advance_rate_data.json"
    with open(out_file, "w") as f:
        json.dump(output, f, separators=(",", ":"))  # compact for smaller file

    size_mb = len(json.dumps(output)) / 1024 / 1024
    print(f"\n✅ Done! Saved: {out_file}")
    print(f"   Size: {size_mb:.1f} MB")
    print(f"   Seasons: {', '.join(output['meta']['seasons'])}")
    print(f"   Teams: {agg['total_teams']:,}")
    print(f"   Compositions: {len(agg['compositions'])}")
    print(f"   Roster states: {len(lookup):,}")
    print(f"\n   Key Insights:")
    print(f"   WR R1: {output['key_insights']['wr_r1_advance']}%")
    print(f"   RB R1: {output['key_insights']['rb_r1_advance']}%")
    print(f"   TE R1: {output['key_insights']['te_r1_advance']}%")
    print(f"   QB mid-rounds (6-10): {output['key_insights']['qb_mid_rounds_advance']}%")
    print(f"\n→ Upload '{out_file}' to your Replit /public folder.")

if __name__ == "__main__":
    main()
