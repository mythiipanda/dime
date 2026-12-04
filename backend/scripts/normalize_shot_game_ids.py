import argparse
import json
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
            return {"padded": 0, "unpadded_remaining": 0}
        rows = con.execute(
            f"SELECT COUNT(*) FROM \"{TABLE}\" WHERE length(game_id) = 8"
        ).fetchone()[0]
        if rows == 0:
            return {"padded": 0, "unpadded_remaining": 0}
        collisions = con.execute(
            f"SELECT COUNT(*) FROM \"{TABLE}\" a WHERE length(a.game_id) = 8 AND EXISTS ("
            f"SELECT 1 FROM \"{TABLE}\" b WHERE b.game_id = '00' || a.game_id)"
        ).fetchone()[0]
        if collisions:
            return {"padded": 0, "unpadded_remaining": rows,
                    "collision_blocked": int(collisions)}
        if not dry_run:
            con.execute(
                f"UPDATE \"{TABLE}\" SET game_id = '00' || game_id WHERE length(game_id) = 8")
        remaining = con.execute(
            f"SELECT COUNT(*) FROM \"{TABLE}\" WHERE length(game_id) = 8"
        ).fetchone()[0] if not dry_run else rows
        return {"padded": int(rows) if not dry_run else 0,
                "unpadded_remaining": int(remaining)}
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("warehouse")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    out = normalize(args.warehouse, dry_run=args.dry_run)
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
