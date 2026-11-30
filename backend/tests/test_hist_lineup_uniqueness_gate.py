import sys
import tempfile
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

CANONICAL = Path(__file__).resolve().parent.parent / "data" / "warehouse-runtime.duckdb"

DDL = ("CREATE TABLE silver_hist_lineups (season BIGINT, season_type VARCHAR, "
       "measure_type VARCHAR, per_mode VARCHAR, group_id VARCHAR, team_id BIGINT, min DOUBLE)")


def make_db(rows):
    db = Path(tempfile.mkdtemp(prefix="histlu-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute(DDL)
    con.executemany("INSERT INTO silver_hist_lineups VALUES (?,?,?,?,?,?,?)", rows)
    con.close()
    return db


def base_row(season=2024, stype="regular-season", measure="base", pmode="totals", gid="-1-2-3-4-5-", tid=1610612737):
    return (season, stype, measure, pmode, gid, tid, 120.0)


@pytest.mark.skipif(not CANONICAL.exists(), reason="canonical warehouse fixture not present")
def test_canonical_has_zero_uniqueness_violations():
    probs = rw.check_invariants(CANONICAL)
    assert not [p for p in probs if "silver_hist_lineups" in p], probs


def test_distinct_measure_rows_pass():
    rows = [base_row(measure=m) for m in ("base", "advanced", "usage", "scoring", "misc", "defense", "opponent")]
    probs = rw.check_invariants(make_db(rows))
    assert not [p for p in probs if "silver_hist_lineups" in p], probs


def test_distinct_season_types_pass():
    rows = [base_row(stype="regular-season"), base_row(stype="playoffs")]
    probs = rw.check_invariants(make_db(rows))
    assert not [p for p in probs if "silver_hist_lineups" in p], probs


def test_exact_duplicate_key_flagged():
    rows = [base_row(), base_row()]
    probs = rw.check_invariants(make_db(rows))
    assert any("multiple rows" in p for p in probs), probs


def test_same_lineup_two_per_modes_passes():
    rows = [base_row(pmode="totals"), base_row(pmode="pergame")]
    probs = rw.check_invariants(make_db(rows))
    assert not [p for p in probs if "silver_hist_lineups" in p], probs
