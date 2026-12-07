import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_hist_shots"


def normalize(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return {"remapped": 0, "collisions_dropped": 0, "noncanonical_remaining": 0}
        cols = {r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()}
        if "game_id" not in cols:
            return {"remapped": 0, "collisions_dropped": 0, "noncanonical_remaining": 0}
        noncanon = ("NOT (game_id GLOB '00*' AND LENGTH(game_id) = 10)")
        eight_digit = f"{noncanon} AND LENGTH(game_id) = 8"
        collisions = con.execute(
            f"""
            SELECT COUNT(*) FROM "{TABLE}" a
            JOIN "{TABLE}" b
              ON b.game_id = '00' || a.game_id
             AND b.game_id GLOB '00*' AND LENGTH(b.game_id) = 10
            WHERE {eight_digit.replace('game_id', 'a.game_id')}
            """).fetchone()[0]
        candidates = con.execute(
            f'SELECT COUNT(*) FROM "{TABLE}" WHERE {eight_digit}').fetchone()[0]
        if not dry_run:
            if collisions:
                con.execute(
                    f"""
                    DELETE FROM "{TABLE}"
                    WHERE rowid IN (
                        SELECT a.rowid FROM "{TABLE}" a
                        JOIN "{TABLE}" b
                          ON b.game_id = '00' || a.game_id
                         AND b.game_id GLOB '00*' AND LENGTH(b.game_id) = 10
                        WHERE {eight_digit.replace('game_id', 'a.game_id')}
                    )
                    """)
            con.execute(
                f"""UPDATE "{TABLE}" SET game_id = '00' || game_id
                    WHERE {eight_digit}""")
        remaining = con.execute(
            f'SELECT COUNT(*) FROM "{TABLE}" WHERE {noncanon}').fetchone()[0]
        return {
            "remapped": candidates - collisions if not dry_run else 0,
            "collisions_dropped": collisions if not dry_run else 0,
            "noncanonical_remaining": remaining,
        }
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=str(
        Path(__file__).resolve().parent.parent / "data" / "warehouse.duckdb"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    out = normalize(args.db, dry_run=args.dry_run)
    print(f"hist-shots game-id normalization: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
