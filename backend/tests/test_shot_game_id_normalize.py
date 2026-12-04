import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from normalize_shot_game_ids import normalize


def _make(tmp_path, rows):
    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_hist_shots (game_id VARCHAR, period INTEGER)")
    con.executemany("INSERT INTO silver_hist_shots VALUES (?, 1)", [(r,) for r in rows])
    con.close()
    return str(db)


def test_unpadded_rows_zero_pad_to_canonical(tmp_path):
    db = _make(tmp_path, ["22500001", "22500002", "0022100001"])
    out = normalize(db)
    assert out["padded"] == 2
    assert out["unpadded_remaining"] == 0
    con = duckdb.connect(db, read_only=True)
    ids = sorted(r[0] for r in con.execute("SELECT DISTINCT game_id FROM silver_hist_shots").fetchall())
    con.close()
    assert ids == ["0022100001", "0022500001", "0022500002"]


def test_idempotent_when_clean(tmp_path):
    db = _make(tmp_path, ["0022100001"])
    out = normalize(db)
    assert out["padded"] == 0
    assert out["unpadded_remaining"] == 0


def test_collision_blocks_with_report(tmp_path):
    db = _make(tmp_path, ["22500001", "0022500001"])
    out = normalize(db)
    assert out["padded"] == 0
    assert out.get("collision_blocked") == 1
    con = duckdb.connect(db, read_only=True)
    n8 = con.execute("SELECT COUNT(*) FROM silver_hist_shots WHERE length(game_id)=8").fetchone()[0]
    con.close()
    assert n8 == 1
