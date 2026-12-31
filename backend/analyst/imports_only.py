import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import duckdb


def ensure_empty_warehouse(path: Path) -> None:
    if path.parent.name != "imports-only" or path.name != "warehouse.duckdb":
        raise ValueError("Expected the reserved imports-only warehouse path.")
    if path.parent.is_symlink() or path.is_symlink() or path.with_suffix(".duckdb.wal").exists():
        raise ValueError("Refusing a redirected or active imports-only warehouse.")
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        with TemporaryDirectory(dir=path.parent) as root:
            blank = Path(root) / "empty.duckdb"
            duckdb.connect(str(blank)).close()
            os.link(blank, path)
    if not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError("Expected a dedicated imports-only warehouse file.")
    with duckdb.connect(str(path), read_only=True, config={"enable_external_access": False}) as db:
        if db.execute("SELECT 1 FROM information_schema.tables LIMIT 1").fetchone():
            raise ValueError("The reserved imports-only warehouse must be empty.")


if __name__ == "__main__":
    ensure_empty_warehouse(Path(sys.argv[1]))
