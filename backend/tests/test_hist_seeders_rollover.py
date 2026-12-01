import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import seed_hist_pbp as pbp
import seed_sdv_history as sdv


def test_pbp_default_years_extend_through_completed():
    years = pbp.default_years()
    assert years[0] == 2021
    assert years[-1] == pbp.completed_end_year()
    assert years[-1] >= 2026


def test_pbp_parse_allows_completed_end_year():
    cap = pbp.completed_end_year()
    assert cap in pbp.parse_years(str(cap))


def test_pbp_parse_rejects_future_end_year():
    cap = pbp.completed_end_year()
    with pytest.raises(SystemExit):
        pbp.parse_years(str(cap + 1))


def test_pbp_parse_rejects_pre_coverage():
    with pytest.raises(SystemExit):
        pbp.parse_years("1996")


def test_pbp_completed_end_year_matches_calendar():
    from datetime import date
    from shared.tools._core import completed_season_for_date
    expected = int(completed_season_for_date(date.today())[:4]) + 1
    assert pbp.completed_end_year() == expected


def test_sdv_completed_end_year_matches_calendar():
    assert sdv.completed_end_year() == pbp.completed_end_year()


def test_sdv_label_roundtrip():
    assert sdv.label(2026) == "2025-26"
    assert sdv.label(1997) == "1996-97"
