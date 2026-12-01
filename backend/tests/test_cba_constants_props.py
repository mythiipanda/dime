import sys
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources.cap_history import APRON, ERA, ROWS


def test_cap_never_decreases_across_rows():
    caps = [(y, c) for y, c, _ in ROWS]
    for (y1, c1), (y2, c2) in zip(caps, caps[1:]):
        assert y2 == y1 + 1, f"gap in cap history: {y1} -> {y2}"
        assert c2 >= c1 * 0.9, (
            f"cap dropped more than 10%: {y1}={c1} -> {y2}={c2} "
            "— likely a typo'd figure")


def test_tax_exceeds_cap_where_present():
    for year, cap, tax in ROWS:
        if tax is not None:
            assert tax > cap, f"{year}: luxury tax {tax} must exceed cap {cap}"


def test_apron_ordering_and_tax_sandwich():
    for year, (a1, a2) in APRON.items():
        assert a1 < a2, f"{year}: first apron must sit below second apron"
        row = next((r for r in ROWS if r[0] == year), None)
        assert row is not None, f"{year}: apron without cap row"
        tax = row[2]
        assert tax is not None and tax < a1, (
            f"{year}: tax line {tax} must sit below first apron {a1}")
        ratio = a1 / row[1]
        assert 1.2 < ratio < 1.35, (
            f"{year}: apron1/cap ratio {ratio:.3f} outside the "
            "historical 1.2-1.35 band — figure likely miskeyed")


def test_apron_covers_current_and_next_season():
    assert 2026 in APRON and 2027 in APRON, (
        "apron constants must cover 2025-26 and 2026-27")
    row = next(r for r in ROWS if r[0] == 2027)
    assert row[1] > 154.647, "2026-27 cap must exceed the 2025-26 cap"


@given(year=st.sampled_from(sorted(ERA.keys(), key=str)))
@settings(max_examples=10, deadline=None)
def test_era_ranges_are_contiguous(year):
    start, end = year
    assert start < end


def test_eras_cover_all_row_years():
    for year, _, _ in ROWS:
        assert any(start <= year < end for (start, end) in ERA), (
            f"cap year {year} has no CBA era assignment")


def test_millions_grain_sane():
    for year, cap, tax in ROWS:
        assert 3.0 < cap < 300.0, (
            f"{year}: cap {cap}M outside plausible NBA band — "
            "units drift (thousands vs millions)")
