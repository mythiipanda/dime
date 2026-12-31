import sys

import duckdb


def check(path: str) -> bool:
    with duckdb.connect(path, read_only=True, config={"enable_external_access": False}) as con:
        return bool(con.execute(
            "SELECT 1 FROM information_schema.tables "
            "WHERE table_schema = 'main' AND starts_with(table_name, 'silver_') LIMIT 1"
        ).fetchone())


if __name__ == "__main__":
    sys.exit(0 if check(sys.argv[1]) else 1)
