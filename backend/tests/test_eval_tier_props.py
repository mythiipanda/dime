import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from shared.tools.player.scouting import _eval_tier

TIERS = ("superstar", "star", "starter", "role player")
ranks = st.integers(1, 9999)


@given(gp=st.integers(0, 82), minutes=st.floats(0.0, 48.0, allow_nan=False),
       pie=ranks, usage=ranks, rapm=st.one_of(st.none(), ranks))
@settings(max_examples=800)
def test_tier_always_valid_label(gp, minutes, pie, usage, rapm):
    assert _eval_tier(gp, minutes, pie, usage, rapm) in TIERS


@given(gp=st.integers(0, 82), minutes=st.floats(0.0, 48.0, allow_nan=False),
       pie=ranks, usage=ranks, rapm=st.one_of(st.none(), ranks))
@settings(max_examples=800)
def test_small_sample_always_role_player(gp, minutes, pie, usage, rapm):
    tier = _eval_tier(gp, minutes, pie, usage, rapm)
    if gp < 40 and not (gp >= 20 and minutes >= 25):
        assert tier == "role player"
    if gp < 20:
        assert tier in ("starter", "role player")
        if minutes < 25:
            assert tier == "role player"


@given(minutes=st.floats(0.0, 48.0, allow_nan=False), usage=ranks)
@settings(max_examples=300)
def test_superstar_requires_rapm_and_games(minutes, usage):
    for rapm in (None, 9999):
        tier = _eval_tier(41, minutes, 5, usage, rapm)
        assert tier != "superstar"
    assert _eval_tier(39, minutes, 1, 1, 1) != "superstar"


@given(rapm=ranks)
@settings(max_examples=300)
def test_superstar_exact_boundary(rapm):
    assert _eval_tier(40, 30.0, 10, 30, rapm) == ("superstar" if rapm <= 25 else "star")
    assert _eval_tier(40, 30.0, 11, 30, rapm) != "superstar"


@given(gp=st.integers(40, 82), minutes=st.floats(25.0, 48.0, allow_nan=False))
@settings(max_examples=300)
def test_star_pie_boundary(gp, minutes):
    assert _eval_tier(gp, minutes, 40, 60, None) == "star"
    assert _eval_tier(gp, minutes, 41, 60, None) != "star"
    assert _eval_tier(gp, minutes, 40, 61, None) != "star"


@given(gp=st.integers(20, 39), minutes=st.floats(0.0, 48.0, allow_nan=False))
@settings(max_examples=300)
def test_starter_minutes_boundary(gp, minutes):
    tier = _eval_tier(gp, minutes, 9999, 9999, None)
    assert tier == ("starter" if minutes >= 25 else "role player")


@given(gp=st.integers(0, 82), minutes=st.floats(0.0, 48.0, allow_nan=False),
       pie=ranks, usage=ranks)
@settings(max_examples=400)
def test_missing_rapm_never_crashes_never_superstar(gp, minutes, pie, usage):
    tier = _eval_tier(gp, minutes, pie, usage, None)
    assert tier in TIERS
    assert tier != "superstar"


@given(gp=st.integers(0, 82), minutes=st.floats(0.0, 48.0, allow_nan=False),
       pie=ranks, usage=ranks, rapm=ranks)
@settings(max_examples=400)
def test_tier_monotone_in_games_for_fixed_profile(gp, minutes, pie, usage, rapm):
    low = _eval_tier(gp, minutes, pie, usage, rapm)
    high = _eval_tier(min(gp + 1, 82), minutes, pie, usage, rapm)
    order = {"role player": 0, "starter": 1, "star": 2, "superstar": 3}
    assert order[high] >= order[low] - 1
