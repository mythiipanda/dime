import sys
import tempfile
from pathlib import Path

import duckdb
from hypothesis import given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "refresh_warehouse",
    Path(__file__).resolve().parent.parent / "scripts" / "refresh_warehouse.py")
rw = iu.module_from_spec(spec)
spec.loader.exec_module(rw)

EX = dict(max_examples=20, deadline=None, derandomize=True)

CANONICAL_TABLES = [
    ("silver_cap_history", "season_label", "league"),
    ("silver_games_missed", "SEASON", "1996-2025"),
    ("silver_hist_salaries", "SEASON", "1984-2021"),
]

season_label = st.from_regex(r"^(19|20)[0-9]{2}-[0-9]{2}$", fullmatch=True)


def make_db(table_rows):
    db = Path(tempfile.mkdtemp(prefix="relabel-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    for table, label_col, rows in table_rows:
        con.execute(f'CREATE TABLE "{table}" ("{label_col}" VARCHAR, _season VARCHAR, val INTEGER)')
        if rows:
            con.executemany(f'INSERT INTO "{table}" VALUES (?,?,?)', rows)
    con.close()
    return db


def read_all(db, table):
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute(f'SELECT * FROM "{table}"').fetchall()
    con.close()
    return rows


def build_rows(rng_labels, legacy, n, label_col):
    rows = []
    for i in range(n):
        native = rng_labels[i]
        season = legacy if i % 2 == 0 else native
        rows.append((native, season, i))
    return rows


@given(st.lists(season_label, min_size=1, max_size=12), st.data())
@settings(**EX)
def test_relabel_properties(labels, data):
    rowspecs = []
    for table, label_col, legacy in CANONICAL_TABLES:
        rows = build_rows(labels, legacy, len(labels), label_col)
        rowspecs.append((table, label_col, rows))
    db = make_db(rowspecs)
    before_counts = {t: len(read_all(db, t)) for t, _, _ in rowspecs}

    rw.relabel_constant_seasons(db)

    import re
    canonical = re.compile(r"^(19|20)\d{2}-\d{2}$")
    for table, label_col, legacy in CANONICAL_TABLES:
        rows = read_all(db, table)
        assert len(rows) == before_counts[table], f"{table}: row count changed"
        for native, season, val in rows:
            assert season != legacy, f"{table}: legacy constant label survived"
            assert canonical.match(season), f"{table}: non-canonical label {season!r} after relabel"
        even_rows = [r for r in rows if r[2] % 2 == 0]
        for native, season, val in even_rows:
            assert season == native, f"{table}: relabeled row does not carry its native label"

    rw.relabel_constant_seasons(db)
    after_second = {t: read_all(db, t) for t, _, _ in CANONICAL_TABLES}
    first_counts = {t: len(read_all(db, t)) for t, _, _ in CANONICAL_TABLES}
    for table, label_col, legacy in CANONICAL_TABLES:
        assert len(after_second[table]) == first_counts[table]
    con = duckdb.connect(str(db))
    try:
        for table, label_col, legacy in CANONICAL_TABLES:
            n = con.execute(f'SELECT COUNT(*) FROM "{table}" WHERE _season = ?', [legacy]).fetchone()[0]
            assert n == 0, f"{table}: second pass still finding legacy rows — not idempotent"
    finally:
        con.close()


@given(st.lists(season_label, min_size=1, max_size=10))
@settings(**EX)
def test_exempt_tables_untouched(labels):
    exempt = [("silver_combine", "league"), ("silver_draft_boards", "1996-2025"), ("silver_prospect_stats", "1984-2021"), ("silver_news", "league")]
    rowspecs = []
    for table, legacy in exempt:
        rows = [(labels[i % len(labels)], legacy, i) for i in range(len(labels))]
        rowspecs.append((table, "_lbl", rows))
    db = make_db(rowspecs)
    before = {t: read_all(db, t) for t, _, _ in rowspecs}
    rw.relabel_constant_seasons(db)
    for table, legacy in exempt:
        assert read_all(db, table) == before[table], f"{table}: relabel touched an exempt table"


def test_missing_tables_and_columns_noop():
    db = Path(tempfile.mkdtemp(prefix="relabel-empty-")) / "fix.duckdb"
    con = duckdb.connect(str(db))
    con.execute('CREATE TABLE silver_cap_history (season_label VARCHAR, val INTEGER)')
    con.execute("INSERT INTO silver_cap_history VALUES ('2024-25', 1)")
    con.close()
    out = rw.relabel_constant_seasons(db)
    assert out == {}
    assert read_all(db, "silver_cap_history") == [("2024-25", 1)]
