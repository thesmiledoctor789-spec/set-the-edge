import json
import numpy as np
from src.pbp_sim.flow_training import fourth_cell,gain_cell,fourth_table
import pandas as pd


def test_policy_indices_have_no_collisions():
    cells={int(fourth_cell(d,f,s,t)) for d in (1,2,4,7,15)
           for f in (5,15,25,40,60,80) for s in (-14,-5,-1,1,5,14)
           for t in (10,60,180,600,1800)}
    assert cells==set(range(900))


def test_backoff_is_normalized_even_for_empty_cells():
    frame=pd.DataFrame([dict(cell=0,parent=0,action=0),dict(cell=0,parent=0,action=1)])
    fitted=fourth_table(frame)
    assert fitted.shape==(900,3)
    assert np.isfinite(fitted).all()
    np.testing.assert_allclose(fitted.sum(axis=1),1)


def test_gain_context_includes_goal_line_and_down():
    assert gain_cell(1,10,5)!=gain_cell(3,10,5)
    assert gain_cell(1,10,5)!=gain_cell(1,10,60)
