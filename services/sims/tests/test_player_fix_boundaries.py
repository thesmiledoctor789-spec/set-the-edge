"""Historical cutoffs and calibration boundaries for the fix round."""

import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from src.player_priors import attach_depth
from src.player_usage import COUNTS, EXTRA, SHARES, PlayerData


def test_weekly_depth_is_strictly_prior_week():
    history = pd.DataFrame(dict(season=[2023]*4, week=[1, 2, 3, 4],
                                player_id=["p"]*4, team=["GB"]*4, depth_rank=[99.]*4))
    depth = pd.DataFrame(dict(player_id=["p", "p"], team_code=["GB", "GB"],
                              gsis_id=["p", "p"], week=[1, 3], depth_team=[1., 2.]))
    depth = depth.drop(columns="player_id")
    result = attach_depth(history, depth)
    assert result.depth_rank.tolist() == [99., 1., 1., 2.]


def test_timestamped_depth_never_backdates_future_capture(monkeypatch):
    from src import player_priors
    history = pd.DataFrame(dict(season=[2025, 2025], week=[1, 2], player_id=["p", "p"],
                                team=["GB", "GB"], depth_rank=[99., 99.]))
    depth = pd.DataFrame(dict(gsis_id=["p", "p"], team_code=["GB", "GB"], team=["GB", "GB"],
        dt=["2026-03-01T00:00Z", "2025-09-20T00:00Z"], pos_rank=[1., 2.]))
    depth["_captured"] = pd.to_datetime(depth.dt, utc=True)
    schedule = pd.DataFrame(dict(week=[1, 2], cutoff=pd.to_datetime(["2025-09-14", "2025-09-21"], utc=True)))
    monkeypatch.setattr(player_priors, "load_dataset", lambda *a, **k: SimpleNamespace(to_pandas=lambda: schedule))
    monkeypatch.setattr(player_priors, "kickoff_time", lambda row: row.cutoff)
    assert attach_depth(history, depth).depth_rank.tolist() == [99., 2.]


def test_established_usage_receives_less_shrinkage_than_thin_usage():
    fields = set(COUNTS) | set(EXTRA) | {d for _, d in SHARES.values()}
    def row(year, week):
        return {**dict.fromkeys(fields, 0.), "season": year, "week": week,
            "tick": (year-2017)*20+week, "player_id": "p", "team": "GB", "position": "WR",
            "role": "WR1", "prior_key": "WR:1", "snap_share": .8, "targets": 8., "team_targets": 30.}
    recent = [row(2025, week) for week in range(1, 11)]
    earlier = [row(year, week) for year in range(2017, 2024) for week in range(1, 17)]
    roster = pd.DataFrame([dict(season=2026, week=2, team="GB", player_id="p",
                                player_name="Player", position="WR", status="ACT")])
    depth = pd.DataFrame(columns=["season", "team_code", "club_code", "week", "gsis_id", "depth_team"])
    priors = pd.DataFrame([dict(role="WR:1", target_share=.05, carry_share=0., snap_share=.4)]).set_index("role")
    estimates = []
    for history in (recent, earlier+recent):
        data = PlayerData(pd.DataFrame(history), roster, depth, pd.DataFrame())
        data._prior_cache[2026] = priors
        estimates.append(data.snapshot(2026, 2, "GB", "2026-09-20T00:00Z").iloc[0])
    thin, established = estimates
    assert established.usage_reliability > thin.usage_reliability
    assert abs(established.target_share-8/30) < abs(thin.target_share-8/30)


def test_dispersion_artifact_rejects_holdout_training(tmp_path, monkeypatch):
    from src import player_tuning
    from src.data_loader import DataUnavailableError
    path = tmp_path / "dispersion.json"
    monkeypatch.setattr(player_tuning, "PATH", path)
    path.write_text(json.dumps(dict(signature=player_tuning.signature(), training_seasons=[2024, 2025],
                                    concentrations={"WR1": 10.})))
    with pytest.raises(DataUnavailableError, match="training cutoff"):
        player_tuning.load_concentrations()


def test_qb_spell_target_ignores_temporary_gadget_spells(tmp_path, monkeypatch):
    from src import qb_exit, config
    def read(path, **kwargs):
        year = int(Path(path).stem.rsplit("_", 1)[-1])
        game_id = f"{year}_01_A_B"
        if "player_stats" in str(path):
            return pd.DataFrame(dict(player_id=["qb1", "qb2"], position=["QB", "QB"]))
        if "schedules" in str(path):
            return pd.DataFrame([dict(game_id=game_id, home_score=20., away_score=10.)])
        return pd.DataFrame([dict(game_id=game_id, play_id=i, season_type="REG", posteam=team,
            passer_player_id=qb, rusher_player_id=None, pass_attempt=1., qb_scramble=0., two_point_attempt=0.)
            for team, qbs in [("A", ["qb1", "qb2", "qb1"]), ("B", ["qb1", "qb1", "qb2"])]
            for i, qb in enumerate(qbs)])
    monkeypatch.setattr(qb_exit.pd, "read_parquet", read)
    monkeypatch.setattr(qb_exit, "PATH", tmp_path/"spells.csv")
    monkeypatch.setattr(config, "PROCESSED_DIR", tmp_path)
    spells = qb_exit.fit_spells()
    assert spells.loc[spells.team.eq("A"), "full_game"].all()
    assert not spells.loc[spells.team.eq("B"), "full_game"].any()
    np.testing.assert_allclose(spells.loc[spells.team.eq("B"), "starter_fraction"], 2/3)
