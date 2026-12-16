"""Last week's market ratings as a game-model input (src/market_prior.py)."""
import numpy as np
import pandas as pd
import pytest

from src.market_prior import FEATURES, add_market_prior


def schedule():
    rows, teams = [], ["A", "B", "C", "D"]
    strength = dict(A=6., B=2., C=-2., D=-6.)
    for week in range(1, 7):
        order = teams[week % 4:] + teams[:week % 4]
        for home, away in ((order[0], order[1]), (order[2], order[3])):
            rows.append(dict(game_id=f"2026_{week:02d}_{away}_{home}", season=2026, week=week, game_type="REG",
                             home_team=home, away_team=away, location="Home",
                             spread_line=strength[home] - strength[away] + 2., total_line=44. + strength[home] + strength[away]))
    return pd.DataFrame(rows)


def test_ratings_recover_the_markets_view_from_earlier_weeks_only():
    s = schedule()
    out = add_market_prior(s, s)
    last = out[out.week.eq(6)]
    assert np.allclose(last.market_prior_margin, last.spread_line, atol=2.)    # ridge pulls a little toward average
    assert np.allclose(last.market_prior_total, last.total_line, atol=2.)
    first = out[out.week.eq(1)]
    assert not first.market_prior_available.any() and out[out.week.ge(2)].market_prior_available.all()
    poisoned = s.copy()
    poisoned.loc[poisoned.week.eq(6), ["spread_line", "total_line"]] = 99., 99.
    again = add_market_prior(poisoned, poisoned)
    assert np.allclose(again[list(FEATURES)], out[list(FEATURES)])              # a week's own lines are never read


def test_rows_from_a_bundle_keep_their_numbers_and_a_lone_week_is_flagged(monkeypatch):
    from src import ratings_cache
    s = schedule()
    monkeypatch.setattr(ratings_cache, "load_schedules", lambda season: s)     # the cached schedule files
    lone = add_market_prior(s[s.week.eq(6)], s[s.week.eq(6)])                  # only the coming week passed
    assert lone.market_prior_available.all()
    assert np.allclose(lone[list(FEATURES)], add_market_prior(s, s)[lambda d: d.week.eq(6)][list(FEATURES)])
    monkeypatch.setattr(ratings_cache, "load_schedules", lambda season: 1 / 0)  # ...and with no files on disk
    week6 = add_market_prior(s, s)[lambda d: d.week.eq(6)]
    kept = add_market_prior(week6, week6)                                      # only this week's rows are known
    assert np.allclose(kept[list(FEATURES)], week6[list(FEATURES)])
    bare = add_market_prior(s[s.week.eq(6)], s[s.week.eq(6)])
    assert not bare.market_prior_available.any()

    from src.data_loader import DataUnavailableError
    from src.features import MODEL_FEATURES
    from src.game_model import fit_models, predict_games
    rows = []
    for season in (2024, 2025, 2026):
        for i in range(6):
            row = dict.fromkeys(MODEL_FEATURES, 0.)
            row.update(season=season, week=3, roof="outdoors", eligible=True, ratings_available=True,
                       actual_margin=float(i), actual_total=44., spread_line=0., total_line=44.,
                       market_prior_margin=float(i), market_prior_total=44., market_prior_available=True)
            rows.append(row)
    f = pd.DataFrame(rows)
    model = fit_models(f, 2026)
    target = f[f.season.eq(2026)].copy()
    assert predict_games(model, target).projected_margin.is_monotonic_increasing  # the model leans on the rating
    target["market_prior_available"] = False
    with pytest.raises(DataUnavailableError):
        predict_games(model, target)
