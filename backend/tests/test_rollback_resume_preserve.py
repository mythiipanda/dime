import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def _write(path, marker):
    path.write_text(marker)


def test_resume_backup_resnapshot_semantics(tmp_path):
    warehouse = tmp_path / "warehouse.duckdb"
    backup = tmp_path / "warehouse.rollback.duckdb"
    _write(warehouse, "post-run1-state")
    _write(backup, "pristine-baseline")
    cp = {"fingerprint": "x", "completed": ["a", "b", "c"], "before": {"t": 1}}
    (tmp_path / rw.CHECKPOINT_NAME).write_text(json.dumps(cp))
    rw.rollback_copy(warehouse, backup, preserve_completed={"a", "b"})
    assert warehouse.read_text() == "pristine-baseline"
    trimmed = json.loads((tmp_path / rw.CHECKPOINT_NAME).read_text())
    assert trimmed["completed"] == ["a", "b"]


def test_rollback_without_preserve_drops_checkpoint(tmp_path):
    warehouse = tmp_path / "warehouse.duckdb"
    backup = tmp_path / "warehouse.rollback.duckdb"
    _write(warehouse, "seeded")
    _write(backup, "baseline")
    (tmp_path / rw.CHECKPOINT_NAME).write_text(json.dumps({"completed": ["a"]}))
    rw.rollback_copy(warehouse, backup)
    assert not (tmp_path / rw.CHECKPOINT_NAME).exists()
