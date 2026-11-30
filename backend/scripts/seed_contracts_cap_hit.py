import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store

TABLE = "silver_contracts"


def main() -> None:
    con = store.connect(read_only=False)
    try:
        con.execute(f"ALTER TABLE {TABLE} ADD COLUMN IF NOT EXISTS CAP_HIT DOUBLE")
        con.execute(f"UPDATE {TABLE} SET CAP_HIT = SALARY")
        con.execute(
            f"""
            UPDATE {TABLE} SET CAP_HIT = 0
            WHERE rowid IN (
                SELECT rowid FROM (
                    SELECT rowid,
                           ROW_NUMBER() OVER (
                               PARTITION BY PLAYER_ID, TEAM, SEASON_YEAR
                               ORDER BY SALARY DESC
                           ) AS rn
                    FROM {TABLE}
                ) ranked
                WHERE rn > 1
            )
            """
        )
        rows = con.execute(f"SELECT COUNT(*) FROM {TABLE}").fetchone()[0]
        zeroed = con.execute(
            f"SELECT COUNT(*) FROM {TABLE} WHERE CAP_HIT = 0 AND SALARY > 0"
        ).fetchone()[0]
        dup_groups = con.execute(
            f"""
            SELECT COUNT(*) FROM (
                SELECT PLAYER_ID, TEAM, SEASON_YEAR
                FROM {TABLE}
                GROUP BY 1, 2, 3
                HAVING COUNT(*) > 1
            )
            """
        ).fetchone()[0]
    finally:
        con.close()
    print(f"{TABLE}.CAP_HIT: {rows} rows, {zeroed} secondary components zeroed "
          f"across {dup_groups} multi-row player/team/season groups")


if __name__ == "__main__":
    main()
