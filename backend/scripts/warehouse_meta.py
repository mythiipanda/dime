import argparse
import datetime
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

META_TABLE = "warehouse_meta"


def collect_inventory(db_path: str) -> list[dict]:
    con = duckdb.connect(str(db_path), read_only=True)
    rows = []
    try:
        tables = sorted(r[0] for r in con.execute("SHOW TABLES").fetchall())
        for table in tables:
            if table == META_TABLE:
                continue
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            count = con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            season_col = "_season" if "_season" in cols else (
                "season" if "season" in cols else None)
            season_min = season_max = None
            if season_col:
                lo, hi = con.execute(
                    f'SELECT MIN("{season_col}"), MAX("{season_col}") FROM "{table}"'
                ).fetchone()
                season_min = str(lo) if lo is not None else None
                season_max = str(hi) if hi is not None else None
            max_fetched = None
            if "_fetched_at" in cols:
                (max_fetched,) = con.execute(
                    f'SELECT MAX("_fetched_at") FROM "{table}"').fetchone()
                max_fetched = str(max_fetched) if max_fetched is not None else None
            sources = ""
            if "_source" in cols:
                sources = ", ".join(sorted(
                    str(r[0]) for r in
                    con.execute(f'SELECT DISTINCT "_source" FROM "{table}"').fetchall()
                    if r[0]))
            rows.append({
                "table_name": table,
                "row_count": count,
                "season_min": season_min,
                "season_max": season_max,
                "max_fetched_at": max_fetched,
                "sources": sources,
            })
    finally:
        con.close()
    return rows


def write_meta(db_path: str) -> int:
    inventory = collect_inventory(db_path)
    stamped = datetime.datetime.now(datetime.timezone.utc).isoformat()
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        con.execute(f"""CREATE TABLE IF NOT EXISTS {META_TABLE}(
            table_name VARCHAR, row_count BIGINT, season_min VARCHAR,
            season_max VARCHAR, max_fetched_at VARCHAR, sources VARCHAR,
            meta_refreshed_at VARCHAR)""")
        con.execute(f"DELETE FROM {META_TABLE}")
        con.executemany(
            f"INSERT INTO {META_TABLE} VALUES (?,?,?,?,?,?,?)",
            [(r["table_name"], r["row_count"], r["season_min"], r["season_max"],
              r["max_fetched_at"], r["sources"], stamped) for r in inventory],
        )
    finally:
        con.close()
    return len(inventory)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    args = parser.parse_args(argv)
    n = write_meta(args.db)
    print(f"warehouse_meta: {n} tables inventoried")
    return 0


if __name__ == "__main__":
    sys.exit(main())
