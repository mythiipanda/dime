import math

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

from backend.shared.tools.league.draft_contracts import (
    _contract_regression,
    _contract_score,
    _contract_over_under,
)
from backend.shared.tools.league.trade_value import (
    _pick_value_for_slot,
    _tpe_creation_block,
    PICK_VALUE_M,
)

fin = st.floats(min_value=0.0, max_value=500.0, allow_nan=False, allow_infinity=False)

USE_W = {"PTS": 1.0, "REB": 0.5, "AST": 0.7, "STL": 1.5, "BLK": 1.5, "TOV": -0.8}


class TestContractScore:

    @given(
        gp=st.integers(min_value=-5, max_value=82),
        pts=fin, reb=fin, ast=fin, stl=fin, blk=fin, tov=fin,
    )
    @settings(max_examples=200)
    def test_none_or_finite(self, gp, pts, reb, ast, stl, blk, tov):
        row = ("P", "T", gp, pts, reb, ast, stl, blk, tov)
        out = _contract_score(row, USE_W)
        if gp <= 0:
            assert out is None
        else:
            assert out is not None and math.isfinite(out)

    @given(gp=st.integers(min_value=1, max_value=82), base=fin)
    @settings(max_examples=100)
    def test_monotone_in_positive_weight_stat(self, gp, base):
        low = _contract_score(("P", "T", gp, base, 5, 5, 1, 1, 2), USE_W)
        high = _contract_score(("P", "T", gp, base + 20, 5, 5, 1, 1, 2), USE_W)
        assert high > low

    @given(gp=st.integers(min_value=1, max_value=82), tov=fin)
    @settings(max_examples=50)
    def test_antitone_in_turnovers(self, gp, tov):
        low = _contract_score(("P", "T", gp, 20, 5, 5, 1, 1, tov), USE_W)
        high = _contract_score(("P", "T", gp, 20, 5, 5, 1, 1, tov + 5), USE_W)
        assert high < low


fitted_row = st.fixed_dictionaries({
    "SCORE": st.floats(min_value=0.0, max_value=80.0, allow_nan=False).map(
        lambda x: round(x, 4)),
    "SALARY": st.integers(min_value=0, max_value=60_000_000),
})


class TestContractRegression:

    @given(rows=st.lists(fitted_row, min_size=2, max_size=40))
    @settings(max_examples=200)
    def test_finite_or_raises(self, rows):
        rows = [dict(r) for r in rows]
        scores = {r["SCORE"] for r in rows}
        try:
            slope, intercept = _contract_regression(rows)
        except ValueError:
            assert len(scores) == 1 or len(rows) < 2
            return
        assert math.isfinite(slope) and math.isfinite(intercept)
        for f in rows:
            assert isinstance(f["PREDICTED"], int)
            assert isinstance(f["RESIDUAL"], int)
            assert math.isfinite(f["PREDICTED"])

    @given(rows=st.lists(fitted_row, min_size=3, max_size=30))
    @settings(max_examples=100)
    def test_residuals_sum_near_zero(self, rows):
        rows = [dict(r) for r in rows]
        if len({r["SCORE"] for r in rows}) < 2:
            return
        _contract_regression(rows)
        total = sum(f["RESIDUAL"] for f in rows)
        assert abs(total) <= len(rows)

    @given(rows=st.lists(fitted_row, min_size=2, max_size=20))
    @settings(max_examples=100)
    def test_predicted_ordered_in_score_when_positive_slope(self, rows):
        rows = [dict(r) for r in rows]
        if len({r["SCORE"] for r in rows}) < 2:
            return
        original_scores = [r["SCORE"] for r in rows]
        slope, _ = _contract_regression(rows)
        paired = sorted(zip(original_scores, (f["PREDICTED"] for f in rows)),
                        key=lambda t: t[0])
        preds = [p for _, p in paired]
        if slope > 0:
            assert preds == sorted(preds)
        elif slope < 0:
            assert preds == sorted(preds, reverse=True)


class TestOverUnder:

    @given(rows=st.lists(fitted_row, min_size=0, max_size=30), span=st.integers(min_value=1, max_value=10))
    @settings(max_examples=200)
    def test_output_rows_from_input(self, rows, span):
        rows = [dict(r, RESIDUAL=int(r["SALARY"]) % 1000) for r in rows]
        out = _contract_over_under(rows, span)
        assert len(out) <= 2 * span
        assert all(o in rows for o in out)

    @given(rows=st.lists(fitted_row, min_size=3, max_size=30))
    @settings(max_examples=100)
    def test_top_residual_first(self, rows):
        rows = [dict(r, RESIDUAL=int(r["SALARY"]) % 500) for r in rows]
        out = _contract_over_under(rows, 1)
        best = max(rows, key=lambda f: f["RESIDUAL"])
        worst = min(rows, key=lambda f: f["RESIDUAL"])
        assert out[0] is best or out[0]["RESIDUAL"] == best["RESIDUAL"]
        assert out[-1]["RESIDUAL"] == worst["RESIDUAL"]


class TestPickValue:

    @given(slot=st.integers(min_value=-10, max_value=100))
    @settings(max_examples=200)
    def test_fallback_finite_positive(self, slot):
        v = _pick_value_for_slot(slot, False, None)
        assert math.isfinite(v) and v > 0

    @given(slot=st.integers(min_value=1, max_value=30))
    @settings(max_examples=100)
    def test_frp_nonincreasing_in_slot(self, slot):
        if slot >= 30:
            return
        v1 = _pick_value_for_slot(slot, True, None)
        v2 = _pick_value_for_slot(slot + 1, True, None)
        assert v1 >= v2

    def test_slot_one_is_max(self):
        top = _pick_value_for_slot(1, True, None)
        for slot in range(2, 31):
            assert top >= _pick_value_for_slot(slot, True, None)

    def test_static_table_self_consistent(self):
        vals = [PICK_VALUE_M[k] for k in sorted(PICK_VALUE_M)]
        assert all(vals[i] >= vals[i + 1] for i in range(len(vals) - 1))


class TestTpeCreation:

    @given(
        outgoing=st.integers(min_value=0, max_value=80_000_000),
        incoming=st.integers(min_value=0, max_value=80_000_000),
        pay_before=st.integers(min_value=0, max_value=300_000_000),
        pay_after=st.integers(min_value=0, max_value=300_000_000),
        over_apron1=st.booleans(),
    )
    @settings(max_examples=300)
    def test_gating_and_amount(self, outgoing, incoming, pay_before, pay_after, over_apron1):
        lines = {"cap": 140_000_000}
        out = _tpe_creation_block(outgoing, incoming, pay_before, pay_after, over_apron1, lines)
        should_exist = (outgoing > incoming and pay_before > lines["cap"]
                        and pay_after > lines["cap"] and not over_apron1)
        if should_exist:
            assert out is not None
            assert out["amount"] == outgoing - incoming
            assert out["amount"] > 0
            assert math.isfinite(out["amount"])
        else:
            assert out is None

    @given(
        margin=st.integers(min_value=1, max_value=30_000_000),
    )
    @settings(max_examples=50)
    def test_amount_equals_margin(self, margin):
        lines = {"cap": 140_000_000}
        out = _tpe_creation_block(30_000_000, 30_000_000 - margin, 200_000_000, 190_000_000, False, lines)
        assert out is not None and out["amount"] == margin

    def test_apron_team_never_creates(self):
        lines = {"cap": 140_000_000}
        out = _tpe_creation_block(40_000_000, 10_000_000, 200_000_000, 180_000_000, True, lines)
        assert out is None

    def test_equal_salaries_create_nothing(self):
        lines = {"cap": 140_000_000}
        out = _tpe_creation_block(20_000_000, 20_000_000, 200_000_000, 190_000_000, False, lines)
        assert out is None
