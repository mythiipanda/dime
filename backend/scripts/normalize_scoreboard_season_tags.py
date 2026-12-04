import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_scoreboard"

MISMATCH_SQL = (
    "substring(game_id, 4, 2) != lpad(CAST((TRY_CAST(substring"
    "(CAST(_season AS VARCHAR), 1, 4) AS INTEGER) % 100) AS VARCHAR), 2, '0')"
    " AND game_id ~ '^[0-9]+$' AND length(game_id) = 10"
)


def normalize(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return {"retagged": 0, "mismatch_remaining": 0}
        bad = con.execute(
            f'SELECT COUNT(*) FROM "{TABLE}" WHERE {MISMATCH_SQL}').fetchone()[0]
        if bad == 0:
            return {"retagged": 0, "mismatch_remaining": 0}
        correct_tag = (
            "CAST(2000 + CAST(substring(game_id, 4, 2) AS INTEGER) AS VARCHAR)"
            " || '-' || lpad(CAST((CAST(substring(game_id, 4, 2) AS INTEGER) + 1) % 100 AS VARCHAR), 2, '0')")
        colliding = con.execute(
            f'SELECT COUNT(*) FROM "{TABLE}" a'
            f' JOIN "{TABLE}" b ON b.game_id = a.game_id'
            f' AND b._season = {correct_tag.replace("game_id", "a.game_id")}'
            f" WHERE {MISMATCH_SQL.replace('game_id', 'a.game_id').replace('_season', 'a._season')}").fetchone()[0]
        if not dry_run:
            if colliding:
                con.execute(
                    f'DELETE FROM "{TABLE}" WHERE rowid IN ('
                    f'SELECT a.rowid FROM "{TABLE}" a'
                    f' JOIN "{TABLE}" b ON b.game_id = a.game_id'
                    f' AND b._season = {correct_tag.replace("game_id", "a.game_id")}'
                    f" WHERE {MISMATCH_SQL.replace('game_id', 'a.game_id').replace('_season', 'a._season')})")
            con.execute(
                f'UPDATE "{TABLE}" SET _season = '
                + correct_tag +
                f" WHERE {MISMATCH_SQL}")
        remaining = con.execute(
            f'SELECT COUNT(*) FROM "{TABLE}" WHERE {MISMATCH_SQL}').fetchone()[0] if not dry_run else bad
        return {"retagged": int(bad - colliding) if not dry_run else 0,
                "duplicates_dropped": int(colliding) if not dry_run else 0,
                "mismatch_remaining": int(remaining)}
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
