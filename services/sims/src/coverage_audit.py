"""Audit source coverage only; these charting fields never enter any model."""

import pandas as pd

from src import config
from src.data_loader import DataUnavailableError, load_dataset

FIELDS = {
    "man_zone": ("defense_man_zone_type", "man_zone", "man_zone_type"),
    "coverage_shell": ("defense_coverage_type", "coverage_type", "coverage_shell"),
    "pass_rushers": ("number_of_pass_rushers", "n_pass_rushers"),
    "blitzers": ("n_blitzers", "number_of_blitzers"),
    "pressure": ("was_pressure", "is_pressure", "pressure"),
    "time_to_throw": ("time_to_throw",),
    "routes": ("route", "route_type", "receiver_route"),
    "receiver_alignment": ("receiver_alignment", "receiver_location", "alignment"),
    "offensive_personnel": ("offense_personnel", "offensive_personnel"),
    "defenders_in_box": ("defenders_in_box", "n_defense_box"),
}


def observed(series):
    result = series.notna()
    if pd.api.types.is_string_dtype(series) or series.dtype == object:
        result &= ~series.astype(str).str.strip().str.lower().isin(
            ["", "na", "n/a", "nan", "none", "null", "unknown", "not charted", "unavailable"])
    return result


def audit(end_season=None):
    rows = []
    end_season = config.CURRENT_SEASON if end_season is None else end_season
    for season in range(2016, end_season + 1):
        for source in ("participation", "ftn_charting"):
            try:
                frame = load_dataset(source, season).to_pandas()
                error = ""
                print(f"{source} {season}: {len(frame):,} source rows", flush=True)
            except DataUnavailableError as exc:
                frame, error = pd.DataFrame(), str(exc)
                print(f"{source} {season}: unavailable", flush=True)
            for label, names in FIELDS.items():
                col = next((name for name in names if name in frame), None)
                filled = int(observed(frame[col]).sum()) if col else 0
                rows.append(dict(
                    season=season, source=source, source_available=not frame.empty,
                    source_rows=len(frame), field=label, source_column=col or "",
                    filled_rows=filled, fill_rate=filled / len(frame) if len(frame) else float("nan"),
                    denominator="all source rows (not total NFL plays)",
                    note=error or ("column absent" if col is None else "non-null/non-unknown; false and zero count as observed"),
                ))
    result = pd.DataFrame(rows)
    config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    result.to_csv(config.PROCESSED_DIR / "coverage_data_audit.csv", index=False)
    print(result.pivot_table(index=["season", "source"], columns="field", values="fill_rate",
                             dropna=False).to_string())
    return result


if __name__ == "__main__":
    audit()
