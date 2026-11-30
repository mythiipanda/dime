"""Hypothesis property tests for shot-chart payload builders and filter parsers."""
import json
import math
import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, assume
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.shots.chart import _zones_for, _region_clause
from shared.tools.shots import zones as zmod


def _json_finite(value):
    if isinstance(value, float):
        return math.isfinite(value)
    if isinstance(value, dict):
        return all(_json_finite(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return all(_json_finite(v) for v in value)
    return True


row_strategy = st.fixed_dictionaries({
    "region": st.sampled_from(["Restricted Area|Center", "In The Paint (Non-RA)|Center",
                                "Mid-Range|Left", "Mid-Range|Right Side",
                                "Above the Break 3|Center", "Corner 3|Left"]),
    "zone": st.sampled_from(list(zmod.ZONE_KEYS)),
    "cx": st.one_of(st.none(), st.floats(min_value=-300, max_value=300, allow_nan=False, allow_infinity=False)),
    "cy": st.one_of(st.none(), st.floats(min_value=-100, max_value=500, allow_nan=False, allow_infinity=False)),
    "att": st.integers(min_value=-5, max_value=5000),
    "makes": st.integers(min_value=0, max_value=5000),
})


class _FakeCon:
    pass


def _run_zones_for(rows):
    pkg = sys.modules["shared.tools.shots"]
    orig_qrows, orig_zone = pkg._qrows, pkg._zone_case_sql
    pkg._qrows = lambda con, sql, params: rows
    pkg._zone_case_sql = lambda: "zone"
    try:
        return _zones_for(_FakeCon(), "1=1", [])
    finally:
        pkg._qrows, pkg._zone_case_sql = orig_qrows, orig_zone


@given(rows=st.lists(row_strategy, max_size=30))
@settings(max_examples=200, deadline=None)
def test_zones_for_transform_fidelity(rows):
    out = _run_zones_for(rows)
    survivors = {}
    for r in rows:
        if int(r["att"] or 0) > 0:
            survivors[r["region"]] = r
    assert set(out.keys()) <= set(survivors.keys()), "no region may appear without an att>0 row"
    for region, r in survivors.items():
        assert region in out, "surviving rows must appear in output"
        z = out[region]
        att = int(r["att"] or 0)
        makes = int(r["makes"] or 0)
        assert z["att"] == att
        assert z["makes"] == makes
        assert z["pct"] == round(100.0 * makes / att, 1), "pct must be exact makes/att fidelity"
        assert math.isfinite(z["x"]) and math.isfinite(z["y"])
        assert math.isfinite(z["pct"])
    assert _json_finite(out)
    json.dumps(out)


@given(rows=st.lists(row_strategy, min_size=1, max_size=30))
@settings(max_examples=200, deadline=None)
def test_zones_for_no_nan_or_inf_in_rendered_json(rows):
    out = _run_zones_for(rows)
    rendered = json.dumps(out)
    assert "nan" not in rendered.lower() or "nan" in json.dumps(list(zmod.ZONE_KEYS)).lower()
    assert "Infinity" not in rendered


@given(label=st.one_of(st.none(), st.text(max_size=40)))
@settings(max_examples=200)
def test_zone_of_label_never_raises_and_maps_consistently(label):
    out = zmod.zone_of_label(label)
    if label is None:
        assert out is None
    elif out is not None:
        assert out in zmod.ZONE_KEYS


@given(raw=st.text(max_size=60))
@settings(max_examples=200)
def test_parse_zones_output_always_subset_or_raises(raw):
    try:
        out = zmod.parse_zones(raw)
    except ValueError:
        return
    assert out <= set(zmod.ZONE_KEYS)
    assert len(out) >= 1


@given(pieces=st.lists(st.sampled_from(list(zmod.ZONE_KEYS)), min_size=1, max_size=4, unique=True))
@settings(max_examples=100)
def test_parse_zones_round_trip_valid_zones(pieces):
    raw = ",".join(pieces)
    assert zmod.parse_zones(raw) == set(pieces)


@given(raw=st.text(max_size=40))
@settings(max_examples=200)
def test_parse_periods_output_shape(raw):
    try:
        out = zmod.parse_periods(raw)
    except ValueError:
        return
    if out is not None:
        assert all(isinstance(p, int) and 1 <= p <= 5 for p in out)


@given(period=st.one_of(st.none(), st.integers(min_value=-2, max_value=12), st.text(max_size=4)),
       allowed=st.one_of(st.none(), st.sets(st.integers(min_value=1, max_value=5), max_size=4)))
@settings(max_examples=200)
def test_period_matches_ot_bucket_consistency(period, allowed):
    out = zmod.period_matches(period, allowed)
    assert isinstance(out, bool)
    if allowed is None:
        assert out is True
    elif isinstance(period, int) and period >= 5:
        assert out == (5 in allowed)
    elif isinstance(period, int) and 1 <= period < 5:
        assert out == (period in allowed)


@given(raw=st.text(max_size=30))
@settings(max_examples=200)
def test_parse_late_clock_bounds(raw):
    try:
        out = zmod.parse_late_clock(raw)
    except ValueError:
        digits = raw.strip()
        try:
            v = int(digits)
        except (TypeError, ValueError):
            return
        assert v < 0 or v > 720, "out-of-range ints must raise"
        return
    if out is not None:
        assert 0 <= out <= 720


@given(region=st.sampled_from(["Zone|Left Side", "Zone|Right Side", "Zone|Center", "Zone|Left", "Zone|Right", "Zone|", "Zone"]))
@settings(max_examples=50)
def test_region_clause_never_raises_and_valid_output(region):
    out = _region_clause(region)
    assert out in ("L", "R", "C")
    if "|Left" in region:
        assert out == "L"
    elif "|Right" in region:
        assert out == "R"
