import duckdb
import pytest

from analyst.imports_only import ensure_empty_warehouse
from shared import store


def test_imports_only_prepares_once_and_preserves_the_manifest_identity(tmp_path, monkeypatch):
    path = tmp_path / "imports-only" / "warehouse.duckdb"
    ensure_empty_warehouse(path)
    monkeypatch.setenv("DIME_IMPORTS_ONLY", "1")
    monkeypatch.setattr(store, "DB_PATH", path)
    identity = store.warehouse_identity()
    assert identity["warehouse_id"] == "imports-only"
    ensure_empty_warehouse(path)
    store.warehouse_identity_cache_clear()
    assert store.warehouse_identity() == identity
    with pytest.raises(PermissionError):
        store.connect(read_only=False)
    with pytest.raises(PermissionError):
        store.connect_to(path, read_only=False)
    try:
        assert store.connect().execute("SHOW TABLES").fetchall() == []
    finally:
        store.warehouse_pool_clear()


def test_imports_only_refuses_to_use_a_populated_database(tmp_path):
    path = tmp_path / "imports-only" / "warehouse.duckdb"
    path.parent.mkdir()
    with duckdb.connect(str(path)) as db:
        db.execute("CREATE TABLE silver_standings AS SELECT 17 AS wins")
    original = path.read_bytes()
    with pytest.raises(ValueError, match="must be empty"):
        ensure_empty_warehouse(path)
    assert path.read_bytes() == original
