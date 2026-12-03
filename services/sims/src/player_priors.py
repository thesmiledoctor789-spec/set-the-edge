"""As-of depth buckets used for individual, not pooled-secondary-role, usage priors."""

import numpy as np
import pandas as pd

from src.data_loader import load_dataset
from src.prediction_log import kickoff_time


def prior_keys(players):
    position = players.position.replace({"FB": "RB"})
    rank = np.maximum(players.usage_rank, players.depth_rank.where(players.depth_rank.lt(99), players.usage_rank))
    bucket = rank.clip(1, 4).astype(int).astype(str)
    keys = position + ":" + bucket
    return keys.where(~players.committee, "RB:committee")


def default_prior_keys():
    for position, roles in (
        ("WR", ["WR1", "WR2", "WR3", "WR4+"]),
        ("RB", ["RB1", "RB2", "RB3+", "RB3+"]),
        ("TE", ["TE1", "TE2", "TE2", "TE2"]),
        ("QB", ["QB"] * 4),
    ):
        for rank, role in enumerate(roles, 1):
            yield f"{position}:{rank}", role
    yield "RB:committee", "RBcommittee"


def attach_depth(history, depth):
    """Attach strictly earlier charts; timestamped charts use the week's first kickoff."""
    result = history.copy()
    if depth.empty:
        return result
    left = result[["player_id", "team", "week"]].copy()
    left["_index"] = np.arange(len(left))
    right = depth.drop(columns=["team"], errors="ignore").rename(
        columns={"gsis_id": "player_id", "team_code": "team"}).copy()
    if "dt" in depth and depth.dt.notna().any():
        schedule = load_dataset("schedules", int(history.season.iloc[0])).to_pandas()
        schedule["_time"] = schedule.apply(kickoff_time, axis=1)
        starts = schedule.groupby("week")._time.min()
        left["_time"] = pd.to_datetime(left.week.map(starts), utc=True)
        right["_time"] = right["_captured"]
        left["_time"] = left["_time"].astype("datetime64[ns, UTC]")
        right["_time"] = right["_time"].astype("datetime64[ns, UTC]")
        right["_rank"] = pd.to_numeric(right.pos_rank, errors="coerce")
    else:
        left["_time"] = left.week.astype(float)
        right["_time"] = pd.to_numeric(right.week, errors="coerce").astype(float)
        right["_rank"] = pd.to_numeric(right.depth_team, errors="coerce")
    right = right.dropna(subset=["_time", "player_id", "_rank"])
    left = left.loc[left._time.notna()]
    for frame in (left, right):
        frame["player_id"] = frame.player_id.astype(str)
        frame["team"] = frame.team.astype(str)
    matched = pd.merge_asof(left.sort_values("_time"),
        right[["player_id", "team", "_time", "_rank"]].sort_values("_time"),
        on="_time", by=["player_id", "team"], direction="backward", allow_exact_matches=False)
    result.loc[result.index[matched._index], "depth_rank"] = matched._rank.fillna(99).to_numpy()
    return result
