import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

from shared.contracts import normalize_name
from shared.store.queries import PLAYER_NAME_COLUMNS


def candidate_tables(con) -> list[tuple[str, str]]:
    out = []
    for (table,) in con.execute("SHOW TABLES").fetchall():
        if table == "fetch_log":
            continue
        cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
        for name_col in PLAYER_NAME_COLUMNS:
            if name_col in cols:
                out.append((table, name_col))
                break
    return out


def backfill(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    report = {}
    try:
        con.create_function("pkey", normalize_name)
        for table, name_col in candidate_tables(con):
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            has_key = "PLAYER_KEY" in cols
            if has_key:
                rows = con.execute(
                    f'SELECT COUNT(*) FROM "{table}" WHERE PLAYER_KEY IS NULL').fetchone()[0]
                if not rows:
                    continue
            else:
                rows = con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            if dry_run:
                report[table] = rows
                continue
            if not has_key:
                con.execute(f'ALTER TABLE "{table}" ADD COLUMN PLAYER_KEY VARCHAR')
                con.execute(
                    f'UPDATE "{table}" SET PLAYER_KEY = pkey("{name_col}")')
            else:
                con.execute(
                    f'UPDATE "{table}" SET PLAYER_KEY = pkey("{name_col}") '
                    'WHERE PLAYER_KEY IS NULL')
            report[table] = rows
            print(f"{table}: {rows} rows keyed via {name_col}", flush=True)
    finally:
        con.close()
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    report = backfill(args.db, args.dry_run)
    print(f"tables keyed: {len(report)}, rows: {sum(report.values())}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
