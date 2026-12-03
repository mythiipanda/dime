import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import hist_shot_geometry as geo
from seed_sportsdataverse import shot_zone_basic


def sql_zone(con, x, y, is_three):
    val = 3 if is_three else 2
    return con.execute(
        f"SELECT {geo.ZONE_CASE_SQL} FROM (SELECT {x} AS x_legacy, {y} AS y_legacy, {val} AS shot_value) t"
    ).fetchone()[0]


BOUNDARY = [-300, -268, -221, -220, -219, -81, -80, 0, 1, 2, 39, 40, 80, 81, 87, 88, 138, 139, 160, 220, 221, 250, 328, 418, 419, 500, 884]
coord = st.one_of(st.integers(-300, 900), st.sampled_from(BOUNDARY))


@given(x=coord, y=coord, is_three=st.booleans())
@settings(max_examples=300)
def test_sql_zone_matches_python_reference(x, y, is_three):
    con = duckdb.connect()
    try:
        assert sql_zone(con, x, y, is_three) == shot_zone_basic(x, y, is_three)
    finally:
        con.close()


def build(rows):
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_hist_shots (x_legacy BIGINT, y_legacy BIGINT, "
        "shot_value BIGINT, shot_distance BIGINT)")
    con.executemany("INSERT INTO silver_hist_shots VALUES (?,?,?,?)", rows)
    con.close()
    return path


def read(path):
    con = duckdb.connect(str(path), read_only=True)
    rows = con.execute("SELECT * FROM silver_hist_shots ORDER BY x_legacy, y_legacy").fetchall()
    cols = [d[0] for d in con.description]
    con.close()
    return cols, rows


def test_migration_labels_zones_and_patches_zero_distances():
    path = build([
        (223, 2, 3, 0),
        (-224, 0, 3, 0),
        (0, 5, 2, 0),
        (0, 300, 3, 30),
    ])
    report = geo.migrate_db(path)
    assert report["zero_distances_patched"] == 3
    assert report["zone_rows_labeled"] == 4
    cols, rows = read(path)
    zi, di = cols.index("shot_zone_basic"), cols.index("shot_distance")
    zones = {r[zi] for r in rows}
    assert "Left Corner 3" in zones and "Right Corner 3" in zones
    corner = [r for r in rows if "Corner" in r[zi]]
    for r in corner:
        assert r[di] >= 22


def test_migration_preserves_nonzero_distances_and_idempotent():
    path = build([(0, 300, 3, 30), (223, 2, 3, 0)])
    first = geo.migrate_db(path)
    second = geo.migrate_db(path)
    assert first["zero_distances_patched"] == 1
    assert second == {}
    cols, rows = read(path)
    di = cols.index("shot_distance")
    atb = [r for r in rows if r[cols.index("shot_zone_basic")] == "Above the Break 3"]
    assert atb[0][di] == 30


def test_migration_noop_without_table():
    path = Path(tempfile.mkdtemp()) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE t (x INT)")
    con.close()
    assert geo.migrate_db(path) == {}
