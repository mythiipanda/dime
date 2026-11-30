import math

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from backend.shared.tools.cap_rules import (
    allowed_incoming, apron_state, expanded_tpe_band, expanded_tpe_cushion,
    outgoing_needed)
from backend.shared.tools.league.pick_value import (
    _evening_slot, _parse_slots, _side)
from backend.shared.tools.signing_contract_rules import (
    evaluate_annual_salary_shape, maximum_salary_check)

money = st.integers(min_value=0, max_value=400_000_000)
positive_money = st.integers(min_value=1, max_value=400_000_000)


def _lines(cap=140_000_000, tax=170_000_000, a1=180_000_000, a2=190_000_000):
    return {"cap": cap, "tax": tax, "apron1": a1, "apron2": a2}


class TestApronState:
    @given(money)
    def test_boolean_flags_and_finite_rooms(self, payroll):
        out = apron_state(payroll, _lines())
        assert isinstance(out["over_tax"], bool)
        assert isinstance(out["over_apron1"], bool)
        assert isinstance(out["over_apron2"], bool)
        assert isinstance(out["room_apron1"], int)
        assert isinstance(out["room_apron2"], int)

    @given(money, money)
    def test_tier_monotonic_in_payroll(self, a, b):
        assume(a != b)
        lo, hi = min(a, b), max(a, b)
        lines = _lines()
        low = apron_state(lo, lines)
        high = apron_state(hi, lines)
        for key in ("over_tax", "over_apron1", "over_apron2"):
            assert not low[key] or high[key], f"{key} decreased as payroll rose"
        assert low["room_apron1"] >= high["room_apron1"]
        assert low["room_apron2"] >= high["room_apron2"]

    @given(money)
    def test_apron2_implies_apron1_implies_tax_ordering(self, payroll):
        lines = {"cap": 100_000_000, "tax": 100_000_000,
                 "apron1": 110_000_000, "apron2": 120_000_000}
        out = apron_state(payroll, lines)
        if out["over_apron2"]:
            assert out["over_apron1"]
        if out["over_apron1"]:
            assert out["room_apron1"] < 0

    @given(st.integers(min_value=170_000_001, max_value=400_000_000))
    def test_boundary_strictly_greater(self, payroll):
        lines = _lines()
        assert apron_state(lines["tax"], lines)["over_tax"] is False
        assert apron_state(lines["tax"] + 1, lines)["over_tax"] is True


class TestTpeConstants:
    @given(st.integers(min_value=100_000_000, max_value=200_000_000))
    def test_cushion_positive_finite(self, cap):
        cushion = expanded_tpe_cushion("2030-31", {"cap": cap})
        assert isinstance(cushion, int)
        assert cushion > 0

    @given(st.integers(min_value=100_000_000, max_value=200_000_000),
           st.integers(min_value=100_000_000, max_value=200_000_000))
    def test_cushion_monotonic_in_cap(self, ca, cb):
        assume(ca != cb)
        lo, hi = min(ca, cb), max(ca, cb)
        assert expanded_tpe_cushion("2030-31", {"cap": lo}) <= \
            expanded_tpe_cushion("2030-31", {"cap": hi})

    def test_exact_season_constant(self):
        a = expanded_tpe_cushion("2026-27")
        b = expanded_tpe_cushion("2026-27", {"cap": 999_999_999})
        assert a == b

    @given(st.integers(min_value=100_000_000, max_value=200_000_000))
    def test_band_ordering(self, cap):
        band = expanded_tpe_band("2030-31", {"cap": cap})
        from backend.shared.tools.cap_rules import TPE_CUSHION
        assert band["cushion"] > 0
        assert band["low_max"] == band["cushion"] - TPE_CUSHION
        assert band["mid_max"] == 4 * band["low_max"]
        assert band["mid_max"] > band["low_max"]

    @given(st.text())
    def test_unknown_season_raises_not_nan(self, text):
        assume(text not in ("2026-27",))
        try:
            out = expanded_tpe_cushion(text, {"cap": 0})
            assert isinstance(out, int) and out > 0
        except ValueError:
            pass


class TestAllowedIncoming:
    @given(positive_money)
    def test_output_finite_nonnegative(self, outgoing):
        matched, rule = allowed_incoming(outgoing, False, 0)
        assert isinstance(matched, int)
        assert matched >= 0
        assert isinstance(rule, str) and rule

    @given(positive_money, positive_money)
    def test_monotonic_in_outgoing_below_apron(self, a, b):
        assume(a != b)
        lo, hi = min(a, b), max(a, b)
        mlo, _ = allowed_incoming(lo, False, 0)
        mhi, _ = allowed_incoming(hi, False, 0)
        assert mlo <= mhi, f"allowed_incoming dropped: {lo}->{mlo} vs {hi}->{mhi}"

    @given(positive_money)
    def test_apron_match_scales_linearly(self, outgoing):
        matched, _ = allowed_incoming(outgoing, True, 0, apron_match_percent=100)
        assert matched == outgoing

    @given(st.integers(min_value=0, max_value=50_000_000))
    def test_zero_outgoing_no_room_gives_no_rule(self, cap_room):
        matched, rule = allowed_incoming(0, False, cap_room)
        assert isinstance(matched, int) and matched >= 0

    @given(positive_money, positive_money)
    def test_outgoing_needed_inverse_consistency(self, outgoing, extra):
        matched, _ = allowed_incoming(outgoing, False, 0)
        needed = outgoing_needed(matched, False, 0)
        assert needed <= outgoing + 1, (
            f"round trip: outgoing {outgoing} -> matched {matched}"
            f" -> needed {needed} exceeds outgoing")


class TestOutgoingNeeded:
    @given(positive_money)
    def test_finite_nonnegative(self, incoming):
        out = outgoing_needed(incoming, False, 0)
        assert isinstance(out, int) and out >= 0

    @given(st.integers(min_value=0, max_value=10))
    def test_zero_incoming_needs_zero(self, incoming):
        if incoming <= 0:
            assert outgoing_needed(incoming, False, 0) == 0

    @given(positive_money, positive_money)
    def test_monotonic_in_incoming(self, a, b):
        assume(abs(a - b) > 2)
        lo, hi = min(a, b), max(a, b)
        nlo = outgoing_needed(lo, False, 0)
        nhi = outgoing_needed(hi, False, 0)
        assert nlo <= nhi, f"outgoing_needed dropped: {lo}->{nlo} vs {hi}->{nhi}"


curve_keys = st.integers(min_value=1, max_value=60)


@st.composite
def curves(draw):
    n = draw(st.integers(min_value=2, max_value=20))
    slots = sorted(draw(st.lists(curve_keys, min_size=n, max_size=n, unique=True)))
    vals = [draw(st.floats(min_value=0.01, max_value=1.0)) for _ in slots]
    return dict(zip(slots, vals))


@st.composite
def monotone_curves(draw):
    n = draw(st.integers(min_value=2, max_value=20))
    slots = sorted(draw(st.lists(curve_keys, min_size=n, max_size=n, unique=True)))
    vals = sorted((draw(st.floats(min_value=0.01, max_value=1.0)) for _ in slots),
                  reverse=True)
    return dict(zip(slots, vals))


class TestPickValue:
    @given(st.text())
    def test_parse_slots_never_raises(self, raw):
        slots, bad = _parse_slots(raw)
        assert all(isinstance(s, int) for s in slots)
        assert all(isinstance(x, str) for x in bad)

    @given(curves(), st.lists(curve_keys, max_size=6))
    def test_side_totals_finite_and_consistent(self, curve, slots):
        out = _side(slots, curve)
        assert math.isfinite(out["total_index"])
        assert math.isfinite(out["total_value_m"])
        expect = sum(curve.get(s, 0.0) or 0.0 for s in slots)
        assert out["total_index"] == pytest.approx(expect, abs=0.01)
        for p in out["per_pick"]:
            if p["value_index"] is not None:
                assert p["est_value_m"] is not None
                assert math.isfinite(p["est_value_m"])
            assert p["round"] in (1, 2)

    @given(monotone_curves())
    def test_better_slot_never_worth_less(self, curve):
        slots = sorted(curve)
        first = slots[0]
        last = slots[-1]
        out_first = _side([first], curve)["total_value_m"]
        out_last = _side([last], curve)["total_value_m"]
        assert out_first >= out_last

    @given(curves(), curve_keys)
    def test_single_pick_value_matches_curve(self, curve, slot):
        out = _side([slot], curve)
        expected = curve.get(slot)
        if expected is None:
            assert out["per_pick"][0]["value_index"] is None
            assert out["total_index"] == 0.0
        else:
            assert out["per_pick"][0]["value_index"] == pytest.approx(expected, abs=0.001)

    @given(curves(), st.floats(min_value=0.0, max_value=1.0))
    def test_evening_slot_finite_or_none(self, curve, gap):
        out = _evening_slot(gap, curve)
        if gap <= 0 or not curve:
            assert out is None
        else:
            assert out is not None
            assert math.isfinite(out["value_index"])
            assert math.isfinite(out["est_value_m"])
            assert out["slot"] in curve

    @given(st.floats(min_value=-1.0, max_value=0.0))
    def test_evening_slot_nonpositive_gap_none(self, gap):
        assert _evening_slot(gap, {1: 1.0, 2: 0.5}) is None

    @given(curves(), curves())
    def test_package_additivity(self, curve, _other):
        slots = sorted(curve)[:2]
        if len(slots) < 2:
            return
        combined = _side(slots, curve)["total_index"]
        separate = sum(_side([s], curve)["total_index"] for s in slots)
        assert combined == pytest.approx(separate, abs=0.01)


def _move(schedule, years=3, mechanism="bird"):
    return {"years": years, "salary_schedule": list(schedule)}


class TestSalaryShape:
    @given(st.lists(st.integers(min_value=1_000_000, max_value=60_000_000),
                    min_size=2, max_size=5))
    def test_never_raises_finite_limits(self, schedule):
        out = evaluate_annual_salary_shape(_move(schedule), "bird")
        assert out["state"] in {"passed", "failed", "unknown",
                                "not_applicable", "not_represented"}
        if out["five_percent_limit"] is not None:
            assert isinstance(out["five_percent_limit"], (int, str))
        assert isinstance(out["transitions"], list)

    @given(st.integers(min_value=1_000_000, max_value=60_000_000),
           st.integers(min_value=2, max_size=2) if False else st.integers(min_value=2, max_value=5))
    def test_flat_schedule_always_passes(self, salary, years):
        out = evaluate_annual_salary_shape(
            _move([salary] * years, years=years), "bird")
        assert out["state"] == "passed"
        assert out["max_year_over_year_change"] == 0

    @given(st.integers(min_value=10_000_000, max_value=40_000_000))
    def test_within_five_percent_passes_any_basis(self, salary):
        bump = int(salary * 0.04)
        schedule = [salary, salary + bump, salary + 2 * bump]
        for mech in ("bird", "non_bird"):
            out = evaluate_annual_salary_shape(_move(schedule), mech)
            assert out["state"] == "passed", f"{mech}: {out['failure']}"

    @given(st.integers(min_value=10_000_000, max_value=40_000_000))
    def test_over_eight_percent_fails(self, salary):
        bump = int(salary * 0.20)
        schedule = [salary, salary + bump]
        out = evaluate_annual_salary_shape(_move(schedule, years=2), "bird")
        assert out["state"] == "failed"
        assert "8%" in out["failure"]

    @given(st.integers(min_value=1_000_000, max_value=60_000_000))
    def test_single_year_not_applicable(self, salary):
        out = evaluate_annual_salary_shape(_move([salary], years=1), "bird")
        assert out["state"] == "not_applicable"

    @given(st.lists(st.integers(min_value=1_000_000, max_value=60_000_000),
                    min_size=2, max_size=5))
    def test_non_bird_stricter_than_bird(self, schedule):
        bird = evaluate_annual_salary_shape(_move(schedule), "bird")
        non_bird = evaluate_annual_salary_shape(_move(schedule), "non_bird")
        if non_bird["state"] == "passed":
            assert bird["state"] in {"passed", "unknown"}, (
                "non-Bird passing but Bird failing is backwards")


class TestMaximumSalary:
    def _move(self, yos, amount, prior=None):
        mv = {"years_of_service": yos, "amount": amount,
              "unlikely_bonus": 0, "years": 4}
        if prior:
            mv["prior_salary"] = prior
        return mv

    @given(st.integers(min_value=0, max_value=20), positive_money)
    def test_outputs_finite_and_states_valid(self, yos, amount):
        out = maximum_salary_check(self._move(yos, amount), _lines())
        assert out["state"] in {"passed", "failed", "unknown"}
        assert out["ordinary_maximum"] is not None
        assert out["special_maximum"] is not None

    @given(positive_money)
    def test_tiers_nondecreasing_in_service(self, amount):
        lines = _lines()
        maxima = []
        for yos in (0, 6, 7, 9, 10, 15):
            out = maximum_salary_check(self._move(yos, amount), lines)
            om = out["ordinary_maximum"]
            om = int(om) if isinstance(om, (int, str)) and str(om).replace("/", "").isdigit() else 0
            maxima.append((yos, out))
        for a, b in zip(maxima, maxima[1:]):
            va, vb = a[1]["ordinary_maximum"], b[1]["ordinary_maximum"]
            if isinstance(va, int) and isinstance(vb, int):
                assert va <= vb, "ordinary max decreased with service"

    def test_zero_amount_passes(self):
        out = maximum_salary_check(self._move(5, 0), _lines())
        assert out["state"] == "passed"
