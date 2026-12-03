"""Optional local integration fixtures from the two reported failed post kits."""
import json
from pathlib import Path

import numpy as np
import pytest

from src.pbp_sim.core import simulate
from src.pbp_sim.replay_checks import validate_draws, validate_scores


@pytest.mark.parametrize("game,home,away,index,expected", [
    ("2026_09_TB_CHI", "CHI", "TB", 1425, {"TB": 17, "CHI": 24}),
    ("2026_09_CIN_ATL", "ATL", "CIN", 4142, {"CIN": 23, "ATL": 20}),
])
def test_reported_kit_seed_conversion_capture_is_outcome_neutral(game, home, away, index, expected):
    path = Path("generated-artifacts/urgent-tb-chi") / game / "engine-pack.json"
    if not path.exists():
        pytest.skip("Prepare private retained-game fixtures with scripts.verify_urgent_trace")
    pack = json.loads(path.read_text())
    args = dict(sims=5000, seed=1102, trace_index=index, collect_players=True)
    off = simulate(pack, home, away, trace_details=False, **args)
    on = simulate(pack, home, away, trace_details=True, **args)
    validate_draws(off["draws"], on["draws"], home, away)
    for key in off["player_arrays"]:
        np.testing.assert_array_equal(off["player_arrays"][key], on["player_arrays"][key])
    for result in (off, on):
        validate_scores(result["play_log"], home, away, expected)
        selected = result["draws"].iloc[index]
        assert selected.home_points == expected[home]
        assert selected.away_points == expected[away]
