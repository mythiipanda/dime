import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)


def _make_scratch(path: Path, game_rows: dict) -> None:
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_stints(game_id VARCHAR, stint_number INTEGER, poss_home DOUBLE)")
    con.execute("CREATE TABLE fetch_log(dataset VARCHAR, season VARCHAR, entity VARCHAR, a VARCHAR, b VARCHAR, c VARCHAR)")
    for gid, stints in game_rows.items():
        for sn, poss in stints:
            con.execute("INSERT INTO silver_stints VALUES (?,?,?)", [gid, sn, poss])
        con.execute("INSERT INTO fetch_log VALUES ('silver_stints','2025-26',?,NULL,NULL,NULL)", [gid])
    con.close()


def test_merge_stints_scratch_is_union_of_slices(tmp_path):
    s0 = tmp_path / "s0.duckdb"
    s1 = tmp_path / "s1.duckdb"
    _make_scratch(s0, {"g1": [(1, 10.0), (2, 8.0)]})
    _make_scratch(s1, {"g2": [(1, 12.0)]})
    target = tmp_path / "target.duckdb"
    con = duckdb.connect(str(target))
    con.execute("CREATE TABLE silver_stints(game_id VARCHAR, stint_number INTEGER, poss_home DOUBLE)")
    con.execute("CREATE TABLE fetch_log(dataset VARCHAR, season VARCHAR, entity VARCHAR, a VARCHAR, b VARCHAR, c VARCHAR)")
    con.close()
    rw._merge_stints_scratch(target, [s0, s1])
    con = duckdb.connect(str(target), read_only=True)
    rows = con.execute("SELECT game_id, stint_number, poss_home FROM silver_stints ORDER BY game_id, stint_number").fetchall()
    assert rows == [("g1", 1, 10.0), ("g1", 2, 8.0), ("g2", 1, 12.0)]
    fl = con.execute("SELECT entity FROM fetch_log ORDER BY entity").fetchall()
    assert [r[0] for r in fl] == ["g1", "g2"]
    con.close()


def test_merge_stints_scratch_replaces_existing_game_units(tmp_path):
    s0 = tmp_path / "s0.duckdb"
    _make_scratch(s0, {"g1": [(1, 99.0)]})
    target = tmp_path / "target.duckdb"
    con = duckdb.connect(str(target))
    con.execute("CREATE TABLE silver_stints(game_id VARCHAR, stint_number INTEGER, poss_home DOUBLE)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', 1, 10.0), ('g1', 2, 8.0), ('g3', 1, 5.0)")
    con.execute("CREATE TABLE fetch_log(dataset VARCHAR, season VARCHAR, entity VARCHAR, a VARCHAR, b VARCHAR, c VARCHAR)")
    con.close()
    rw._merge_stints_scratch(target, [s0])
    con = duckdb.connect(str(target), read_only=True)
    rows = con.execute("SELECT game_id, stint_number, poss_home FROM silver_stints ORDER BY game_id, stint_number").fetchall()
    assert rows == [("g1", 1, 99.0), ("g3", 1, 5.0)]
    con.close()


def test_slice_parallel_seeders_covers_stints():
    assert "stints" in rw.SLICE_PARALLEL_SEEDERS
    assert rw.SLICE_PARALLEL_SEEDERS["stints"] >= 2


def test_merge_stints_scratch_tolerates_empty_slice(tmp_path):
    s0 = tmp_path / "s0.duckdb"
    con = duckdb.connect(str(s0))
    con.execute("CREATE TABLE fetch_log(dataset VARCHAR, season VARCHAR, entity VARCHAR, a VARCHAR, b VARCHAR, c VARCHAR)")
    con.close()
    s1 = tmp_path / "s1.duckdb"
    _make_scratch(s1, {"g2": [(1, 12.0)]})
    target = tmp_path / "target.duckdb"
    con = duckdb.connect(str(target))
    con.execute("CREATE TABLE silver_stints(game_id VARCHAR, stint_number INTEGER, poss_home DOUBLE)")
    con.execute("CREATE TABLE fetch_log(dataset VARCHAR, season VARCHAR, entity VARCHAR, a VARCHAR, b VARCHAR, c VARCHAR)")
    con.close()
    rw._merge_stints_scratch(target, [s0, s1])
    con = duckdb.connect(str(target), read_only=True)
    rows = con.execute("SELECT game_id FROM silver_stints").fetchall()
    assert rows == [("g2",)]
    con.close()


def test_merge_stints_scratch_adds_missing_columns(tmp_path):
    s0 = tmp_path / "s0.duckdb"
    _make_scratch(s0, {"g1": [(1, 10.0)]})
    target = tmp_path / "target.duckdb"
    con = duckdb.connect(str(target))
    con.execute("CREATE TABLE silver_stints(game_id VARCHAR, stint_number INTEGER)")
    con.execute("CREATE TABLE fetch_log(dataset VARCHAR, season VARCHAR, entity VARCHAR, a VARCHAR, b VARCHAR, c VARCHAR)")
    con.close()
    rw._merge_stints_scratch(target, [s0])
    con = duckdb.connect(str(target), read_only=True)
    cols = [d[0] for d in con.execute("SELECT * FROM silver_stints LIMIT 0").description]
    assert "poss_home" in cols
    rows = con.execute("SELECT game_id, stint_number, poss_home FROM silver_stints").fetchall()
    assert rows == [("g1", 1, 10.0)]
    con.close()
