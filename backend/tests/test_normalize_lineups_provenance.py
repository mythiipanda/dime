import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from normalize_lineups_provenance import normalize, LEGACY_LABEL


@pytest.fixture()
def db(tmp_path):
    path = tmp_path / "w.duckdb"
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_lineups AS SELECT * FROM (VALUES (1, 'nba'), (2, NULL), (3, NULL)) AS t(GP, \"_source\")"
    )
    con.close()
    return path


def test_null_source_rows_labeled(db):
    assert normalize(str(db)) == 2
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute('SELECT GP, "_source" FROM silver_lineups ORDER BY GP').fetchall()
    con.close()
    assert rows == [(1, "nba"), (2, LEGACY_LABEL), (3, LEGACY_LABEL)]


def test_existing_sources_untouched(db):
    normalize(str(db))
    con = duckdb.connect(str(db), read_only=True)
    n = con.execute("SELECT COUNT(*) FROM silver_lineups WHERE \"_source\" = 'nba'").fetchone()[0]
    con.close()
    assert n == 1


def test_idempotent(db):
    normalize(str(db))
    assert normalize(str(db)) == 0


def test_missing_table_noop(tmp_path):
    path = tmp_path / "empty.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE x AS SELECT 1 a")
    con.close()
    assert normalize(str(path)) == 0
