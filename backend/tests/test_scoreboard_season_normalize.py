import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from normalize_scoreboard_season_tags import normalize


def _make(tmp_path, rows):
    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_scoreboard (game_id VARCHAR, _season VARCHAR)")
    con.executemany("INSERT INTO silver_scoreboard VALUES (?, ?)", rows)
    con.close()
    return str(db)


def test_mismatched_rows_retagged_from_game_id(tmp_path):
    db = _make(tmp_path, [
        ("0022600087", "2025-26"),
        ("0022500005", "2026-27"),
        ("0022600001", "2026-27"),
    ])
    out = normalize(db)
    assert out["retagged"] == 2
    assert out["mismatch_remaining"] == 0
    con = duckdb.connect(db, read_only=True)
    rows = dict(con.execute("SELECT game_id, _season FROM silver_scoreboard").fetchall())
    con.close()
    assert rows["0022600087"] == "2026-27"
    assert rows["0022500005"] == "2025-26"
    assert rows["0022600001"] == "2026-27"


def test_idempotent_when_clean(tmp_path):
    db = _make(tmp_path, [("0022600001", "2026-27")])
    out = normalize(db)
    assert out["retagged"] == 0
    assert out["mismatch_remaining"] == 0


def test_noncanonical_ids_untouched(tmp_path):
    db = _make(tmp_path, [("22500005", "2026-27")])
    out = normalize(db)
    assert out["retagged"] == 0


def test_colliding_mismatch_deleted_not_retagged(tmp_path):
    db = _make(tmp_path, [
        ("0022600087", "2026-27"),
        ("0022600087", "2025-26"),
    ])
    out = normalize(db)
    assert out["duplicates_dropped"] == 1
    assert out["retagged"] == 0
    assert out["mismatch_remaining"] == 0
    con = duckdb.connect(db, read_only=True)
    rows = con.execute("SELECT game_id, _season FROM silver_scoreboard").fetchall()
    con.close()
    assert rows == [("0022600087", "2026-27")]
