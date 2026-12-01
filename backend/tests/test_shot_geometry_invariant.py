import sys
import tempfile
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import refresh_warehouse as rw


def build(rows, with_zone_col=True):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    zone = ", shot_zone_basic VARCHAR" if with_zone_col else ""
    con.execute(
        "CREATE TABLE silver_hist_shots (x_legacy BIGINT, y_legacy BIGINT, "
        f"shot_value BIGINT, shot_distance BIGINT{zone})")
    for r in rows:
        if with_zone_col:
            con.execute("INSERT INTO silver_hist_shots VALUES (?,?,?,?,?)", r)
        else:
            con.execute("INSERT INTO silver_hist_shots VALUES (?,?,?,?)", r)
    con.close()
    return path


def flagged(path):
    con = duckdb.connect(str(path), read_only=True)
    try:
        return rw.check_shot_geometry_invariants(con)
    finally:
        con.close()


def test_corrupt_zero_at_distance_flagged():
    path = build([(223, 2, 3, 0, "Left Corner 3")])
    probs = flagged(path)
    assert len(probs) == 1
    assert "zero-distance corruption" in probs[0]


def test_legitimate_rim_zero_not_flagged():
    path = build([(2, 3, 2, 0, "Restricted Area"), (0, 8, 2, 0, "Restricted Area")])
    assert flagged(path) == []


def test_null_zone_flagged():
    path = build([(223, 2, 3, 22, None)])
    probs = flagged(path)
    assert any("NULL" in p for p in probs)


def test_clean_rows_pass():
    path = build([(223, 2, 3, 22, "Left Corner 3"), (0, 300, 3, 30, "Above the Break 3")])
    assert flagged(path) == []


def test_missing_zone_column_skips_zone_check():
    path = build([(223, 2, 3, 22)], with_zone_col=False)
    assert flagged(path) == []
