import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backfill_player_keys import backfill
from shared.contracts import normalize_name

name_text = st.text(alphabet="abcdefgxyzABCXYZ '", min_size=1, max_size=30)
key_text = st.text(alphabet="key0123456789XYZ", min_size=1, max_size=18)
row_strategy = st.tuples(name_text, st.one_of(st.none(), key_text))


def make_db(path, rows, prekeyed):
    con = duckdb.connect(str(path))
    if prekeyed:
        con.execute("CREATE TABLE silver_prop_backfill(rid INTEGER, PLAYER_NAME VARCHAR, PLAYER_KEY VARCHAR)")
        con.executemany(
            "INSERT INTO silver_prop_backfill(rid, PLAYER_NAME, PLAYER_KEY) VALUES (?,?,?)",
            [(idx, name, key) for idx, (name, key) in enumerate(rows)])
    else:
        con.execute("CREATE TABLE silver_prop_backfill(rid INTEGER, PLAYER_NAME VARCHAR)")
        con.executemany(
            "INSERT INTO silver_prop_backfill(rid, PLAYER_NAME) VALUES (?,?)",
            [(idx, name) for idx, (name, _key) in enumerate(rows)])
    con.close()


def read_rows(path):
    con = duckdb.connect(str(path), read_only=True)
    rows = con.execute(
        "SELECT rid, PLAYER_NAME, PLAYER_KEY FROM silver_prop_backfill ORDER BY rid").fetchall()
    con.close()
    return rows


@given(rows=st.lists(row_strategy, min_size=1, max_size=12),
       prekeyed=st.booleans())
@settings(max_examples=20, deadline=None, derandomize=True)
def test_backfill_preserves_existing_keys_and_exactly_completes_nulls(rows, prekeyed):
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "w.duckdb"
        make_db(db, rows, prekeyed)
        report = backfill(str(db))
        after = read_rows(db)
        second = backfill(str(db))
        after_second = read_rows(db)
    expected_count = sum(1 for _name, key in rows if key is None) if prekeyed else len(rows)
    if expected_count:
        assert report.get("silver_prop_backfill") == expected_count
    else:
        assert "silver_prop_backfill" not in report
    assert len(after) == len(rows)
    for idx, (name, key) in enumerate(rows):
        assert after[idx][0] == idx
        if prekeyed and key is not None:
            assert after[idx][2] == key
        else:
            assert after[idx][2] == normalize_name(name)
    assert second == {}
    assert after_second == after


@given(rows=st.lists(row_strategy, min_size=1, max_size=10),
       prekeyed=st.booleans())
@settings(max_examples=12, deadline=None, derandomize=True)
def test_backfill_dry_run_reports_scope_without_mutating(rows, prekeyed):
    with tempfile.TemporaryDirectory() as td:
        db = Path(td) / "w.duckdb"
        make_db(db, rows, prekeyed)
        report = backfill(str(db), dry_run=True)
        if prekeyed:
            con = duckdb.connect(str(db), read_only=True)
            actual = con.execute(
                "SELECT PLAYER_KEY FROM silver_prop_backfill ORDER BY rid").fetchall()
            con.close()
            assert [r[0] for r in actual] == [key for _name, key in rows]
            expected = sum(1 for _name, key in rows if key is None)
        else:
            con = duckdb.connect(str(db), read_only=True)
            cols = [r[1] for r in con.execute(
                "PRAGMA table_info(silver_prop_backfill)").fetchall()]
            con.close()
            assert "PLAYER_KEY" not in cols
            expected = len(rows)
    if expected:
        assert report.get("silver_prop_backfill") == expected
    else:
        assert "silver_prop_backfill" not in report
