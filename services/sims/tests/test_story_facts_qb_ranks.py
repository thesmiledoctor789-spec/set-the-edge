"""A QB with rows for two teams must not break the kit's fact ranks."""
import numpy as np
import pandas as pd

from src.pbp_sim.story_facts import qb_ranks


def test_two_team_qb_rows_rank_on_their_own_values():
    # Week 14, 2026: one QB had a blank pressure rate for his new team (listed
    # first) and a real one for his old team. The old lookup read the blank row.
    q = pd.DataFrame(dict(
        player_id=["a", "a", "b", "c"], team=["ATL", "PHI", "MIN", "NE"],
        time_to_throw=[2.6, np.nan, 2.9, 2.7], scramble_rate=[.02, 0., .05, .03],
        pressure_rate=[np.nan, 0., .25, .20]))
    ranks = qb_ranks(q)
    assert ranks["pressure_rate"] == [None, 3, 1, 2]
    assert ranks["time_to_throw"] == [3, None, 1, 2]
    assert ranks["scramble_rate"] == [3, 4, 1, 2]
