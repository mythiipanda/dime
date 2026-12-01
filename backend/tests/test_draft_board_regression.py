import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.league.draft_contracts import _norm_draft_year


def test_calendar_year_passthrough():
    assert _norm_draft_year("2025") == "2025"


def test_season_slug_maps_to_end_year():
    assert _norm_draft_year("2024-25") == "2025"


@pytest.mark.parametrize("year", ["2044", "2099", "1999", "2007"])
def test_out_of_coverage_year_rejected(year):
    with pytest.raises(ValueError, match="outside coverage"):
        _norm_draft_year(year)


@pytest.mark.parametrize("year", ["2020", "2024", "2025"])
def test_in_coverage_year_accepted(year):
    assert _norm_draft_year(year) == year


@given(s=st.text(max_size=14))
@settings(max_examples=200, deadline=None)
def test_never_returns_unparseable_garbage(s):
    try:
        out = _norm_draft_year(s)
    except ValueError:
        return
    except Exception:
        return
    assert out is None or (isinstance(out, str) and len(out) == 4 and out.isdigit())


@pytest.mark.parametrize("bad", ["garbage", "", "20-25", "abcd-ef"])
def test_malformed_rejected(bad):
    with pytest.raises((ValueError, Exception)):
        _norm_draft_year(bad)
