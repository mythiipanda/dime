import sys
import tempfile
from collections import Counter
from pathlib import Path

import duckdb
from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import repair_lineups_measure_merge as rep

SCHEMA = """
CREATE TABLE silver_lineups (
    GROUP_SET VARCHAR, GROUP_ID VARCHAR, TEAM_ID INTEGER, _season VARCHAR,
    MIN DOUBLE, PTS DOUBLE, MEASURE VARCHAR,
    OFF_RATING DOUBLE, DEF_RATING DOUBLE, NET_RATING DOUBLE, POSS DOUBLE
)
"""

COLS = ["GROUP_SET", "GROUP_ID", "TEAM_ID", "_season", "MIN", "PTS", "MEASURE",
        "OFF_RATING", "DEF_RATING", "NET_RATING", "POSS"]


@st.composite
def lineups_table(draw):
    n_pairs = draw(st.integers(min_value=1, max_value=6))
    n_orphan_base = draw(st.integers(min_value=0, max_value=3))
    n_orphan_adv = draw(st.integers(min_value=0, max_value=3))
    n_untagged = draw(st.integers(min_value=0, max_value=3))
    rows = []
    gid = 0
    for _ in range(n_pairs):
        gid += 1
        key = ("5-man", f"g{gid}", draw(st.integers(100, 199)), "2024-25")
        minutes = draw(st.floats(min_value=5.0, max_value=300.0))
        pts = draw(st.floats(min_value=10.0, max_value=400.0))
        off = draw(st.floats(min_value=90.0, max_value=130.0))
        rows.append(list(key) + [minutes, pts, "base", None, None, None, None])
        rows.append(list(key) + [minutes, None, "advanced", off, off - 5, 10.0, minutes / 5])
    for _ in range(n_orphan_base):
        gid += 1
        rows.append(["5-man", f"g{gid}", 100, "2024-25", 50.0, 100.0, "base",
                     None, None, None, None])
    for _ in range(n_orphan_adv):
        gid += 1
        rows.append(["5-man", f"g{gid}", 100, "2024-25", 50.0, None, "advanced",
                     110.0, 105.0, 5.0, 10.0])
    for _ in range(n_untagged):
        gid += 1
        rows.append(["5-man", f"g{gid}", 100, "2024-25", 50.0, 100.0, None,
                     110.0, 105.0, 5.0, 10.0])
    return rows


def build(rows):
    td = tempfile.TemporaryDirectory()
    path = Path(td.name) / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(SCHEMA)
    con.executemany(
        f"INSERT INTO silver_lineups ({', '.join(COLS)}) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        rows)
    con.close()
    return td, path


def read_all(path):
    con = duckdb.connect(str(path), read_only=True)
    rows = con.execute("SELECT * FROM silver_lineups").fetchall()
    con.close()
    return rows


@given(rows=lineups_table())
@settings(max_examples=30, deadline=None)
def test_repair_row_math_exact(rows):
    td, path = build(rows)
    con = duckdb.connect(str(path))
    result = rep.repair(con)
    con.close()
    tagged = sum(1 for r in rows if r[6] in ("base", "advanced"))
    n_pairs_identity = len({tuple(r[:4]) for r in rows if r[6] == "base"}
                           | {tuple(r[:4]) for r in rows if r[6] == "advanced"})
    assert result["after_tagged"] == 0
    assert result["after_rows"] == len(rows) - tagged + n_pairs_identity
    assert result["ok"]
    td.cleanup()


@given(rows=lineups_table())
@settings(max_examples=25, deadline=None)
def test_repair_preserves_orphans_and_untagged(rows):
    td, path = build(rows)
    con = duckdb.connect(str(path))
    rep.repair(con)
    con.close()
    final = read_all(path)
    orphan_bases = [r for r in rows if r[6] == "base" and tuple(r[:4]) not in
                    {tuple(x[:4]) for x in rows if x[6] == "advanced"}]
    orphan_advs = [r for r in rows if r[6] == "advanced" and tuple(r[:4]) not in
                   {tuple(x[:4]) for x in rows if x[6] == "base"}]
    untagged = [r for r in rows if r[6] is None]
    for orphan in orphan_bases:
        match = [f for f in final if tuple(f[:4]) == tuple(orphan[:4])]
        assert len(match) == 1
        assert match[0][5] == orphan[5]
    for orphan in orphan_advs:
        match = [f for f in final if tuple(f[:4]) == tuple(orphan[:4])]
        assert len(match) == 1
        assert match[0][7] == orphan[7]
    assert sum(1 for f in final if f[7] is not None and f[5] is not None
               and not any(tuple(f[:4]) == tuple(x[:4]) for x in rows
                           if x[6] in ("base", "advanced"))) == len(untagged)
    td.cleanup()


@given(rows=lineups_table())
@settings(max_examples=20, deadline=None)
def test_repair_minutes_not_doubled(rows):
    td, path = build(rows)
    con = duckdb.connect(str(path))
    rep.repair(con)
    con.close()
    final = read_all(path)
    for r in rows:
        if r[6] == "base":
            pair_adv = [x for x in rows if x[6] == "advanced"
                        and tuple(x[:4]) == tuple(r[:4])]
            if pair_adv:
                match = [f for f in final if tuple(f[:4]) == tuple(r[:4])]
                assert len(match) == 1
                assert abs(match[0][4] - r[4]) < 0.01
    td.cleanup()


@given(rows=lineups_table())
@settings(max_examples=20, deadline=None)
def test_repair_idempotent(rows):
    td, path = build(rows)
    con = duckdb.connect(str(path))
    rep.repair(con)
    count_after_first = con.execute(
        "SELECT COUNT(*) FROM silver_lineups").fetchone()[0]
    result2 = rep.repair(con)
    con.close()
    assert result2["after_rows"] == count_after_first
    assert result2["ok"]
    td.cleanup()


@given(rows=lineups_table(), data=st.data())
@settings(max_examples=12, deadline=None)
def test_repair_result_is_input_order_invariant(rows, data):
    reordered = [list(r) for r in data.draw(st.permutations(rows))]
    td_a, path_a = build(rows)
    td_b, path_b = build(reordered)
    con_a = duckdb.connect(str(path_a))
    con_b = duckdb.connect(str(path_b))
    result_a = rep.repair(con_a)
    result_b = rep.repair(con_b)
    con_a.close()
    con_b.close()
    final_a = Counter(read_all(path_a))
    final_b = Counter(read_all(path_b))
    assert final_a == final_b
    assert result_a == result_b
    td_a.cleanup()
    td_b.cleanup()


def test_repair_absent_lineups_table_is_noop():
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE unrelated (value INTEGER)")
    result = rep.repair(con)
    count = con.execute("SELECT COUNT(*) FROM unrelated").fetchone()[0]
    con.close()
    assert result == {"merged_rows": 0, "skipped": "silver_lineups absent"}
    assert count == 0


def test_refresh_migration_wires_measure_merge_before_retag():
    src = (Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py").read_text()
    normalize_at = src.index("normalize_lineups_src(str(warehouse))")
    repair_at = src.index("lu_mm = repair_lineups_mm(_con)")
    retag_at = src.index("retag_hist_pbp(str(warehouse))")
    assert normalize_at < repair_at < retag_at


def test_repair_empty_tagged_is_noop():
    rows = [["5-man", "g1", 100, "2024-25", 50.0, 100.0, None, 110.0, 105.0, 5.0, 10.0]]
    td, path = build(rows)
    con = duckdb.connect(str(path))
    result = rep.repair(con)
    con.close()
    assert result["after_rows"] == 1
    assert result["ok"]
    td.cleanup()
