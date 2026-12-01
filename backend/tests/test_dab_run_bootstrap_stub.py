import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "scripts"))

import duckdb

import dab_run


def _mkdb(path, tables):
    con = duckdb.connect(str(path))
    for t in tables:
        con.execute(f'CREATE TABLE "{t}" (x VARCHAR)')
    con.close()


def test_bootstrap_only_tables_stubbed_not_failed(tmp_path, monkeypatch):
    runtime = tmp_path / "warehouse-runtime.duckdb"
    canonical = tmp_path / "warehouse.duckdb"
    _mkdb(runtime, ["silver_existing"])
    _mkdb(canonical, ["silver_existing"])
    monkeypatch.setattr(dab_run, "WAREHOUSE", runtime)
    monkeypatch.setattr(dab_run, "CANONICAL", canonical)
    monkeypatch.setattr(dab_run, "declared_tables",
                        lambda: ["silver_existing", "silver_playtypes"])
    errors, _ = dab_run.verify_runtime_warehouse()
    assert not any("declared table" in e for e in errors)
    con = duckdb.connect(str(runtime), read_only=True)
    try:
        names = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    finally:
        con.close()
    assert "silver_playtypes" in names


def test_stale_copy_tables_still_hard_fail(tmp_path, monkeypatch):
    runtime = tmp_path / "warehouse-runtime.duckdb"
    canonical = tmp_path / "warehouse.duckdb"
    _mkdb(runtime, ["silver_existing"])
    _mkdb(canonical, ["silver_existing", "silver_real_data"])
    monkeypatch.setattr(dab_run, "WAREHOUSE", runtime)
    monkeypatch.setattr(dab_run, "CANONICAL", canonical)
    monkeypatch.setattr(dab_run, "declared_tables",
                        lambda: ["silver_existing", "silver_real_data"])
    errors, _ = dab_run.verify_runtime_warehouse()
    assert any("declared table" in e for e in errors)
    con = duckdb.connect(str(runtime), read_only=True)
    try:
        names = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    finally:
        con.close()
    assert "silver_real_data" not in names
