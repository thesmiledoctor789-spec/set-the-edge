"""Upcoming player projections on top of saved paired team simulations."""

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

from src import config
from src.data_loader import DataUnavailableError, PLAYER_DATASETS, load_dataset
from src.odds import utc_now
from src.player_availability import availability, load_player_overrides, redistribute
from src.player_efficiency import PlayerEfficiency
from src.player_sim import allocate, summarize_players
from src.player_usage import assign_roles, build_history, name_key
from src.prediction_log import kickoff_time
from src.simulation import game_seed


def starting_qb_match(players, qb_name):
    matching = players.player_name.map(name_key).eq(name_key(qb_name)) & ~players.is_out
    if matching.sum()==0 and "." in str(qb_name):
        initial,surname=str(qb_name).split(".",1)
        if len(initial)==1:
            matching=players.player_name.map(
                lambda name: str(name).split()[0][:1].casefold()==initial.casefold()
                and name_key(" ".join(str(name).split()[1:]))==name_key(surname)
            ) & players.position.eq("QB") & ~players.is_out
    return matching


def prepare_team(data, efficiency, *, season, week, team, opponent, qb_name,
                 cutoff, historical=False, overrides=None, seed=None, identity_only=False,
                 allocation_sink=None):
    players = data.snapshot(season, week, team, cutoff)
    skill_overrides = overrides
    if overrides is not None and not overrides.empty:
        skill_overrides = overrides.loc[overrides.name_key.isin(players.player_name.map(name_key))]
    players = availability(players, data, season, week, historical=historical, overrides=skill_overrides)
    # PBP starter labels can be initial.surname while rosters use full names.
    # Resolve only a unique same-initial/surname QB; never choose a replacement.
    matching = starting_qb_match(players, qb_name)
    fallback = False
    if matching.sum() != 1:
        if not historical:
            raise DataUnavailableError(f"{team}: assumed QB {qb_name} unavailable/not uniquely on roster; review QB override.")
        # Historical replacement uses ONLY prior usage and as-of depth, never
        # target-game attempts or actual starter. Preserve this diagnostic.
        available = players.loc[players.position.eq("QB") & ~players.is_out].sort_values(
            ["depth_rank", "attempts", "player_id"], ascending=[True, False, True])
        if available.empty:
            raise DataUnavailableError(f"{team}: no as-of available historical QB.")
        matching = players.player_id.eq(available.iloc[0].player_id)
        fallback = True
    qb_id = players.loc[matching, "player_id"].iloc[0]
    players["is_starting_qb"] = players.player_id.eq(qb_id)
    backup = players.position.eq("QB") & ~players.is_starting_qb
    for col in ("target_share", "carry_share", "red_zone_target_share", "red_zone_carry_share", "goal_line_carry_share"):
        players.loc[backup, col] = 0.
        if "_unscaled_" + col in players:
            players.loc[backup, "_unscaled_" + col] = 0.
    players.loc[players.position.eq("QB"), ["target_share", "red_zone_target_share"]] = 0.
    if identity_only:
        return players, pd.DataFrame(), fallback
    active = assign_roles(players.loc[~players.is_out])
    for col in ("role", "usage_rank", "committee", "prior_key"):
        players.loc[active.index, col] = active[col]
    players = efficiency.adjust(players, opponent, season, week)
    if getattr(efficiency, "availability_layer", None) is not None:
        players = efficiency.adjust_cb(players, opponent, season, week, historical=historical, overrides=overrides)
    from src.qb_rushing_profile import apply as individual_qb_rushing
    players = individual_qb_rushing(players, data, season, week)
    for col in ("scramble_yards_per_carry", "designed_yards_per_carry"):
        players["_individual_" + col] = players[col]
    if allocation_sink is not None:
        # Read-only copy for the admin workload preview; the sim never passes it.
        allocation_sink.append(players.copy())
    players, redistribution = redistribute(players)
    from src.situational_usage import POLICIES
    if "situational_usage_status" in players and players.situational_usage_status.isin(POLICIES).any():
        for row in ([] if overrides is None else overrides.to_dict("records")):
            shares = row.get("situational_shares")
            if isinstance(shares,dict):
                match = players.player_name.map(name_key).eq(name_key(row["player_name"])) & ~players.is_out
                for key,value in shares.items():
                    players.loc[match,key] = float(value)
        for situation in ("inside5","inside10","short","two_minute","redzone"):
            for kind in ("carries","targets"):
                col = f"{situation}_{kind}_share"
                players[col] *= players.share_multiplier
                players.loc[players.is_out | backup,col] = 0.
                total = players[col].sum()
                if total:
                    players[col] /= total
        # TD allocation uses the same active situational roles as the engine.
        players["goal_line_carry_share"] = players.inside5_carries_share
        players["red_zone_carry_share"] = players.redzone_carries_share
        players["red_zone_target_share"] = players.redzone_targets_share
    return players, redistribution, fallback


def project_prepared(players, team_draws, *, season, week, team, opponent,
                     fallback=False, seed=None, concentrations=None, phase8=False, calibration=None,
                     distribution_sink=None, joint_sink=None, shadow_sink=None):
    from src.qb_exit import exit_model, backup_index
    model = dict(exit_model(season) if calibration is None else calibration["exit_model"])
    if phase8:
        from src.qb_bias import start_probability, rushing_efficiencies
        model["start_probability"] = (start_probability(season, fallback) if calibration is None
                                      else calibration["start_probability"][bool(fallback)])
        players = rushing_efficiencies(players, season,
            priors=None if calibration is None else calibration["rushing_priors"])
        for col in ("scramble_yards_per_carry", "designed_yards_per_carry"):
            source = "_individual_" + col
            if source in players:
                mask = players.position.eq("QB") & players[source].notna()
                players.loc[mask, col] = players.loc[mask, source]
    if concentrations is None:
        from src.player_tuning import load_concentrations
        concentrations = load_concentrations()
    players = players.copy()
    starter = int(players.index[players.is_starting_qb][0])
    backup = backup_index(players)
    exposure = model.get("start_probability", 1.) * (model["full_game_probability"] + (1-model["full_game_probability"]) * float(np.mean(model["exit_fractions"])))
    players["projected_snap_share"] = players.snap_share.where(~players.is_out, 0.)
    players["projected_usage"] = (players.target_share * team_draws.pass_attempts.mean()
                                  + players.carry_share * team_draws.rush_attempts.mean())
    full_qb_usage = team_draws.pass_attempts.mean() + players.loc[starter, "carry_share"] * team_draws.rush_attempts.mean()
    players.loc[players.position.eq("QB"), ["projected_snap_share", "projected_usage"]] = 0.
    players.loc[starter, ["projected_snap_share", "projected_usage"]] = [exposure, full_qb_usage * exposure]
    if backup is not None:
        players.loc[backup, ["projected_snap_share", "projected_usage"]] = [1-exposure, full_qb_usage*(1-exposure)]
    players["meaningful_pre_game"] = (~players.is_out
        & players.projected_snap_share.ge(config.PLAYER_MEANINGFUL_SNAP_SHARE)
        & players.projected_usage.ge(config.PLAYER_MIN_PROJECTED_USAGE))
    draws = allocate(team_draws, players, seed=game_seed(f"{season}_{week}_{team}", seed),
                     concentrations=concentrations, qb_exit=model, two_part_rushing=phase8 and config.QB_TWO_PART_RUSHING)
    output = summarize_players(players, draws)
    if shadow_sink is not None:
        capture_shadow_draws(players, draws, shadow_sink)
    if joint_sink is not None:
        for column, player in enumerate(players.to_dict("records")):
            joint_sink[str(player["player_id"])] = {
                stat: draws[key][:, column].copy()
                for stat, key in (("passing_yards", "pass_yards"), ("rushing_yards", "rush_yards"),
                                  ("receiving_yards", "receiving_yards"), ("receptions", "receptions"),
                                  ("passing_tds","pass_tds"),("rushing_tds","rush_tds"),
                                  ("receiving_tds","receiving_tds"))}
    if distribution_sink is not None:
        # Capture the existing draws, without another RNG call or any parameter change.
        from src.simlab_leans import empirical
        for column, player in enumerate(players.to_dict("records")):
            distribution_sink[str(player["player_id"])] = {
                stat: empirical(draws[key][:, column])
                for stat, key in (("passing_yards", "pass_yards"), ("rushing_yards", "rush_yards"),
                                  ("receiving_yards", "receiving_yards"), ("receptions", "receptions"),
                                  ("passing_tds","pass_tds"),("rushing_tds","rush_tds"),
                                  ("receiving_tds","receiving_tds"))}
            captured = distribution_sink[str(player["player_id"])]
            for stat, key in (("passing_attempts","pass_attempts"),("completions","completions"),
                              ("interceptions","ints"),("rushing_attempts","rush_attempts")):
                captured[stat] = empirical(draws[key][:,column])
            captured["rush_rec_yards"] = empirical(draws["rush_yards"][:,column]+draws["receiving_yards"][:,column])
            captured["pass_rush_yards"] = empirical(draws["pass_yards"][:,column]+draws["rush_yards"][:,column])
    output["opponent"] = opponent
    output["qb_asof_replacement"] = fallback
    output["usage_max_season"] = players.usage_max_season
    output["usage_max_week"] = players.usage_max_week
    output["passing_yards_basis"] = "gross_excludes_sack_losses"
    output["draws"] = len(team_draws)
    output["qb_full_game_probability"] = model["full_game_probability"]
    output["qb_start_probability"] = model.get("start_probability", 1.)
    completions = draws["completions"].sum(axis=1)
    return output, completions


def capture_shadow_draws(players, draws, sink):
    """Observe existing allocations privately; no RNG or output mutation."""
    fields = (("passing_yards", "pass_yards"), ("rushing_yards", "rush_yards"),
              ("receiving_yards", "receiving_yards"), ("receptions", "receptions"),
              ("carries", "rush_attempts"), ("targets", "targets"), ("completions", "completions"),
              ("passing_tds", "pass_tds"), ("rushing_tds", "rush_tds"), ("receiving_tds", "receiving_tds"))
    for column, player in enumerate(players.to_dict("records")):
        values = {stat: draws[key][:, column].copy() for stat, key in fields}
        values["anytime_td"] = values["rushing_tds"]+values["receiving_tds"]
        sink[str(player["player_id"])] = values


def project_team(data, efficiency, team_draws, *, season, week, team, opponent, qb_name,
                 cutoff, historical=False, overrides=None, seed=None, concentrations=None, phase8=False,
                 calibration=None, distribution_sink=None, joint_sink=None, shadow_sink=None):
    players, redistribution, fallback = prepare_team(data, efficiency, season=season, week=week,
        team=team, opponent=opponent, qb_name=qb_name, cutoff=cutoff, historical=historical, overrides=overrides)
    output, completions = project_prepared(players, team_draws, season=season, week=week, team=team,
        opponent=opponent, fallback=fallback, seed=seed, concentrations=concentrations, phase8=phase8,
        calibration=calibration, distribution_sink=distribution_sink, joint_sink=joint_sink, shadow_sink=shadow_sink)
    return output, redistribution, completions


def print_top(summary):
    for (game, team), players in summary.groupby(["game_id", "team"], sort=False):
        active = players.loc[~players.is_out].copy()
        active["volume"] = active.receiving_yards_mean + active.rush_yards_mean + .1 * active.pass_yards_mean
        top = active.nlargest(6, "volume")
        print(f"\n{game} - {team} top players")
        print(top[["player_name", "role", "pass_yards_mean", "rush_yards_mean", "receptions_mean",
                   "receiving_yards_mean", "rush_tds_mean", "receiving_tds_mean"]].to_string(index=False, float_format=lambda x: f"{x:.2f}"))


def project_week(season, week):
    started = time.perf_counter()
    metadata = json.loads((config.PROCESSED_DIR / "simulation_run.json").read_text())
    if metadata.get("status") != "complete" or metadata.get("season") != season or metadata.get("week") != week:
        raise DataUnavailableError("No complete matching team simulation. Run src.simulate after prior-week data is complete.")
    from src.model_version import model_version
    if config.AVAILABILITY_ENABLED and metadata.get("model_version") != model_version():
        raise DataUnavailableError("Team simulation model version does not match Phase 8; rebuild it first.")
    from src.player_data import require_prior_player_week
    require_prior_player_week(season, week, refresh_current=True)
    raw_path = config.PROCESSED_DIR / f"simulations_week_{week}.parquet"
    game_ids = pd.read_parquet(raw_path, columns=["game_id"]).game_id.drop_duplicates().tolist()
    summary = pd.read_csv(config.PROCESSED_DIR / f"simulation_week_{week}_summary.csv").set_index("game_id")
    for dataset in (*PLAYER_DATASETS, "snap_counts"):
        load_dataset(dataset, season, refresh_current=True)
    data = build_history(season)
    from src.availability_effects import load_effects
    effects = load_effects() if config.AVAILABILITY_ENABLED else None
    efficiency = PlayerEfficiency(data, availability_layer=effects.layer, team_predictions=effects.teams) if effects else PlayerEfficiency(data)
    baseline_efficiency = PlayerEfficiency(data) if effects else None
    counterfactual_path = config.PROJECT_ROOT/"generated-artifacts"/f"availability_counterfactual_week_{week}.parquet"
    if effects and not counterfactual_path.exists():
        raise DataUnavailableError("Missing matched availability counterfactual team draws; rebuild simulation.")
    overrides = load_player_overrides()
    schedule = pd.read_parquet(config.RAW_DIR / f"schedules_{season}.parquet").set_index("game_id")
    output, transfers, line_changes = [], [], []
    import tempfile
    import pyarrow as pa
    import pyarrow.parquet as pq
    chunk_folder = tempfile.TemporaryDirectory(prefix="player-totals-")
    chunks = []
    for game_id in game_ids:
        game_draws = pd.read_parquet(raw_path, filters=[("game_id", "=", game_id)])
        counterfactual = pd.read_parquet(counterfactual_path, filters=[("game_id", "=", game_id)]) if effects else None
        fixture = schedule.loc[game_id]
        kickoff = kickoff_time(fixture)
        if kickoff is None or kickoff <= utc_now():
            raise DataUnavailableError(f"Refusing new upcoming player projections at/after kickoff: {game_id}")
        cutoff = min(kickoff, utc_now())
        for side, other in (("home", "away"), ("away", "home")):
            team, opponent = fixture[side + "_team"], fixture[other + "_team"]
            team_draws = game_draws[[c for c in game_draws if c.startswith(side + "_")]].rename(
                columns=lambda c: c.removeprefix(side + "_"))
            projected, redistribution, completions = project_team(
                data, efficiency, team_draws, season=season, week=week, team=team, opponent=opponent,
                qb_name=summary.loc[game_id, side + "_qb_name"], cutoff=cutoff, overrides=overrides, phase8=True,
            )
            if effects:
                cf = counterfactual.loc[counterfactual.game_id.eq(game_id)]
                cf = cf[[c for c in cf if c.startswith(side+"_")]].rename(columns=lambda c:c.removeprefix(side+"_"))
                baseline, _, _ = project_team(data, baseline_efficiency, cf, season=season, week=week,
                    team=team, opponent=opponent, qb_name=summary.loc[game_id, side+"_qb_name"],
                    cutoff=cutoff, overrides=overrides, phase8=True)
                baseline = baseline.set_index("player_id")
                changes = projected[["player_id", "player_name", "role"]].copy()
                changes["game_id"], changes["team"] = game_id, team
                for stat in ("pass_yards", "rush_yards", "receiving_yards", "targets"):
                    changes[stat+"_before"] = changes.player_id.map(baseline[stat+"_mean"])
                    changes[stat+"_after"] = projected[stat+"_mean"].to_numpy()
                    changes[stat+"_adjustment"] = changes[stat+"_after"]-changes[stat+"_before"]
                line_changes.append(changes)
                important = changes.loc[changes[["pass_yards_adjustment", "rush_yards_adjustment",
                                                  "receiving_yards_adjustment"]].abs().max(axis=1).ge(1.)]
                print(f"\n{team} AFFECTED PLAYER LINES - matched-noise availability off/on means:")
                print(important[["player_name", "pass_yards_before", "pass_yards_after", "rush_yards_before",
                                  "rush_yards_after", "receiving_yards_before", "receiving_yards_after"]].to_string(index=False, float_format=lambda x:f"{x:.2f}"))
            projected["game_id"] = game_id
            if projected.injury_report_week.lt(week).any():
                report_week = int(projected.injury_report_week.max())
                print(f"PROVISIONAL AVAILABILITY {team}: latest injury report is week {report_week}, "
                      f"not week {week}; explicit overrides take precedence.", flush=True)
            output.append(projected)
            game_draws[side + "_completions"] = np.asarray(completions, dtype=float)
            if not redistribution.empty:
                redistribution["game_id"], redistribution["team"] = game_id, team
                transfers.append(redistribution)
            for player in projected.loc[projected.is_out, "player_name"]:
                moves = redistribution.loc[redistribution.player_out.eq(player)] if not redistribution.empty else pd.DataFrame()
                if not moves.empty:
                    print(f"OUT {team} {player}: redistributed " +
                          "; ".join(f"{share}: {mass:.3f}" for share, mass in moves.groupby("share").amount.sum().items()), flush=True)
                    recipients = moves.groupby("recipient").amount.sum().nlargest(3)
                    print("  Main recipients: " + ", ".join(recipients.index), flush=True)
                else:
                    print(f"OUT {team} {player}: no projected targets/carries to redistribute.", flush=True)
        chunk = Path(chunk_folder.name)/f"{game_id}.parquet"
        game_draws.to_parquet(chunk, index=False, compression="zstd")
        chunks.append(chunk)
        del game_draws, counterfactual
    if not output:
        raise DataUnavailableError("No future player fixtures to project.")
    projected = pd.concat(output, ignore_index=True)
    if line_changes:
        pd.concat(line_changes, ignore_index=True).to_csv(config.PROCESSED_DIR/f"availability_player_adjustments_week_{week}.csv", index=False)
    projected.to_csv(config.PROCESSED_DIR / f"player_projections_week_{week}.csv", index=False)
    sample_game = min(projected.game_id.unique(), key=lambda g: kickoff_time(schedule.loc[g]))
    sample_path = config.PROCESSED_DIR / f"player_sample_week_{week}.csv"
    projected.loc[projected.game_id.eq(sample_game)].to_csv(sample_path, index=False)
    totals_path = config.PROCESSED_DIR / f"player_team_totals_week_{week}.parquet"
    temporary = totals_path.with_suffix(".parquet.tmp")
    with pq.ParquetWriter(temporary, pq.read_schema(chunks[0]), compression="zstd") as writer:
        for chunk in chunks:
            for batch in pq.ParquetFile(chunk).iter_batches(batch_size=10_000):
                writer.write_table(pa.Table.from_batches([batch]))
    temporary.replace(totals_path)
    chunk_folder.cleanup()
    pd.concat(transfers, ignore_index=True).to_csv(
        config.PROCESSED_DIR / f"player_redistribution_week_{week}.csv", index=False,
    ) if transfers else pd.DataFrame(columns=["player_out", "recipient", "share", "amount"]).to_csv(
        config.PROCESSED_DIR / f"player_redistribution_week_{week}.csv", index=False)
    defenses = []
    for (def_season, def_week), (frame, rushing) in efficiency.defense_cache.items():
        defenses.append(frame)
        rush_frame = rushing.reset_index().rename(columns={"opponent_team": "defense"})
        rush_frame["season"], rush_frame["week"], rush_frame["defense_role"] = def_season, def_week, "RUSH"
        defenses.append(rush_frame)
    pd.concat(defenses, ignore_index=True).to_csv(config.PROCESSED_DIR / f"player_role_defense_week_{week}.csv", index=False)
    status = dict(season=season, week=week, status="complete", players=len(projected), games=projected.game_id.nunique(),
                  model_version=model_version(),
                  draws=config.SIMULATION_DRAWS,
                  runtime_seconds=time.perf_counter()-started, team_conservation_max_error=0,
                  sample_game=sample_game, sample_file=sample_path.name,
                  qb_full_game_probability=float(projected.qb_full_game_probability.iloc[0]),
                  dispersion_training_seasons=[2022, 2023],
                  injury_reports_provisional=bool(projected.injury_report_week.lt(week).any()),
                  as_of=utc_now().isoformat(), passing_yards_basis="gross_excludes_sack_losses")
    (config.PROCESSED_DIR / "player_run.json").write_text(json.dumps(status, indent=2))
    print_top(projected)
    print(json.dumps(status, indent=2))
    return projected


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--season", type=int, default=config.CURRENT_SEASON)
    parser.add_argument("--week", type=int, required=True)
    args = parser.parse_args(argv)
    try:
        project_week(args.season, args.week)
        return 0
    except (DataUnavailableError, ValueError, OSError) as exc:
        print(f"PLAYER PROJECTIONS STOPPED: {exc}")
        config.PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
        (config.PROCESSED_DIR / "player_run.json").write_text(json.dumps(
            dict(season=args.season, week=args.week,
                 status="blocked" if isinstance(exc, DataUnavailableError) else "failed", errors=[str(exc)]), indent=2))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
