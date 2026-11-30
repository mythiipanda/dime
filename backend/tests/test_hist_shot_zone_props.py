import json
import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from seed_sportsdataverse import shot_zone_basic  # noqa: E402

LABELS = {
    "Backcourt", "Left Corner 3", "Right Corner 3", "Above the Break 3",
    "Restricted Area", "In The Paint (Non-RA)", "Mid-Range",
}

coord = st.integers(min_value=-300, max_value=300)
ycoord = st.integers(min_value=-60, max_value=940)


@settings(max_examples=200, derandomize=True)
@given(x=coord, y=ycoord, is3=st.booleans())
def test_label_always_valid_and_deterministic(x, y, is3):
    a = shot_zone_basic(x, y, is3)
    assert a in LABELS
    assert shot_zone_basic(x, y, is3) == a


@settings(max_examples=200, derandomize=True)
@given(x=coord, y=ycoord, is3=st.booleans())
def test_corner_symmetry_mirror(x, y, is3):
    a = shot_zone_basic(x, y, is3)
    b = shot_zone_basic(-x, y, is3)
    if a == "Left Corner 3":
        assert b == "Right Corner 3"
    elif a == "Right Corner 3":
        assert b == "Left Corner 3"
    else:
        assert a == b


@settings(max_examples=200, derandomize=True)
@given(x=coord, y=ycoord, is3=st.booleans())
def test_zone_geometry_invariants(x, y, is3):
    z = shot_zone_basic(x, y, is3)
    if z in ("Left Corner 3", "Right Corner 3"):
        assert abs(x) >= 220 and y <= 87.5
    if z == "Backcourt":
        assert y >= 419
    if z == "Restricted Area":
        assert x * x + y * y <= 1600 and y <= 39
    if z == "In The Paint (Non-RA)":
        assert abs(x) <= 80 and y <= 138
        assert not (x * x + y * y <= 1600 and y <= 39)
    if z == "Above the Break 3":
        assert is3


@settings(max_examples=100, derandomize=True)
@given(x=coord, y=ycoord)
def test_shot_value_only_changes_atb3_vs_midrange(x, y):
    z3 = shot_zone_basic(x, y, True)
    z2 = shot_zone_basic(x, y, False)
    if z3 != z2:
        assert z3 == "Above the Break 3"


def test_reproduces_nba_feed_labels_on_fixture():
    rows = json.loads((Path(__file__).parent / "fixtures" / "shot_zone_sample.json").read_text())
    mismatches = []
    for x, y, expected, sv in rows:
        got = shot_zone_basic(x, y, sv == 3)
        if got != expected:
            mismatches.append((x, y, expected, got))
    assert len(mismatches) <= 2, f"{len(mismatches)}/200 mismatches: {mismatches[:5]}"


@pytest.mark.canonical_warehouse
def test_reproduces_nba_feed_labels_at_scale():
    import duckdb
    wh = Path(__file__).resolve().parents[1] / "data" / "warehouse.duckdb"
    if not wh.exists():
        pytest.skip("canonical warehouse not present")
    con = duckdb.connect(str(wh), read_only=True)
    rows = con.execute(
        "SELECT LOC_X, LOC_Y, SHOT_ZONE_BASIC, CASE WHEN SHOT_TYPE LIKE '3PT%' THEN 3 ELSE 2 END "
        "FROM silver_shots"
    ).fetchall()
    total = len(rows)
    mism = sum(1 for x, y, exp, sv in rows if shot_zone_basic(x, y, sv == 3) != exp)
    rate = 1 - mism / total
    assert rate >= 0.995, f"reproduction {rate:.4f} below 0.995 ({mism}/{total})"
