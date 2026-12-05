import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import duckdb
from normalize_schedule_team_vocab import normalize


def _scratch(db, rows):
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_schedule (id VARCHAR, team_abbreviation VARCHAR, _season VARCHAR, _entity VARCHAR)")
    for row in rows:
        con.execute("INSERT INTO silver_schedule VALUES (?, ?, ?, ?)", list(row))
    con.close()


def test_stale_vocab_remapped_to_canonical(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [
        ("evt1", "GS", "2025-26", "team:GS"),
        ("evt2", "UTAH", "2025-26", "team:UTAH"),
        ("evt3", "WSH", "2025-26", "team:WSH"),
    ])
    out = normalize(str(db))
    assert out["remapped"] == 3
    assert out["stale_remaining"] == 0
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT team_abbreviation, _entity FROM silver_schedule ORDER BY id").fetchall()
    con.close()
    assert rows == [("GSW", "team:GSW"), ("UTA", "team:UTA"), ("WAS", "team:WAS")]


def test_canonical_twin_dropped_not_duplicated(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [
        ("evt1", "GS", "2025-26", "team:GS"),
        ("evt1", "GSW", "2025-26", "team:GSW"),
        ("evt2", "GS", "2025-26", "team:GS"),
    ])
    out = normalize(str(db))
    assert out["twins_dropped"] == 1
    assert out["stale_remaining"] == 0
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT id, team_abbreviation FROM silver_schedule ORDER BY id").fetchall()
    con.close()
    assert rows == [("evt1", "GSW"), ("evt2", "GSW")]


def test_different_season_not_a_twin(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [
        ("evt1", "GS", "2025-26", "team:GS"),
        ("evt1", "GSW", "2024-25", "team:GSW"),
    ])
    out = normalize(str(db))
    assert out["twins_dropped"] == 0
    assert out["remapped"] == 1
    con = duckdb.connect(str(db), read_only=True)
    n = con.execute("SELECT COUNT(*) FROM silver_schedule").fetchone()[0]
    con.close()
    assert n == 2


def test_canonical_only_untouched(tmp_path):
    db = tmp_path / "warehouse.duckdb"
    _scratch(db, [("evt1", "GSW", "2026-27", "team:GSW")])
    out = normalize(str(db))
    assert out == {"remapped": 0, "twins_dropped": 0, "stale_remaining": 0}
