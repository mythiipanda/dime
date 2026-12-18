import argparse
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import duckdb

TABLES = ("silver_player_gamelogs", "silver_playoff_gamelogs")

EXACT_MINUTES_SQL = (
    "CAST(split_part(b.minutes, ':', 1) AS INTEGER) "
    "+ CAST(split_part(b.minutes, ':', 2) AS INTEGER) / 60.0"
)


def repair(db_path: Path, dry_run: bool = False) -> dict:
    started = time.monotonic()
    con = duckdb.connect(str(db_path))
    out = {}
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_boxscores" not in present:
            return {"skipped": "silver_boxscores not in warehouse"}
        for table in TABLES:
            if table not in present:
                out[table] = {"skipped": "not in warehouse"}
                continue
            total = con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            matchable = con.execute(
                f"""SELECT COUNT(*) FROM "{table}" g
                JOIN silver_boxscores b
                ON b.PLAYER_ID = g."Player_ID" AND b.GAME_ID = g."Game_ID"
                WHERE b.minutes IS NOT NULL AND b.minutes <> ''"""
            ).fetchone()[0]
            if dry_run:
                out[table] = {"total": total, "matchable": matchable}
                continue
            con.execute(
                f'ALTER TABLE "{table}" ALTER COLUMN "MIN" SET DATA TYPE DOUBLE'
            )
            updated = con.execute(
                f"""UPDATE "{table}" g
                SET "MIN" = sub.exact_min
                FROM (
                    SELECT g2."Player_ID" pid, g2."Game_ID" gid, g2.GAME_DATE gd,
                    {EXACT_MINUTES_SQL} AS exact_min
                    FROM "{table}" g2
                    JOIN silver_boxscores b
                    ON b.PLAYER_ID = g2."Player_ID" AND b.GAME_ID = g2."Game_ID"
                    WHERE b.minutes IS NOT NULL AND b.minutes <> ''
                ) sub
                WHERE g."Player_ID" = sub.pid AND g."Game_ID" = sub.gid
                AND g.GAME_DATE = sub.gd"""
            ).fetchone()
            fractional = con.execute(
                f'SELECT COUNT(*) FROM "{table}" WHERE "MIN" <> floor("MIN")'
            ).fetchone()[0]
            out[table] = {"total": total, "matchable": matchable,
                          "fractional_rows": fractional}
        out["elapsed_s"] = round(time.monotonic() - started, 1)
        return out
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=os.environ.get(
        "DIME_WAREHOUSE", "data/warehouse.duckdb"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    result = repair(Path(args.db), dry_run=args.dry_run)
    print(f"repair_minutes_fractional: {result}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
