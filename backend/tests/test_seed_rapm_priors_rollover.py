import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import seed_rapm_priors as srp


def test_end_year_and_label_roundtrip():
    assert srp.end_year_of("2025-26") == 2026
    assert srp.label_for_end_year(2026) == "2025-26"
    assert srp.label_for_end_year(2022) == "2021-22"


def test_season_label_allows_completed_season():
    latest = srp.end_year_of(srp.completed_season_label())
    label = srp.season_label(latest)
    assert label == srp.completed_season_label()


def test_season_label_rejects_live_and_future():
    latest = srp.end_year_of(srp.completed_season_label())
    with pytest.raises(ValueError, match="never a prior"):
        srp.season_label(latest + 1)
    with pytest.raises(ValueError, match="never a prior"):
        srp.season_label(latest + 5)


def test_season_label_rejects_pre_coverage():
    with pytest.raises(ValueError, match=">="):
        srp.season_label(srp.FIRST_PRIOR_END_YEAR - 1)


def test_prior_end_years_extends_through_completed():
    years = srp.prior_end_years()
    assert years[0] == srp.FIRST_PRIOR_END_YEAR
    assert years[-1] == srp.end_year_of(srp.completed_season_label())
    assert len(years) == years[-1] - years[0] + 1


def test_compute_guard_rejects_live_season():
    import polars as pl
    completed_end = srp.end_year_of(srp.completed_season_label())
    live = srp.label_for_end_year(completed_end + 1)
    with pytest.raises(ValueError, match="never a prior"):
        srp.compute_season_rapm(pl.DataFrame({"points": [1.0]}), live)


def test_completed_season_is_no_longer_blocked():
    completed = srp.completed_season_label()
    assert completed >= "2025-26"
    srp.season_label(srp.end_year_of(completed))
