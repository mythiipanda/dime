import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_player_gamelogs"
SOURCE_TABLE = "silver_bbref_gamelogs_2024_25"
SEASON = "2024-25"


def backfill(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present or SOURCE_TABLE not in present:
            return {"inserted": 0, "skipped": 0, "source_rows": 0}
        tcols = [r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()]
        scols = [r[0] for r in con.execute(f'DESCRIBE "{SOURCE_TABLE}"').fetchall()]
        if tcols != scols:
            return {"inserted": 0, "skipped": 0, "source_rows": 0}
        source_rows = con.execute(
            f'SELECT COUNT(*) FROM "{SOURCE_TABLE}" WHERE _season = ?',
            [SEASON]).fetchone()[0]
        missing = con.execute(
            f"""SELECT COUNT(*) FROM "{SOURCE_TABLE}" s
            WHERE s._season = ?
            AND NOT EXISTS (
                SELECT 1 FROM "{TABLE}" t
                WHERE t._season = ?
                AND t."Player_ID" = s."Player_ID"
                AND t."GAME_DATE" = s."GAME_DATE"
            )""",
            [SEASON, SEASON]).fetchone()[0]
        if dry_run:
            return {"inserted": missing, "skipped": source_rows - missing,
                    "source_rows": source_rows}
        inserted = 0
        if missing:
            collist = ", ".join(f'"{c}"' for c in tcols)
            con.execute(
                f"""INSERT INTO "{TABLE}" ({collist})
                SELECT {collist} FROM "{SOURCE_TABLE}" s
                WHERE s._season = ?
                AND NOT EXISTS (
                    SELECT 1 FROM "{TABLE}" t
                    WHERE t._season = ?
                    AND t."Player_ID" = s."Player_ID"
                    AND t."GAME_DATE" = s."GAME_DATE"
                )""",
                [SEASON, SEASON])
            inserted = int(missing)
        return {"inserted": inserted, "skipped": source_rows - missing,
                "source_rows": source_rows}
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("warehouse")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    out = backfill(args.warehouse, dry_run=args.dry_run)
    print(f"backfill_gamelogs_2024_25: {out['inserted']} inserted, "
          f"{out['skipped']} already present, {out['source_rows']} source rows")
    return 0


if __name__ == "__main__":
    sys.exit(main())
