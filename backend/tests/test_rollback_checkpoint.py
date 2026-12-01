import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def test_rollback_invalidates_checkpoint(tmp_path):
    warehouse = tmp_path / "warehouse.duckdb"
    backup = tmp_path / "warehouse.rollback.duckdb"
    checkpoint = tmp_path / rw.CHECKPOINT_NAME
    warehouse.write_bytes(b"seeded-state")
    backup.write_bytes(b"pre-seed-state")
    checkpoint.write_text('{"completed": ["a", "b"], "before": {"t": 1}}')
    rw.rollback_copy(warehouse, backup)
    assert warehouse.read_bytes() == b"pre-seed-state"
    assert not checkpoint.exists()


def test_rollback_without_checkpoint_is_clean(tmp_path):
    warehouse = tmp_path / "warehouse.duckdb"
    backup = tmp_path / "warehouse.rollback.duckdb"
    warehouse.write_bytes(b"seeded-state")
    backup.write_bytes(b"pre-seed-state")
    rw.rollback_copy(warehouse, backup)
    assert warehouse.read_bytes() == b"pre-seed-state"
