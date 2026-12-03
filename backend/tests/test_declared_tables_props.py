import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def _build(path: Path, present_nonempty: set[str], present_empty: set[str],
           extra: set[str]) -> Path:
    con = duckdb.connect(str(path))
    for t in sorted(present_nonempty | present_empty | extra):
        con.execute(f'CREATE TABLE "{t}" (probe VARCHAR)')
    for t in sorted(present_nonempty | extra):
        con.execute(f'INSERT INTO "{t}" VALUES (\'x\')')
    con.close()
    return path


def _names() -> list[str]:
    return ["silver_alpha", "silver_beta", "silver_gamma", "silver_delta",
            "silver_epsilon"]


@st.composite
def declared_scenario(draw):
    names = _names()
    declared = draw(st.lists(st.sampled_from(names), min_size=1, max_size=5,
                             unique=True))
    missing = draw(st.sets(st.sampled_from(declared), max_size=len(declared)))
    rest = [t for t in declared if t not in missing]
    empty = draw(st.sets(st.sampled_from(rest) if rest else st.just("silver_alpha"),
                         max_size=len(rest))) if rest else set()
    empty = {t for t in empty if t in rest}
    extra = draw(st.sets(st.sampled_from(names), max_size=2)) - set(declared)
    return declared, missing, empty, extra


@given(scenario=declared_scenario())
@settings(max_examples=40, deadline=None)
def test_declared_problems_match_membership_exactly(scenario):
    declared, missing, empty, extra = scenario
    nonempty = (set(declared) - missing) - empty
    with tempfile.TemporaryDirectory() as td:
        db = _build(Path(td) / "w.duckdb", nonempty, empty, extra)
        problems = rw.check_declared_tables(db, declared)
    expected_missing = {t for t in missing}
    expected_empty = {t for t in empty}
    got_missing = {p.split(":")[0] for p in problems if "missing" in p}
    got_empty = {p.split(":")[0] for p in problems if "empty" in p}
    assert got_missing == expected_missing
    assert got_empty == expected_empty
    assert len(problems) == len(expected_missing) + len(expected_empty)


@given(scenario=declared_scenario())
@settings(max_examples=30, deadline=None)
def test_invariants_carry_declared_problems(scenario):
    declared, missing, empty, extra = scenario
    nonempty = (set(declared) - missing) - empty
    with tempfile.TemporaryDirectory() as td:
        db = _build(Path(td) / "w.duckdb", nonempty, empty, extra)
        problems = rw.check_invariants(db, declared=declared)
    declared_problems = [p for p in problems
                         if "declared table missing" in p
                         or "declared table present but empty" in p]
    assert len(declared_problems) == len(missing) + len(empty)


@given(scenario=declared_scenario())
@settings(max_examples=20, deadline=None)
def test_undeclared_extra_tables_never_flagged(scenario):
    declared, missing, empty, extra = scenario
    if missing or empty:
        return
    nonempty = set(declared)
    with tempfile.TemporaryDirectory() as td:
        db = _build(Path(td) / "w.duckdb", nonempty, set(), extra)
        problems = rw.check_declared_tables(db, declared)
    assert problems == []


def test_declared_tables_parse_is_subset_of_sql_tables():
    declared = rw.declared_tables()
    assert len(declared) >= 60
    assert all(t.startswith("silver_") for t in declared)
    assert "silver_stints" in declared
    assert "silver_boxscores" in declared
    assert "silver_bbref_gamelogs" not in declared
    assert "silver_bbref_gamelogs_2024_25" in declared


def test_sync_runtime_warehouse_byte_copies(tmp_path):
    src = _build(tmp_path / "warehouse.duckdb", {"silver_alpha"}, set(), set())
    runtime = rw.sync_runtime_warehouse(src)
    assert runtime.name == "warehouse-runtime.duckdb"
    assert runtime.read_bytes() == src.read_bytes()
    con = duckdb.connect(str(runtime), read_only=True)
    n = con.execute("SELECT COUNT(*) FROM silver_alpha").fetchone()[0]
    con.close()
    assert n == 1


def test_sync_runtime_replaces_stale(tmp_path):
    src = _build(tmp_path / "warehouse.duckdb", {"silver_alpha"}, set(), set())
    stale = tmp_path / "warehouse-runtime.duckdb"
    stale.write_bytes(b"ancient-snapshot")
    runtime = rw.sync_runtime_warehouse(src)
    assert runtime.read_bytes() == src.read_bytes()
    assert runtime.read_bytes() != b"ancient-snapshot"
