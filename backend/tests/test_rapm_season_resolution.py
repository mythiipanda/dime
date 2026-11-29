import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from rapm import resolve_season


def _con(seasons):
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE silver_hist_possessions (_season VARCHAR, points INTEGER)")
    for s in seasons:
        con.execute("INSERT INTO silver_hist_possessions VALUES (?, 2)", [s])
    return con


def test_requested_season_with_coverage_is_kept():
    con = _con(["2024-25", "2025-26"])
    season, skip = resolve_season(con, "2024-25")
    assert season == "2024-25"
    assert skip is None


def test_uncovered_in_progress_season_resolves_to_latest_covered_with_logged_skip():
    con = _con(["2024-25", "2025-26"])
    season, skip = resolve_season(con, "2026-27")
    assert season == "2025-26"
    assert skip and "2026-27" in skip and "2025-26" in skip


def test_empty_possessions_table_skips_without_hard_fail():
    con = _con([])
    season, skip = resolve_season(con, "2026-27")
    assert season is None
    assert skip
