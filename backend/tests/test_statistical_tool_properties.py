import math

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from backend.shared.tools import wpamodel
from backend.shared.tools.priors import blend_estimate, clamp_prior_seasons
from backend.shared.tools.zonedelta import ZONE_KEYS, build_deltas, fold_zones

finite_floats = st.floats(allow_nan=False, allow_infinity=False)


class TestSigmoid:
    @given(finite_floats)
    def test_finite_inputs_bounded(self, z):
        out = wpamodel._sigmoid(z)
        assert math.isfinite(out)
        assert 0.0 <= out <= 1.0

    @given(finite_floats, finite_floats)
    def test_monotonic(self, a, b):
        assume(abs(a - b) > 1e-12)
        lo, hi = (a, b) if a < b else (b, a)
        assert wpamodel._sigmoid(lo) <= wpamodel._sigmoid(hi)

    def test_extreme_inputs_no_crash(self):
        for z in (1e308, -1e308, float("inf"), float("-inf")):
            out = wpamodel._sigmoid(z)
            assert 0.0 <= out <= 1.0


class TestParseClock:
    @given(st.text())
    def test_never_raises_on_arbitrary_text(self, s):
        out = wpamodel.parse_clock(s)
        assert out is None or (isinstance(out, float) and out >= 0.0)

    @given(st.integers(min_value=0, max_value=15), st.floats(min_value=0.0, max_value=59.9, allow_nan=False))
    def test_valid_format_roundtrip(self, minutes, seconds):
        clock = f"PT{minutes:02d}M{seconds:05.2f}S"
        out = wpamodel.parse_clock(clock)
        assert out is not None
        assert abs(out - (minutes * 60.0 + seconds)) < 0.02

    @given(st.integers(min_value=16, max_value=999))
    def test_minutes_above_15_rejected(self, minutes):
        assert wpamodel.parse_clock(f"PT{minutes}M30.00S") is None


class TestSecondsRemaining:
    @given(st.text(), st.one_of(st.integers(), st.text(), st.none()))
    def test_never_raises(self, clock, period):
        wpamodel.seconds_remaining(clock, period)

    @given(st.integers(min_value=1, max_value=4))
    def test_regulation_periods_consistent(self, period):
        clock = "PT05M00.00S"
        out = wpamodel.seconds_remaining(clock, period)
        assert out == pytest.approx(300.0 + 720.0 * (4 - period))

    @given(st.integers(min_value=5, max_value=20))
    def test_overtime_periods_positive(self, period):
        out = wpamodel.seconds_remaining("PT05M00.00S", period)
        assert out is not None and out > 0


class TestWinProbability:
    @given(finite_floats, st.floats(min_value=0.0, max_value=1e5, allow_nan=False))
    def test_bounded_unit_interval(self, lead, sec):
        out = wpamodel.win_probability(lead, sec)
        assert math.isfinite(out)
        assert 0.0 <= out <= 1.0

    @given(st.floats(min_value=0.0, max_value=2880.0, allow_nan=False), finite_floats, finite_floats)
    def test_monotonic_in_lead(self, sec, a, b):
        assume(abs(a - b) > 1e-9)
        lo, hi = (a, b) if a < b else (b, a)
        assert wpamodel.win_probability(lo, sec) <= wpamodel.win_probability(hi, sec)

    @given(finite_floats, st.floats(min_value=-1000.0, max_value=0.0, allow_nan=False))
    def test_negative_seconds_clamped_not_nan(self, lead, sec):
        out = wpamodel.win_probability(lead, sec)
        assert math.isfinite(out)

    @given(st.text(), st.text(), st.text(), st.one_of(st.integers(), st.text(), st.none()))
    def test_scores_never_raise(self, hs, as_, clock, period):
        out = wpamodel.win_probability_from_scores(hs, as_, clock, period)
        assert out is None or 0.0 <= out <= 1.0


row_strategy = st.tuples(
    st.floats(min_value=-60.0, max_value=60.0, allow_nan=False),
    st.floats(min_value=0.0, max_value=2880.0, allow_nan=False),
    st.integers(min_value=0, max_value=1),
)


class TestFitLogistic:
    @given(st.lists(row_strategy, min_size=0, max_size=60))
    @settings(max_examples=120, deadline=None)
    def test_coefficients_finite_or_bounded(self, rows):
        b0, b1 = wpamodel.fit_logistic(rows)
        assert math.isfinite(b0)
        assert math.isfinite(b1)

    @given(st.lists(row_strategy, min_size=2, max_size=40), st.floats(min_value=1e8, max_value=1e300))
    @settings(max_examples=80, deadline=None)
    def test_extreme_lead_rows_no_explosion(self, rows, big):
        rows = rows + [(big, 100.0, 1), (-big, 100.0, 0)]
        b0, b1 = wpamodel.fit_logistic(rows)
        assert math.isfinite(b0)
        assert math.isfinite(b1)

    @given(st.integers(min_value=1, max_value=30))
    @settings(max_examples=40, deadline=None)
    def test_zero_variance_outcomes(self, n):
        rows = [(float(i % 5), 100.0 + i, 1) for i in range(n)]
        b0, b1 = wpamodel.fit_logistic(rows)
        assert math.isfinite(b0)
        assert math.isfinite(b1)

    def test_perfect_separation_still_finite(self):
        rows = [(10.0 * i, 100.0, 1) for i in range(1, 10)]
        rows += [(-10.0 * i, 100.0, 0) for i in range(1, 10)]
        b0, b1 = wpamodel.fit_logistic(rows)
        assert math.isfinite(b0)
        assert math.isfinite(b1)
        assert wpamodel.win_probability(30.0, 100.0) > 0.5


realistic_parts = st.lists(
    st.fixed_dictionaries({
        "rapm": st.floats(min_value=-60.0, max_value=60.0, allow_nan=False),
        "possessions": st.integers(min_value=0, max_value=20000),
    }),
    min_size=0, max_size=8,
)
extreme_parts = st.lists(
    st.fixed_dictionaries({
        "rapm": finite_floats,
        "possessions": st.integers(min_value=0, max_value=20000),
    }),
    min_size=0, max_size=8,
)


class TestBlendEstimate:
    @given(realistic_parts)
    def test_estimate_within_input_range(self, priors):
        out = blend_estimate(None, priors)
        usable = [(float(p["rapm"]), int(p["possessions"])) for p in priors if p["possessions"] > 0]
        if not usable:
            assert out is None
            return
        assert out is not None
        assert math.isfinite(out["estimate"])
        vals = [r for r, _ in usable]
        lo = min(vals) - 0.01
        hi = max(vals) + 0.01
        assert lo <= out["estimate"] <= hi

    @given(realistic_parts)
    def test_n_fidelity_total_possessions(self, priors):
        out = blend_estimate(None, priors)
        expected = sum(int(p["possessions"]) for p in priors if p["possessions"] > 0)
        if expected == 0:
            assert out is None
        else:
            assert out is not None
            assert out["total_possessions"] == expected

    @given(realistic_parts)
    def test_current_none_equivalent_to_missing(self, priors):
        a = blend_estimate(None, priors)
        b = blend_estimate({}, priors)
        assert a == b

    @given(extreme_parts)
    @settings(max_examples=120)
    def test_extreme_magnitude_inputs_stay_finite(self, priors):
        out = blend_estimate(None, priors)
        if out is not None:
            assert math.isfinite(out["estimate"])

    def test_nan_rapm_rejected_not_propagated(self):
        nanpart = {"rapm": float("nan"), "possessions": 100}
        assert blend_estimate(None, [nanpart]) is None
        out = blend_estimate({"rapm": 2.0, "possessions": 50}, [nanpart])
        assert out is not None
        assert out["estimate"] == 2.0

    def test_inf_rapm_rejected_not_propagated(self):
        assert blend_estimate(None, [{"rapm": float("inf"), "possessions": 100}]) is None
        assert blend_estimate(None, [{"rapm": float("-inf"), "possessions": 100}]) is None

    @given(realistic_parts, st.floats(min_value=-60.0, max_value=60.0, allow_nan=False), st.integers(min_value=1, max_value=20000))
    def test_current_included_in_weighting(self, priors, rapm, poss):
        out = blend_estimate({"rapm": rapm, "possessions": poss}, priors)
        assert out is not None
        others = sum(int(p["possessions"]) for p in priors if p["possessions"] > 0)
        assert out["total_possessions"] == others + poss


class TestClampPriorSeasons:
    @given(st.one_of(st.none(), st.integers(), st.text(), st.lists(st.one_of(st.integers(), st.text()))))
    def test_output_always_sorted_unique_in_range(self, seasons):
        out = clamp_prior_seasons(seasons)
        assert out == sorted(set(out))
        for y in out:
            assert isinstance(y, int)


shot_strategy = st.fixed_dictionaries({
    "x": st.floats(min_value=-300.0, max_value=300.0, allow_nan=False),
    "y": st.floats(min_value=-100.0, max_value=600.0, allow_nan=False),
    "shot_value": st.sampled_from([2, 3]),
    "shot_result": st.sampled_from(["made", "missed", "Made", "MISS", ""]),
})


class TestFoldZones:
    @given(st.lists(shot_strategy, max_size=200))
    def test_counts_reconcile(self, shots):
        out = fold_zones(shots)
        total_fga = sum(z["fga"] for z in out.values())
        assert total_fga == len(shots)
        for key in ZONE_KEYS:
            assert 0 <= out[key]["fgm"] <= out[key]["fga"]

    @given(st.lists(shot_strategy, max_size=200))
    def test_deterministic(self, shots):
        assert fold_zones(shots) == fold_zones(list(shots))


zone_counts = st.fixed_dictionaries({
    "fga": st.integers(min_value=0, max_value=2000),
    "fgm": st.integers(min_value=0, max_value=2000),
})


def _zone_dicts():
    return st.fixed_dictionaries({k: zone_counts for k in ZONE_KEYS})


class TestBuildDeltas:
    @given(_zone_dicts(), _zone_dicts(), st.integers(min_value=10, max_value=200))
    @settings(max_examples=150)
    def test_output_finite_and_consistent(self, player, league, floor):
        for z in ZONE_KEYS:
            player[z]["fgm"] = min(player[z]["fgm"], player[z]["fga"])
            league[z]["fgm"] = min(league[z]["fgm"], league[z]["fga"])
        rows, excluded = build_deltas(player, league, floor)
        for row in rows:
            assert math.isfinite(row["fg_pct"])
            assert math.isfinite(row["league_fg_pct"])
            assert math.isfinite(row["delta_pp"])
            assert 0.0 <= row["fg_pct"] <= 1.0
            assert 0.0 <= row["league_fg_pct"] <= 1.0
            assert row["attempts"] >= floor
            expect = round((row["fg_pct"] - row["league_fg_pct"]) * 100, 2)
            assert abs(row["delta_pp"] - expect) < 0.11
        for key in excluded:
            assert player[key]["fga"] < floor
        assert len(rows) + len(excluded) == len(ZONE_KEYS)

    @given(_zone_dicts(), _zone_dicts(), st.integers(min_value=10, max_value=200))
    @settings(max_examples=100)
    def test_sorted_descending(self, player, league, floor):
        rows, _ = build_deltas(player, league, floor)
        deltas = [r["delta_pp"] for r in rows]
        assert deltas == sorted(deltas, reverse=True)

    @given(_zone_dicts(), _zone_dicts())
    def test_no_nan_in_serialized_json(self, player, league):
        import json
        rows, excluded = build_deltas(player, league, 50)
        blob = json.dumps({"rows": rows, "excluded": excluded})
        assert "NaN" not in blob
        assert "Infinity" not in blob

    @given(_zone_dicts())
    def test_zero_league_attempts_no_crash(self, player):
        league = {k: {"fga": 0, "fgm": 0} for k in ZONE_KEYS}
        rows, _ = build_deltas(player, league, 10)
        for row in rows:
            assert row["league_fg_pct"] == 0.0
            assert math.isfinite(row["delta_pp"])
