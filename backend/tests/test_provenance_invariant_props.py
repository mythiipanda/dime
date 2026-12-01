import sys
from pathlib import Path

import duckdb
import hypothesis.strategies as st
from hypothesis import given, settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

EX = dict(max_examples=25, deadline=None, derandomize=True)


def make_db(ddl_rows):
    import tempfile
    db = Path(tempfile.mkdtemp(prefix="provinv-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    for ddl, rows in ddl_rows:
        con.execute(ddl)
        if rows:
            ncols = len(rows[0])
            ph = ",".join(["?"] * ncols)
            table = ddl.split(None, 3)[2].split("(")[0].strip().strip('"')
            con.executemany(f"INSERT INTO {table} VALUES ({ph})", rows)
    con.close()
    return db


@given(nulls=st.integers(1, 5), good=st.integers(0, 5),
       col=st.sampled_from(["_season", "_source"]))
@settings(**EX)
def test_null_provenance_detected_exactly(nulls, good, col):
    rows = [("2025-26", "testsrc", 1)] * good
    bad = (None, "testsrc", 1) if col == "_season" else ("2025-26", None, 1)
    rows += [bad] * nulls
    db = make_db([(
        "CREATE TABLE silver_provtest(_season VARCHAR, _source VARCHAR, v INTEGER)",
        rows)])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    hits = [p for p in probs if "silver_provtest" in p and col in p]
    assert hits, f"NULL {col} rows must be flagged, got: {probs}"
    assert f"{nulls} rows" in hits[0], "count must be exact"


@given(good=st.integers(1, 8))
@settings(**EX)
def test_clean_provenance_no_problems(good):
    db = make_db([(
        "CREATE TABLE silver_provtest(_season VARCHAR, _source VARCHAR, v INTEGER)",
        [("2025-26", "testsrc", i) for i in range(good)])])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    assert not [p for p in probs if "silver_provtest" in p], (
        f"clean provenance must not false-positive: {probs}")


@given(nulls=st.integers(1, 4))
@settings(**EX)
def test_non_silver_tables_not_swept(nulls):
    db = make_db([(
        "CREATE TABLE scratch_provtest(_season VARCHAR, _source VARCHAR, v INTEGER)",
        [(None, None, 1)] * nulls)])
    try:
        probs = rw.check_invariants(db, declared=[])
    finally:
        db.unlink(missing_ok=True)
    assert not [p for p in probs if "scratch_provtest" in p], (
        "the provenance sweep applies to silver/gold only")
