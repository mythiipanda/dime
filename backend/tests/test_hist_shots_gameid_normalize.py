import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb
from normalize_hist_shots_game_ids import normalize


def _scratch(db, rows):
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_hist_shots (game_id VARCHAR, season INTEGER, player_name VARCHAR)")
    for row in rows:
        con.execute("INSERT INTO silver_hist_shots VALUES (?, ?, ?)", list(row))
    con.close()


def test_eight_digit_ids_gain_canonical_prefix(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [
        ("22600025", 2026, "a"),
        ("0022100001", 2021, "b"),
    ])
    out = normalize(str(db))
    assert out["remapped"] == 1
    assert out["noncanonical_remaining"] == 0
    con = duckdb.connect(str(db), read_only=True)
    ids = sorted(r[0] for r in con.execute("SELECT game_id FROM silver_hist_shots").fetchall())
    con.close()
    assert ids == ["0022100001", "0022600025"]


def test_canonical_twin_dropped_not_duplicated(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [
        ("22600025", 2026, "stale-row"),
        ("0022600025", 2026, "canon-row"),
    ])
    out = normalize(str(db))
    assert out["collisions_dropped"] == 1
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT game_id, player_name FROM silver_hist_shots").fetchall()
    con.close()
    assert rows == [("0022600025", "canon-row")]


def test_nonstandard_lengths_left_untouched(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [("abc", 2026, "x")])
    out = normalize(str(db))
    assert out["remapped"] == 0
    assert out["noncanonical_remaining"] == 1
    con = duckdb.connect(str(db), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_hist_shots").fetchone()[0] == 1
    con.close()


def test_canonical_only_untouched(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [("0022100001", 2021, "x")])
    out = normalize(str(db))
    assert out == {"remapped": 0, "collisions_dropped": 0, "noncanonical_remaining": 0}
