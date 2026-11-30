import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import importlib.util

spec = importlib.util.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parents[1] / "scripts" / "refresh_warehouse.py")
rw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rw)

from backfill_season_gaps import season_gaps

CANONICAL = Path(__file__).resolve().parents[1] / "data" / "warehouse-runtime.duckdb"


def test_season_gaps_detection():
    assert season_gaps(["2022-23", "2023-24"]) == []
    assert season_gaps(["2022-23", "2024-25"]) == ["2023-24"]
    assert season_gaps(["2020-21", "2024-25"]) == ["2021-22", "2022-23", "2023-24"]
    assert season_gaps([]) == []
    assert season_gaps(["1996-2025"]) == []


def _warehouse_with_span(tmp_path, seasons, broad=False):
    db = tmp_path / "test.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_leaders_fg_pct (_season VARCHAR, x INTEGER)")
    for s in seasons:
        con.execute("INSERT INTO silver_leaders_fg_pct VALUES (?, 1)", [s])
    if broad:
        con.execute("CREATE TABLE silver_hist_gamelogs (_season VARCHAR, x INTEGER)")
        for year in range(2020, 2026):
            label = f"{year}-{str(year + 1)[2:]}"
            con.execute("INSERT INTO silver_hist_gamelogs VALUES (?, 1)", [label])
    con.close()
    return db


def test_invariant_flags_gap(tmp_path):
    db = _warehouse_with_span(tmp_path, ["2024-25", "2026-27"])
    problems = rw.check_invariants(db)
    assert any("silver_leaders_fg_pct" in p and "2025-26" in p for p in problems)


def test_invariant_clean_on_contiguous(tmp_path):
    db = _warehouse_with_span(tmp_path, ["2024-25", "2025-26", "2026-27"])
    problems = rw.check_invariants(db)
    assert not any("silver_leaders_fg_pct" in p and "gap" in p for p in problems)


def test_invariant_flags_dropped_history(tmp_path):
    db = _warehouse_with_span(tmp_path, ["2025-26", "2026-27"], broad=True)
    problems = rw.check_invariants(db)
    assert any("silver_leaders_fg_pct" in p and "back to" in p for p in problems)


def test_invariant_flags_missing_recent(tmp_path):
    db = _warehouse_with_span(tmp_path, ["2024-25"], broad=True)
    problems = rw.check_invariants(db)
    assert any("silver_leaders_fg_pct" in p and "through" in p for p in problems)


@pytest.mark.skipif(not CANONICAL.exists(), reason="canonical warehouse absent")
def test_canonical_violations_are_exactly_the_known_gaps():
    problems = rw.check_invariants(CANONICAL)
    span_problems = sorted(p for p in problems if "gap" in p or "span" in p)
    known = (
        ("silver_leaders_fg_pct", "2025-26"),
        ("silver_leaders_pts", "2023-24"),
        ("silver_rosters", "2024-25"),
    )
    for problem in span_problems:
        assert any(table in problem and season in problem
                   for table, season in known), (
            f"new span violation beyond the known backfill set: {problem}")

def test_coverage_checks_skip_narrow_fixtures(tmp_path):
    db = _warehouse_with_span(tmp_path, ["2024-25"], broad=False)
    problems = rw.check_invariants(db)
    assert not any("silver_leaders_fg_pct" in p and ("back to" in p or "through" in p)
                   for p in problems)
