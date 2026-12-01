import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def _warehouse_with_possessions(path: Path, seasons):
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_hist_possessions (_season VARCHAR)")
    for s in seasons:
        con.execute("INSERT INTO silver_hist_possessions VALUES (?)", [s])
    con.close()


def test_season_plan_reads_chain_warehouse_not_canonical(tmp_path):
    wh = tmp_path / "warehouse.duckdb"
    _warehouse_with_possessions(wh, ["2024-25", "2025-26", "2026-27"])
    plan = rw._stints_season_plan(wh)
    assert plan == ["2024-25", "2025-26", "2026-27"]


def test_season_plan_empty_when_possessions_absent(tmp_path):
    wh = tmp_path / "warehouse.duckdb"
    duckdb.connect(str(wh)).close()
    assert rw._stints_season_plan(wh) == []


def test_season_plan_handles_missing_file(tmp_path):
    assert rw._stints_season_plan(tmp_path / "nope.duckdb") == []


def test_seeder_source_defaults_to_target(tmp_path):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
    import seed_stints
    import types
    wh = tmp_path / "warehouse.duckdb"
    duckdb.connect(str(wh)).close()
    captured = {}
    orig = seed_stints._load_plan
    seed_stints._load_plan = lambda args, source_db: (captured.setdefault("src", source_db), ([], {}))[1]
    try:
        rc = seed_stints.main(["--db", str(wh), "--dry-run"])
    finally:
        seed_stints._load_plan = orig
    assert rc == 0
    assert captured["src"] == str(wh)
