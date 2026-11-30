"""Hypothesis generative properties for lineup/WOWY/on-off and comps
similarity pure-math helpers.

Pure computation only — no warehouse needed.
"""

import math

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from backend.shared.tools.lineup import (
    _ratings,
    _apply_sample_floor,
    _best_net_unit,
    _dedupe_lineup_rows,
)
from backend.shared.tools.lineup_matrix import _pair_row, _pair_flags
from backend.shared.tools.player.comps import (
    _comps_mins,
    _feature_stats,
    _era_z,
)


pts = st.floats(min_value=0.0, max_value=300.0, allow_nan=False, allow_infinity=False)
poss = st.integers(min_value=0, max_value=2000)


class TestLineupRatings:

    @given(pf=pts, off_poss=poss, pa=pts, def_poss=poss)
    @settings(max_examples=200)
    def test_outputs_finite_always(self, pf, off_poss, pa, def_poss):
        out = _ratings(pf, off_poss, pa, def_poss)
        for key in ("OFF_RATING", "DEF_RATING", "NET_RATING"):
            assert isinstance(out[key], float)
            assert math.isfinite(out[key])

    @given(pf=pts, pa=pts)
    @settings(max_examples=100)
    def test_zero_possession_inputs_zero_ratings(self, pf, pa):
        out = _ratings(pf, 0, pa, 0)
        assert out == {"OFF_RATING": 0.0, "DEF_RATING": 0.0, "NET_RATING": 0.0}
        out2 = _ratings(pf, 0, pa, 10)
        assert out2["OFF_RATING"] == 0.0
        assert math.isfinite(out2["DEF_RATING"])

    @given(pf=pts, pa=pts, p=st.integers(min_value=1, max_value=500))
    @settings(max_examples=100)
    def test_net_is_off_minus_def(self, pf, pa, p):
        out = _ratings(pf, p, pa, p)
        assert abs(out["NET_RATING"] - (out["OFF_RATING"] - out["DEF_RATING"])) < 0.2

    @given(p=st.integers(min_value=1, max_value=500), pa=pts)
    @settings(max_examples=50)
    def test_off_rating_monotone_in_points(self, p, pa):
        low = _ratings(10.0, p, pa, p)["OFF_RATING"]
        high = _ratings(50.0, p, pa, p)["OFF_RATING"]
        assert high >= low


class TestPairRow:

    @given(
        poss=poss, off_a=poss, off_b=poss,
        pts_a=pts, pts_b=pts, blowout=st.integers(min_value=0, max_value=2000),
    )
    @settings(max_examples=200)
    def test_finite_outputs_zero_safe(self, poss, off_a, off_b, pts_a, pts_b, blowout):
        assume(blowout <= poss or poss == 0)
        agg = {"poss": poss, "off_poss_a": off_a, "off_poss_b": off_b,
               "pts_a": pts_a, "pts_b": pts_b, "blowout": blowout}
        row = _pair_row((1, 2, 3, 4, 5), (6, 7, 8, 9, 10), agg, "A", "B")
        for key in ("OFF_RATING_A", "DEF_RATING_A", "NET_RATING_A", "blowout_share", "est_minutes"):
            assert math.isfinite(row[key])
        assert 0.0 <= row["blowout_share"] <= 1.001

    @given(poss=poss, share=st.floats(min_value=0.0, max_value=1.0, allow_nan=False))
    @settings(max_examples=100)
    def test_pair_flags_zero_possession_tiny_sample(self, poss, share):
        flags = _pair_flags(poss, share)
        assert any("tiny-sample" in f for f in flags) or poss >= 30


class TestCompsSimilarity:

    @given(
        dist=st.floats(min_value=0.0, max_value=1e6, allow_nan=False, allow_infinity=False),
    )
    @settings(max_examples=100)
    def test_similarity_bounded_unit_interval(self, dist):
        raw = 100 / (1 + dist / 20)
        assert 0.0 < raw <= 100.0
        sim = round(raw, 1)
        assert 0.0 <= sim <= 100.0
        if dist <= 39980.0:
            assert sim > 0.0

    def test_zero_dist_is_max_similarity(self):
        assert round(100 / (1 + 0.0 / 20), 1) == 100.0

    @given(d1=st.floats(min_value=0.0, max_value=1e5), gap=st.floats(min_value=0.001, max_value=1e5))
    @settings(max_examples=100)
    def test_similarity_strictly_decreasing_in_dist(self, d1, gap):
        d2 = d1 + gap
        assert 100 / (1 + d2 / 20) < 100 / (1 + d1 / 20)


feats_list = st.lists(
    st.floats(min_value=-50.0, max_value=50.0, allow_nan=False, allow_infinity=False),
    min_size=2, max_size=30,
)


class TestFeatureStats:

    @given(vals=feats_list)
    @settings(max_examples=200)
    def test_kept_features_have_positive_sd(self, vals):
        pool = [{"feats": {"F": v}} for v in vals]
        stats, kept, dropped = _feature_stats(pool, ["F"])
        if "F" in stats:
            mean, sd = stats["F"]
            assert sd > 0
            assert math.isfinite(mean) and math.isfinite(sd)
        assert set(kept).isdisjoint(dropped)

    @given(v=st.floats(min_value=-10.0, max_value=10.0))
    @settings(max_examples=50)
    def test_zero_variance_feature_dropped(self, v):
        pool = [{"feats": {"F": v}} for _ in range(10)]
        stats, kept, dropped = _feature_stats(pool, ["F"])
        assert "F" not in stats and "F" in dropped

    def test_single_value_dropped(self):
        pool = [{"feats": {"F": 5.0}}, {"feats": {"F": None}}]
        stats, kept, dropped = _feature_stats(pool, ["F"])
        assert "F" not in stats

    @given(vals=feats_list, x=st.floats(min_value=-100.0, max_value=100.0, allow_nan=False))
    @settings(max_examples=200)
    def test_era_z_finite_when_kept(self, vals, x):
        pool = [{"season": "2024-25", "feats": {"F": v}} for v in vals]
        stats_map = {"2024-25": {}}
        stats, kept, _ = _feature_stats(pool, ["F"])
        stats_map["2024-25"] = stats
        e = {"season": "2024-25", "feats": {"F": x}}
        z = _era_z(e, stats_map, kept)
        for val in z.values():
            assert math.isfinite(val)


class TestCompsMins:

    @given(s=st.text(max_size=20))
    @settings(max_examples=200)
    def test_never_raises(self, s):
        out = _comps_mins(s)
        assert out is None or math.isfinite(out)

    @given(mm=st.integers(min_value=0, max_value=48), ss=st.integers(min_value=0, max_value=59))
    @settings(max_examples=100)
    def test_mmss_parsed_in_range(self, mm, ss):
        out = _comps_mins(f"{mm}:{ss:02d}")
        assert out == pytest.approx(mm + ss / 60, abs=0.01)

    def test_degenerate_inputs(self):
        assert _comps_mins(None) is None
        assert _comps_mins("") is None
        assert _comps_mins("abc") is None
        assert _comps_mins("12:xyz") is None

    @given(v=st.floats(min_value=0.0, max_value=48.0, allow_nan=False))
    @settings(max_examples=50)
    def test_numeric_passthrough(self, v):
        out = _comps_mins(v)
        assert out == pytest.approx(v)


unit_strat = st.fixed_dictionaries({
    "poss": st.integers(min_value=0, max_value=300),
    "NET_RATING": st.floats(min_value=-60, max_value=60, allow_nan=False),
    "flags": st.just([]),
})


class TestSampleFloor:

    @given(
        units=st.lists(unit_strat, max_size=20),
        floor=st.integers(min_value=1, max_value=100),
    )
    @settings(max_examples=200)
    def test_count_conservation(self, units, floor):
        visible, hidden, warning = _apply_sample_floor(units, floor, False)
        assert hidden + len(visible) == len(units)
        assert all(u["poss"] >= floor for u in visible)
        assert (hidden == 0) == (warning == "")

    @given(
        units=st.lists(unit_strat, min_size=1, max_size=20),
        floor=st.integers(min_value=1, max_value=100),
    )
    @settings(max_examples=200)
    def test_include_small_preserves_all(self, units, floor):
        visible, hidden, _ = _apply_sample_floor([dict(u) for u in units], floor, True)
        assert len(visible) == len(units)
        for u in visible:
            if u["poss"] < floor:
                assert u.get("signal") == "not-trustworthy"
                assert any("explicit override" in f for f in u["flags"])

    @given(units=st.lists(unit_strat, max_size=20), floor=st.integers(min_value=1, max_value=100))
    @settings(max_examples=100)
    def test_best_net_unit_eligible_only(self, units, floor):
        best = _best_net_unit(units, floor)
        if best is None:
            assert all(u["poss"] < floor for u in units)
        else:
            assert best["poss"] >= floor
            eligible = [u for u in units if u["poss"] >= floor]
            assert best["NET_RATING"] == max(u["NET_RATING"] for u in eligible)


row_strat = st.fixed_dictionaries({
    "GROUP_ID": st.text(alphabet="abc", min_size=1, max_size=3),
    "MIN": st.floats(min_value=0.0, max_value=400.0, allow_nan=False),
    "_fetched_at": st.just("t"),
})


class TestDedupeRows:

    @given(rows=st.lists(row_strat, max_size=20))
    @settings(max_examples=200)
    def test_unique_group_keys(self, rows):
        out = _dedupe_lineup_rows(rows)
        keys = [str(r.get("GROUP_ID") or "") for r in out]
        assert len(keys) == len(set(keys))
        assert len(out) <= len(rows)

    @given(rows=st.lists(row_strat, max_size=15))
    @settings(max_examples=100)
    def test_idempotent(self, rows):
        once = _dedupe_lineup_rows(rows)
        twice = _dedupe_lineup_rows(once)
        assert len(once) == len(twice)

    @given(rows=st.lists(row_strat, min_size=2, max_size=15))
    @settings(max_examples=100)
    def test_keeps_max_minutes_per_group(self, rows):
        out = _dedupe_lineup_rows(rows)
        by_group = {}
        for r in rows:
            g = str(r["GROUP_ID"])
            by_group.setdefault(g, []).append(r["MIN"])
        for r in out:
            g = str(r["GROUP_ID"])
            assert r["MIN"] == pytest.approx(max(by_group[g]))
