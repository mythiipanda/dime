import math

from backend.shared.tools.lineup import _ratings_plausible, _ratings


def test_plausibility_rejects_implausible_fallback_ratings():
    assert not _ratings_plausible({"OFF_RATING": 210.0, "DEF_RATING": 95.0})
    assert not _ratings_plausible({"OFF_RATING": 95.0, "DEF_RATING": 40.0})
    assert not _ratings_plausible({"OFF_RATING": 0.0, "DEF_RATING": 0.0})
    assert not _ratings_plausible({"OFF_RATING": math.inf, "DEF_RATING": 110.0})
    assert not _ratings_plausible({"OFF_RATING": math.nan, "DEF_RATING": 110.0})
    assert not _ratings_plausible({"OFF_RATING": None, "DEF_RATING": 110.0})
    assert not _ratings_plausible({"OFF_RATING": "garbage", "DEF_RATING": 110.0})


def test_plausibility_accepts_normal_ratings():
    assert _ratings_plausible({"OFF_RATING": 118.5, "DEF_RATING": 108.2})
    assert _ratings_plausible({"OFF_RATING": 85.0, "DEF_RATING": 135.0})


def test_ratings_zero_possessions_yields_zeros_not_crash():
    out = _ratings(50.0, 0, 40.0, 0)
    assert out == {"OFF_RATING": 0.0, "DEF_RATING": 0.0, "NET_RATING": 0.0}
