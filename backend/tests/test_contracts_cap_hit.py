import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def _con():
    warehouse = Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb"
    if not warehouse.exists():
        pytest.skip("warehouse fixture absent")
    import duckdb

    return duckdb.connect(str(warehouse), read_only=True)




def _has_cap_hit(con):
    cols = [r[1] for r in con.execute("PRAGMA table_info(silver_contracts)").fetchall()]
    return "CAP_HIT" in cols

def test_cap_hit_invariant_sum_equals_group_max():
    con = _con()
    try:
        if not _has_cap_hit(con):
            pytest.skip("pre-publish warehouse without CAP_HIT; enforce post-publish")
        violations = con.execute(
            """
            SELECT COUNT(*) FROM (
                SELECT PLAYER_ID, TEAM, SEASON_YEAR
                FROM silver_contracts
                GROUP BY 1, 2, 3
                HAVING ABS(SUM(CAP_HIT) - MAX(SALARY)) > 0.01
            )
            """
        ).fetchone()[0]
        assert violations == 0
    finally:
        con.close()


def test_cap_hit_single_primary_per_dup_group():
    con = _con()
    try:
        if not _has_cap_hit(con):
            pytest.skip("pre-publish warehouse without CAP_HIT; enforce post-publish")
        violations = con.execute(
            """
            SELECT COUNT(*) FROM (
                SELECT PLAYER_ID, TEAM, SEASON_YEAR
                FROM silver_contracts
                GROUP BY 1, 2, 3
                HAVING COUNT(*) > 1 AND SUM(CASE WHEN CAP_HIT > 0 THEN 1 ELSE 0 END) != 1
            )
            """
        ).fetchone()[0]
        assert violations == 0
    finally:
        con.close()
