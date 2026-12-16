"""A quarterback with a thin record is pulled toward replacement level, for margins only."""
from types import SimpleNamespace as Row

import pytest

from src import config
from src.features import QB_NUMERIC_FEATURES, QB_TOTAL_FEATURES
from src.qb_features import credible

REPLACEMENT = Row(qb_rating=-.122, pooled=True, weighted_dropbacks=3800.)


def qb(rating, dropbacks, pooled=False):
    return Row(qb_rating=rating, pooled=pooled, weighted_dropbacks=dropbacks)


def test_thin_record_counts_half_and_a_full_record_counts_whole():
    # Mason Rudolph, 2026 week 12: 156 weighted dropbacks, own number +0.006.
    assert credible(qb(.0057, 156.3), REPLACEMENT) == pytest.approx(-.122 + (.5 + .5 * 6.3 / 300) * .1277, abs=1e-4)
    assert credible(qb(.0057, 150.), REPLACEMENT) == pytest.approx((-.122 + .0057) / 2)
    assert credible(qb(.0555, 936.), REPLACEMENT) == .0555          # an established starter is untouched
    assert credible(qb(.02, 450.), REPLACEMENT) == pytest.approx(.02)
    assert credible(qb(-.122, 54., pooled=True), REPLACEMENT) == -.122


def test_more_dropbacks_never_lower_the_credit_and_off_switch_restores_the_old_number(monkeypatch):
    values = [credible(qb(.05, n), REPLACEMENT) for n in (150, 200, 300, 449, 450, 900)]
    assert values == sorted(values)
    monkeypatch.setattr(config, "QB_CREDIBILITY", False)
    assert credible(qb(.0057, 156.3), REPLACEMENT) == .0057


def test_total_model_has_its_own_quarterback_columns():
    assert not set(QB_NUMERIC_FEATURES) & set(QB_TOTAL_FEATURES)
