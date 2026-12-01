from fractions import Fraction

import duckdb
import pytest

from scripts import seed_free_agents as sf
from scripts import vendor_cap as vc
from shared.sources import cap_history
from shared.sources.cba_article_vii import (
    BAE_CAP_RATE,
    CBA_ARTICLE_VII_SEASONS,
    NTMLE_CAP_RATE,
    ROOM_EXCEPTION_CAP_RATE,
    TMLE_BASE_AMOUNT,
    TMLE_BASE_SEASON,
    cba_article_vii_provenance,
    cba_cap_lines,
    cba_exception_amounts,
)
from shared.tools.cap_rules import CAP
from shared.tools.league import cba_cap
from shared.tools.league.cap_lines import resolve_cap_lines
from shared.tools.signing_rules import (
    MINIMUM_CAP_BY_START_YEAR,
    OFFICIAL_EXCEPTION_AMOUNTS,
)

EXPECTED_LINES = {
    "2023-24": {"cap": 136_021_000, "tax": 165_294_000,
                "apron1": 172_346_000, "apron2": 182_794_000},
    "2024-25": {"cap": 140_588_000, "tax": 170_814_000,
                "apron1": 178_132_000, "apron2": 188_931_000},
    "2025-26": {"cap": 154_647_000, "tax": 187_895_000,
                "apron1": 195_945_000, "apron2": 207_824_000},
    "2026-27": {"cap": 164_961_000, "tax": 200_428_000,
                "apron1": 209_015_000, "apron2": 221_686_000},
}

EXPECTED_EXCEPTIONS = {
    "2023-24": {"ntmle": 12_405_000, "tmle": 5_000_000,
                "bae": 4_516_000, "room_exception": 7_723_000},
    "2024-25": {"ntmle": 12_822_000, "tmle": 5_168_000,
                "bae": 4_668_000, "room_exception": 7_983_000},
    "2025-26": {"ntmle": 14_104_000, "tmle": 5_685_000,
                "bae": 5_134_000, "room_exception": 8_781_000},
    "2026-27": {"ntmle": 15_044_000, "tmle": 6_064_000,
                "bae": 5_477_000, "room_exception": 9_366_000},
}


def _nearest_thousand(value: Fraction) -> int:
    return int((value + 500) / 1000) * 1000


@pytest.mark.parametrize("season", CBA_ARTICLE_VII_SEASONS)
def test_article_vii_exact_values_are_season_keyed(season):
    assert tuple(EXPECTED_LINES) == CBA_ARTICLE_VII_SEASONS
    assert tuple(EXPECTED_EXCEPTIONS) == CBA_ARTICLE_VII_SEASONS
    assert cba_cap_lines(season) == EXPECTED_LINES[season]
    assert cba_exception_amounts(season) == EXPECTED_EXCEPTIONS[season]


@pytest.mark.parametrize("season", CBA_ARTICLE_VII_SEASONS)
def test_exception_amounts_match_article_vii_formula_computation(season):
    assert NTMLE_CAP_RATE == 0.0912
    assert BAE_CAP_RATE == 0.0332
    assert ROOM_EXCEPTION_CAP_RATE == 0.05678
    assert TMLE_BASE_AMOUNT == 5_000_000
    assert TMLE_BASE_SEASON == "2023-24"
    cap = EXPECTED_LINES[season]["cap"]
    base_cap = EXPECTED_LINES["2023-24"]["cap"]
    computed = {
        "ntmle": _nearest_thousand(Fraction(cap * 912, 10_000)),
        "tmle": _nearest_thousand(Fraction(5_000_000 * cap, base_cap)),
        "bae": _nearest_thousand(Fraction(cap * 332, 10_000)),
        "room_exception": _nearest_thousand(Fraction(cap * 5_678, 100_000)),
    }
    assert cba_exception_amounts(season) == computed
    assert computed == EXPECTED_EXCEPTIONS[season]


@pytest.mark.parametrize("season", CBA_ARTICLE_VII_SEASONS)
def test_season_keyed_consumers_resolve_the_same_constants(season):
    assert OFFICIAL_EXCEPTION_AMOUNTS[season] == EXPECTED_EXCEPTIONS[season]
    start_year = int(season[:4])
    assert MINIMUM_CAP_BY_START_YEAR[start_year] == EXPECTED_LINES[season]["cap"]
    con = duckdb.connect()
    try:
        resolved = resolve_cap_lines(con, season)
    finally:
        con.close()
    assert resolved["ok"] is True
    assert resolved["source"] == "cap_history_source_data"
    assert resolved["exact"] is True
    assert resolved["lines"] == EXPECTED_LINES[season]


def test_current_cap_and_former_duplicate_sources_share_2026_27_constants():
    lines = cba_cap_lines("2026-27")
    exceptions = cba_exception_amounts("2026-27")
    assert CAP == lines
    assert cba_cap.CAP == lines
    assert sf.CAP_2026_27 == lines
    assert vc.THRESHOLDS == {"season": "2026-27", **lines}
    assert sf.EXCEPTIONS_2026_27 == {
        "ntmle": exceptions["ntmle"],
        "tmle": exceptions["tmle"],
        "room": exceptions["room_exception"],
        "bae": exceptions["bae"],
    }


def test_cap_history_rows_use_the_same_article_vii_source():
    rows = {int(row["season"]): row for row in cap_history.history().frame.to_dicts()}
    for season in CBA_ARTICLE_VII_SEASONS:
        end_year = int(season[:4]) + 1
        row = rows[end_year]
        expected = EXPECTED_LINES[season]
        assert int(row["salary_cap"]) == expected["cap"]
        assert int(row["luxury_tax"]) == expected["tax"]
        assert int(row["apron_1"]) == expected["apron1"]
        assert int(row["apron_2"]) == expected["apron2"]


def test_every_exact_season_has_release_and_formula_provenance():
    for season in CBA_ARTICLE_VII_SEASONS:
        provenance = cba_article_vii_provenance(season)
        assert provenance["release_url"].startswith("https://pr.nba.com/")
        assert "Article VII" in provenance["formula_source"]["label"]
        assert "NBA Communications" in provenance["formula_source"]["published_amounts"]
        assert "3.32%" in provenance["formula_source"]["bae_amount_basis"]
        assert "$1,000 precision" in provenance["formula_source"]["stored_precision"]
        assert set(provenance["formula_source"]["exception_rules"]) == {
            "ntmle", "tmle", "bae", "room_exception"}
