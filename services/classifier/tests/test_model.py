import numpy as np
import pytest

from app.categories import CATEGORIES, GROUP_OF, KAGGLE_12_TO_6
from app.model import build_label_index, pool_imagenet


def test_every_category_has_a_group_and_training_folders():
    assert set(GROUP_OF) == set(CATEGORIES)
    assert set(KAGGLE_12_TO_6.values()) == set(CATEGORIES)


def test_label_index_reports_missing_names():
    labels = ["water_bottle", "banana", "unrelated"]
    index, missing = build_label_index(labels)
    assert index["plastic"] == [0]
    assert index["organic"] == [1]
    assert "beer_bottle" in missing


def test_pooling_uses_supporting_mass_as_confidence():
    index = {c: [] for c in CATEGORIES}
    index["plastic"], index["glass"] = [0], [1]
    probs = np.array([0.3, 0.1, 0.6])  # 60% of belief is on an unmapped label
    p = pool_imagenet(probs, index)
    assert p.category == "plastic"
    assert p.confidence == pytest.approx(0.3)
    assert p.coverage == pytest.approx(0.4)
    assert p.scores["plastic"] == pytest.approx(0.75)
    assert sum(p.scores.values()) == pytest.approx(1.0)


def test_pooling_with_nothing_recognised_is_other_with_zero_confidence():
    index = {c: [] for c in CATEGORIES}
    index["metal"] = [0]
    p = pool_imagenet(np.array([0.0, 1.0]), index)
    assert p.category == "other"
    assert p.confidence == 0.0
