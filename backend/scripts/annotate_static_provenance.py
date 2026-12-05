import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

STATIC_TABLE_SOURCES = {
    "silver_playoff_inactive": "basketball-reference",
}


def annotate(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        out = {}
        for table, source in STATIC_TABLE_SOURCES.items():
            if table not in present:
                out[table] = {"added_columns": 0, "backfilled": 0}
                continue
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            added = 0
            if not dry_run:
                for col in ("_source", "_fetched_at"):
                    if col not in cols:
                        con.execute(
                            f'ALTER TABLE "{table}" ADD COLUMN "{col}" VARCHAR')
                        added += 1
                con.execute(
                    f'UPDATE "{table}" SET _source = ? WHERE _source IS NULL',
                    [source])
                backfilled = con.execute(
                    f'SELECT COUNT(*) FROM "{table}" WHERE _source IS NOT NULL'
                ).fetchone()[0]
                con.execute(
                    f'UPDATE "{table}" SET _fetched_at = CAST(current_timestamp AS VARCHAR)'
                    " WHERE _fetched_at IS NULL")
            else:
                backfilled = con.execute(
                    f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            out[table] = {"added_columns": added, "backfilled": backfilled}
        return out
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("warehouse")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    out = annotate(args.warehouse, dry_run=args.dry_run)
    for table, res in out.items():
        print(f"{table}: +{res['added_columns']} cols, {res['backfilled']} rows annotated")
    return 0


if __name__ == "__main__":
    sys.exit(main())
