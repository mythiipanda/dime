import sys

import duckdb


def check(path: str) -> bool:
    try:
        with duckdb.connect(path, read_only=True, config={"enable_external_access": False}) as con:
            # The host checks team ratings for readiness. A copied database needs
            # stored rows, and smaller warehouses can identify teams by ID or name.
            if not con.execute("""
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'main' AND table_name = 'silver_team_ratings'
                  AND table_type = 'BASE TABLE'
            """).fetchone():
                return False
            columns = {row[0].lower() for row in con.execute("DESCRIBE main.silver_team_ratings").fetchall()}
            return any(con.execute(f"""
                SELECT 1 FROM main.silver_team_ratings
                WHERE nullif(trim({team}::VARCHAR), '') IS NOT NULL
                  AND nullif(trim(_season::VARCHAR), '') IS NOT NULL
                  AND isfinite(try_cast(net_rating AS DOUBLE))
                LIMIT 1
            """).fetchone() for team in ("team_id", "team_name") if team in columns)
    except duckdb.Error:
        return False


if __name__ == "__main__":
    sys.exit(0 if check(sys.argv[1]) else 1)
