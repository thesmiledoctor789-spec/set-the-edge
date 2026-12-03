"""Report-only Phase 9 diagnostics over the frozen Phase 8 predictions."""

import pandas as pd

from src import config


def diagnostic():
    out = config.PROCESSED_DIR
    rows = pd.read_parquet(config.PROJECT_ROOT / "generated-artifacts/phase8_player_rows.parquet")
    labels = pd.read_csv(out / "phase8_qb_diagnosis_games.csv")
    keys = ["game_id", "team", "player_id"]
    selected = labels.loc[~labels.projected_starter_did_not_start, keys]
    selected = selected.merge(rows.loc[rows.role.eq("QB") & rows.meaningful_pre_game],
                              on=keys, validate="one_to_one")
    results = []
    for year in [None, *sorted(selected.season.unique())]:
        group = selected if year is None else selected.loc[selected.season.eq(year)]
        for stat in ("pass_yards", "rush_yards"):
            error = group[stat + "_median"] - group[stat + "_actual"]
            results.append(dict(season="2024–2026" if year is None else str(year),
                stat=stat, n=len(group), bias=error.mean(), mae=error.abs().mean(),
                coverage=group[stat + "_actual"].between(group[stat + "_p10"],
                                                       group[stat + "_p90"]).mean()))
    effects = pd.read_csv(out / "phase8_unit_effects.csv")
    season = int(effects.prediction_season.max())
    wanted = {("sacks", "own_OL"), ("passing_yards", "own_OL"), ("sacks", "opp_EDGE"),
              ("passing_yards", "opp_CB"), ("points", "own_OL"), ("points", "opp_CB")}
    units = effects.loc[effects.prediction_season.eq(season) & pd.Series(
        [(r.target, r.feature) in wanted for r in effects.itertuples()], index=effects.index)].copy()
    return {"qb": pd.DataFrame(results), "units": units}


def main():
    result = diagnostic()
    for name, frame in result.items():
        print(f"\n{name.upper()}\n{frame.to_string(index=False)}")
        frame.to_csv(config.PROCESSED_DIR / f"phase9_{name}_diagnostic.csv", index=False)
    report = config.PROJECT_ROOT / "reports/phase9_diagnostic.md"
    report.write_text("# Phase 9: report-only diagnostic\n\n"
        "Frozen Phase 8 forecasts, original pre-game QB identities, restricted after the fact "
        "to projected starters who actually started. This is a conditional diagnostic, not "
        "a fair replacement for the full pre-game evaluation. Bias is median minus actual. "
        "Coverage is the inclusive p10–p90 interval. No fit, model configuration, or forecast changed. "
        "Historical unit availability retains the authorized outcome-derived zero-snap proxy; "
        "it is not archived pre-kickoff inactive information.\n\n"
        "## QB yards\n\n```\n" + result["qb"].to_string(index=False) + "\n```\n\n"
        "## Latest fitted unit effects\n\nPositive missing index means more personnel absent. "
        "Effects are target units per +1 missing-unit index, conditional ridge associations, "
        "not causal estimates. Sacks are sacks taken by the offense. Points here are the "
        "stat-head coefficient, not the separately reconciled margin/total score change.\n\n```\n"
        + result["units"].to_string(index=False) + "\n```\n")


if __name__ == "__main__":
    main()
