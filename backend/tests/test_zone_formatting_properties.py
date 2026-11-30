import math
from datetime import date

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from backend.shared.tools.zone import (
    zone_of,
    aggregate_zones,
    league_baselines,
    ZONE_KEYS,
)
from backend.shared.tools._core import (
    _canonical_parts,
    _bare_year_slug,
    clamp_stat,
    clamp_scope,
    sample_tier,
)
from backend.shared.tools.league.trade_legality import (
    _nth_weekday,
    _last_weekday,
    _roll_business_deadline,
    _league_year_start,
    _strict_integer,
)

coords = st.floats(min_value=-350.0, max_value=350.0, allow_nan=False, allow_infinity=False)
shot_val = st.sampled_from([2, 3, 0, None])


class TestZoneOf:

    @given(x=coords, y=coords, v=shot_val)
    @settings(max_examples=300)
    def test_total_always_valid_zone(self, x, y, v):
        z = zone_of(x, y, v)
        assert z in ZONE_KEYS

    @given(x=coords, y=coords)
    @settings(max_examples=200)
    def test_threes_never_in_two_pt_zones(self, x, y):
        z = zone_of(x, y, 3)
        assert z in ("corner_3", "atb_3")

    @given(x=coords, y=coords)
    @settings(max_examples=200)
    def test_twos_never_in_three_pt_zones(self, x, y):
        z = zone_of(x, y, 2)
        assert z in ("rim", "short_mid", "long_mid")

    @given(x=coords, y=coords, v=shot_val)
    @settings(max_examples=100)
    def test_x_sign_symmetry(self, x, y, v):
        assert zone_of(x, y, v) == zone_of(-x, y, v)

    def test_rim_origin(self):
        assert zone_of(0.0, 0.0, 2) == "rim"

    def test_deep_corner_is_corner3(self):
        assert zone_of(230.0, 10.0, 3) == "corner_3"

    def test_none_coords_no_crash(self):
        z = zone_of(None, None, 2)
        assert z in ZONE_KEYS


shot_row = st.fixed_dictionaries({
    "team_id": st.integers(min_value=1, max_value=30),
    "team_abbr": st.just("BOS"),
    "x": coords,
    "y": coords,
    "shot_value": st.sampled_from([2, 3]),
    "made": st.booleans(),
})


class TestAggregateZones:

    @given(shots=st.lists(shot_row, max_size=40))
    @settings(max_examples=200)
    def test_attempt_conservation(self, shots):
        teams = aggregate_zones(shots)
        total_fga = sum(z["fga"] for t in teams.values() for z in t["zones"].values())
        assert total_fga == len(shots)

    @given(shots=st.lists(shot_row, max_size=40))
    @settings(max_examples=200)
    def test_made_never_exceeds_attempts(self, shots):
        teams = aggregate_zones(shots)
        for t in teams.values():
            for z in t["zones"].values():
                assert 0 <= z["fgm"] <= z["fga"]
                assert 0 <= z["three_made"] <= z["fgm"]

    @given(shots=st.lists(shot_row, max_size=30))
    @settings(max_examples=100)
    def test_baselines_share_sums_to_one(self, shots):
        teams = aggregate_zones(shots)
        base = league_baselines(teams)
        total = sum(b["share"] for b in base.values())
        if shots:
            assert total == pytest.approx(1.0, abs=0.01)
        for b in base.values():
            assert 0.0 <= b["share"] <= 1.0
            assert 0.0 <= b["efg"] <= 1.5


class TestSeasonNormalization:

    @given(y=st.integers(min_value=1900, max_value=2099))
    @settings(max_examples=200)
    def test_canonical_parts_valid_format(self, y):
        s = f"{y}-{(y + 1) % 100:02d}"
        assert _canonical_parts(s) == s

    @given(s=st.text(max_size=15))
    @settings(max_examples=200)
    def test_canonical_parts_never_raises(self, s):
        out = _canonical_parts(s)
        assert out is None or (len(out) == 7 and out[4] == "-")

    @given(y=st.integers(min_value=1900, max_value=2099))
    @settings(max_examples=100)
    def test_bare_year_roundtrip(self, y):
        slug = _bare_year_slug(str(y))
        assert slug == f"{y - 1}-{y % 100:02d}"
        assert _canonical_parts(slug) == slug

    @given(y=st.integers(min_value=0, max_value=99))
    @settings(max_examples=50)
    def test_wraparound_century(self, y):
        s = f"20{y:02d}-{(y + 1) % 100:02d}"
        assert _canonical_parts(s) == s

    def test_non_consecutive_years_rejected(self):
        assert _canonical_parts("2020-25") is None
        assert _canonical_parts("2024-24") is None

    def test_garbage_rejected(self):
        assert _canonical_parts("hello") is None
        assert _bare_year_slug("ab12") is None


class TestStatNormalization:

    @given(s=st.text(max_size=30))
    @settings(max_examples=200)
    def test_clamp_scope_total(self, s):
        assert clamp_scope(s) in ("player", "team")

    @given(s=st.sampled_from(["pts", "PTS", "points", "3P%", "reb", "ast", "stl", "blk"]))
    @settings(max_examples=50)
    def test_clamp_stat_aliases_resolve(self, s):
        out = clamp_stat(s)
        assert out == out.upper()

    @given(s=st.text(max_size=20))
    @settings(max_examples=100)
    def test_clamp_stat_raises_or_valid(self, s):
        try:
            out = clamp_stat(s)
            assert out.isupper() or "_" in out or out.isalnum()
        except ValueError:
            pass

    @given(m=st.floats(min_value=-10.0, max_value=3000.0, allow_nan=False))
    @settings(max_examples=200)
    def test_sample_tier_ordering(self, m):
        tier, est = sample_tier(m)
        assert tier in ("small", "medium", "large")
        assert est >= -20
        if m >= 100:
            assert tier == "large"
        elif m >= 50:
            assert tier == "medium"
        else:
            assert tier == "small"

    @given(v=st.one_of(st.none(), st.text(max_size=10), st.floats(allow_nan=True)))
    @settings(max_examples=100)
    def test_sample_tier_never_raises(self, v):
        tier, est = sample_tier(v)
        assert tier in ("small", "medium", "large")


class TestTradeCalendarMath:

    @given(
        year=st.integers(min_value=1996, max_value=2035),
        month=st.integers(min_value=1, max_value=12),
        weekday=st.integers(min_value=0, max_value=6),
        n=st.integers(min_value=1, max_value=5),
    )
    @settings(max_examples=200)
    def test_nth_weekday_in_month(self, year, month, weekday, n):
        try:
            d = _nth_weekday(year, month, weekday, n)
        except Exception:
            return
        if d is None:
            return
        assert d.year == year and d.month == month
        assert d.weekday() == weekday

    @given(
        year=st.integers(min_value=1996, max_value=2035),
        month=st.integers(min_value=1, max_value=12),
        weekday=st.integers(min_value=0, max_value=6),
    )
    @settings(max_examples=200)
    def test_last_weekday_is_in_month_and_maximal(self, year, month, weekday):
        d = _last_weekday(year, month, weekday)
        assert d.year == year and d.month == month
        assert d.weekday() == weekday
        try:
            later = date(d.year, d.month, d.day) .toordinal() + 7
            later_date = date.fromordinal(later)
            assert later_date.month != month
        except ValueError:
            pass

    @given(d=st.dates(min_value=date(1996, 1, 1), max_value=date(2035, 12, 31)))
    @settings(max_examples=200)
    def test_roll_business_never_weekend(self, d):
        out = _roll_business_deadline(d)
        assert out.weekday() < 5

    @given(d=st.dates(min_value=date(1996, 1, 1), max_value=date(2035, 12, 31)))
    @settings(max_examples=200)
    def test_league_year_start_plausible(self, d):
        y = _league_year_start(d)
        assert 1995 <= y <= 2036

    @given(v=st.one_of(st.integers(), st.floats(allow_nan=False), st.text(max_size=8), st.none()))
    @settings(max_examples=200)
    def test_strict_integer_never_raises(self, v):
        out = _strict_integer(v)
        assert out is None or isinstance(out, int)
