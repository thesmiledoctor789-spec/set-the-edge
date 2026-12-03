"""Private uploaded coverage research. No model or public-publishing consumers."""
import argparse
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path

import numpy as np
import pandas as pd

from src import config
from src.engine_tables import num, scrimmage

EXTERNAL = config.PROJECT_ROOT / "data/external"
RATES = ("man_rate", "zone_rate", "middle_closed_rate", "middle_open_rate")
ALL_RATES = (*RATES, "man_zone_other_rate", "shell_other_rate")
TEAMS = set("ARI ATL BAL BUF CAR CHI CIN CLE DAL DEN DET GB HOU IND JAX KC LA LAC LV MIA MIN NE NO NYG NYJ PHI PIT SEA SF TB TEN WAS".split())
LABEL = "2026 uploaded coverage blended with 2025 participation"
PLAYER_LABEL = "Based on 2022-2025 coverage data"
SHELLS = {"COVER_1": "middle_closed_rate", "COVER_3": "middle_closed_rate",
          "COVER_2": "middle_open_rate", "2_MAN": "middle_open_rate",
          "COVER_4": "middle_open_rate", "COVER_6": "middle_open_rate", "COVER_9": "middle_open_rate"}


def csv_frame(content):
    frame = pd.read_csv(io.BytesIO(content), keep_default_na=False)
    if "team" not in frame:
        raise ValueError("Coverage CSV requires a team column")
    frame["team"] = frame.team.astype(str).str.strip().str.upper().replace({"LAR": "LA", "WSH": "WAS", "JAC": "JAX"})
    if frame.team.duplicated().any() or not set(frame.team).issubset(TEAMS):
        raise ValueError("Duplicate or unknown coverage team")
    return frame


def validate_coverage(content):
    frame = csv_frame(content)
    if set(frame.team) != TEAMS or not set(RATES).issubset(frame):
        raise ValueError("Coverage CSV must have all 32 teams and all four rate columns")
    for column in RATES:
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
        if frame[column].isna().any() or not frame[column].between(0, 100).all():
            raise ValueError(f"{column}: expected finite percentages from 0 to 100")
        frame[column] /= 100
    for first, second, other in (("man_rate", "zone_rate", "man_zone_other_rate"),
                                  ("middle_closed_rate", "middle_open_rate", "shell_other_rate")):
        remainder = 1 - frame[first] - frame[second]
        if remainder.lt(-1e-9).any():
            raise ValueError(f"{first} + {second} exceeds 100%; rates will not be renormalized")
        frame[other] = remainder.clip(lower=0)
    return frame


def validate_dc(content):
    frame = csv_frame(content)
    if not {"new_defensive_coordinator", "changed_since_2025"}.issubset(frame):
        raise ValueError("DC CSV requires new_defensive_coordinator and changed_since_2025")
    flags = frame.changed_since_2025.astype(str).str.strip().str.lower()
    if not flags.isin(["true", "false", "1", "0", "yes", "no"]).all():
        raise ValueError("DC change flags must be true/false")
    frame["changed_since_2025"] = flags.isin(["true", "1", "yes"])
    return frame


def provenance():
    """Detect replacements, retaining the original load timestamp for unchanged bytes."""
    path = EXTERNAL / "coverage_provenance.json"
    meta = json.loads(path.read_text()) if path.exists() else {}
    for name in ("coverage_2026.csv", "dc_changes_2026.csv"):
        source = EXTERNAL / name
        if not source.exists():
            raise ValueError(f"Private coverage input missing: {source}")
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        if meta.get(name, {}).get("sha256") != digest:
            meta[name] = dict(sha256=digest, loaded_at=datetime.now(timezone.utc).isoformat(),
                              privacy="Private admin research only; never publish")
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(meta, indent=2))
    temp.replace(path)
    return meta


def install(coverage_file=None, dc_file=None):
    """Validate both candidate inputs before replacing either canonical file."""
    candidates = {}
    for name, source, validator in (("coverage_2026.csv", coverage_file, validate_coverage),
                                    ("dc_changes_2026.csv", dc_file, validate_dc)):
        path = Path(source) if source else EXTERNAL / name
        if not path.exists():
            raise ValueError(f"Missing {name}; supply it on first import")
        content = path.read_bytes()
        validator(content)
        candidates[name] = content
    EXTERNAL.mkdir(parents=True, exist_ok=True)
    for name, content in candidates.items():
        target = EXTERNAL / name
        if not target.exists() or target.read_bytes() != content:
            temp = target.with_suffix(".tmp")
            temp.write_bytes(content)
            temp.replace(target)
    return provenance()


def calibrated_rates(uploaded, historical):
    """Common league-mean shifts preserve ranks in BOTH complementary categories.

    The supplied other mass stays fixed. Fail rather than clip if a future
    upload cannot support this rank-preserving transformation.
    """
    result = uploaded.copy()
    for primary, complement, other in (
        ("man_rate", "zone_rate", "man_zone_other_rate"),
        ("middle_closed_rate", "middle_open_rate", "shell_other_rate")):
        source = uploaded[primary].to_numpy(float)
        available = (1-uploaded[other]).to_numpy(float)
        target = historical[primary].mean()
        shifted = source + target - source.mean()
        if (not np.isfinite(target) or np.any(shifted < -1e-9) or
                np.any(shifted > available+1e-9)):
            raise ValueError(f"Cannot map {primary} to historical mean while preserving other")
        result[primary] = shifted
        result[complement] = available-result[primary]
    return result


def profiles(historical, current, teams):
    """Sample-proxy blend with deliberately small, visible historical effective N."""
    source = EXTERNAL / "coverage_2026.csv"
    if not source.exists():
        return pd.DataFrame(), pd.DataFrame()
    uploaded = validate_coverage(source.read_bytes()).set_index("team")
    changes = validate_dc((EXTERNAL / "dc_changes_2026.csv").read_bytes()).set_index("team")
    meta = provenance()
    h = historical.copy()
    calls = h.get("part__defense_coverage_type", pd.Series("", index=h.index)).fillna("").str.upper()
    raw = h.get("part__defense_man_zone_type", pd.Series("", index=h.index)).fillna("").str.strip()
    charted = raw.ne("") | calls.ne("")
    h["coverage_call"] = calls
    h = h.loc[charted]
    historical_rates = []
    for team in sorted(teams):
        old = h.loc[h.defteam.eq(team)]
        historical_rates.append(dict(team=team, man_rate=old.coverage.eq("man").mean(),
            middle_closed_rate=old.coverage_call.map(SHELLS).eq("middle_closed_rate").mean()))
    calibrated = calibrated_rates(uploaded.loc[sorted(teams)],
                                  pd.DataFrame(historical_rates).set_index("team"))
    proxy = current.loc[scrimmage(current) & num(current, "qb_dropback").eq(1)].groupby("defteam").size()
    rows = []
    for team in sorted(teams):
        old = h.loc[h.defteam.eq(team)]
        n_old, n_current = len(old), int(proxy.get(team, 0))
        if not n_old:
            raise ValueError(f"No 2025 charted defensive dropbacks for {team}; refusing invented prior")
        dc = changes.loc[team] if team in changes.index else {}
        dc_changed = bool(dc.get("changed_since_2025", False))
        cap = 5 if dc_changed else 50
        prior_n = min(n_old, cap)
        weight = n_current / (n_current + prior_n)
        previous = {
            "man_rate": old.coverage.eq("man").mean(),
            "zone_rate": old.coverage.eq("zone").mean(),
            "middle_closed_rate": old.coverage_call.map(SHELLS).eq("middle_closed_rate").mean(),
            "middle_open_rate": old.coverage_call.map(SHELLS).eq("middle_open_rate").mean(),
        }
        previous["man_zone_other_rate"] = 1 - previous["man_rate"] - previous["zone_rate"]
        previous["shell_other_rate"] = 1 - previous["middle_closed_rate"] - previous["middle_open_rate"]
        row = dict(team=team, coverage_data_label=LABEL, private_research_only=True,
            uploaded_at=meta["coverage_2026.csv"]["loaded_at"], coverage_sha256=meta["coverage_2026.csv"]["sha256"],
            dc_uploaded_at=meta["dc_changes_2026.csv"]["loaded_at"],
            dc_sha256=meta["dc_changes_2026.csv"]["sha256"],
            dc_changed=dc_changed, new_defensive_coordinator=dc.get("new_defensive_coordinator", ""),
            charted_dropbacks_2025=n_old, defensive_dropback_proxy_2026=n_current,
            effective_prior_dropbacks_2025=prior_n, weight_2026=weight, weight_2025=1-weight,
            sample_size_basis="2026 PBP defensive dropbacks: proxy, not actual uploaded charted sample",
            sample_through_week=int(current.week.max()),
            shell_comparison_note="2025 shell = coverage-call proxy; uploaded 2026 shell definition not independently verified",
            timing_note="Current uploaded season-to-date snapshot; not historical publication-time availability")
        for rate in ALL_RATES:
            row["profile_2025_" + rate] = previous[rate]
            row["uploaded_2026_" + rate] = float(uploaded.loc[team, rate])
            row["calibrated_2026_" + rate] = float(calibrated.loc[team, rate])
            row["blended_2026_" + rate] = weight * calibrated.loc[team, rate] + (1-weight) * previous[rate]
            row["change_pp_" + rate] = 100 * (row["blended_2026_" + rate] - previous[rate])
        row["largest_change_pp"] = max(abs(row["change_pp_" + r]) for r in RATES)
        row["scale_calibration"] = "Common league-mean shifts; ranks in both categories and uploaded other preserved"
        rows.append(row)
    result = pd.DataFrame(rows)
    changes = result[["team", "dc_changed", "new_defensive_coordinator", "weight_2026",
                      "largest_change_pp", *["change_pp_" + r for r in ALL_RATES]]].sort_values(
                          "largest_change_pp", ascending=False).reset_index(drop=True)
    changes.insert(0, "change_rank", np.arange(1, len(changes)+1))
    return result, changes


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--coverage-file", type=Path)
    parser.add_argument("--dc-file", type=Path)
    args = parser.parse_args()
    install(args.coverage_file, args.dc_file)
    from src.engine_audit import run
    run(2026)
