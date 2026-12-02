import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_lineups"
LEGACY_LABEL = "legacy-preprovenance"


def normalize(db_path: str, dry_run: bool = False) -> int:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return 0
        cols = {r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()}
        if "_source" not in cols:
            return 0
        n = con.execute(
            f'SELECT COUNT(*) FROM "{TABLE}" WHERE "_source" IS NULL'
        ).fetchone()[0]
        if dry_run or not n:
            return n
        con.execute(
            f'UPDATE "{TABLE}" SET "_source" = ? WHERE "_source" IS NULL',
            [LEGACY_LABEL],
        )
        return n
    finally:
        con.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    n = normalize(args.db, dry_run=args.dry_run)
    print(f"normalize_lineups_provenance: {n} rows labeled {LEGACY_LABEL}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
