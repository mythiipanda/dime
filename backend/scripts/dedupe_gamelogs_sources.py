import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_player_gamelogs"
KEEP = "basketball-reference"
DROP_PREFIX = "sportsdataverse%"


def dedupe(db_path: str, dry_run: bool = False) -> int:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return 0
        cols = {r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()}
        if not {"Player_ID", "GAME_DATE", "_source", "_season"} <= cols:
            return 0
        twins = con.execute(
            f"""SELECT COUNT(*) FROM "{TABLE}" sd
            WHERE sd._source LIKE ?
            AND EXISTS (
                SELECT 1 FROM "{TABLE}" bb
                WHERE bb._source = ?
                AND bb._season = sd._season
                AND bb."Player_ID" = sd."Player_ID"
                AND bb."GAME_DATE" = sd."GAME_DATE")""",
            [DROP_PREFIX, KEEP],
        ).fetchone()[0]
        if dry_run or not twins:
            return twins
        con.execute(
            f"""DELETE FROM "{TABLE}" WHERE rowid IN (
                SELECT sd.rowid FROM "{TABLE}" sd
                WHERE sd._source LIKE ?
                AND EXISTS (
                    SELECT 1 FROM "{TABLE}" bb
                    WHERE bb._source = ?
                    AND bb._season = sd._season
                    AND bb."Player_ID" = sd."Player_ID"
                    AND bb."GAME_DATE" = sd."GAME_DATE"))""",
            [DROP_PREFIX, KEEP],
        )
        import json
        from pathlib import Path
        wh = Path(str(db_path))
        ledger = wh.parent / (wh.name + ".repairs.json")
        try:
            existing = json.loads(ledger.read_text()) if ledger.is_file() else {}
        except (ValueError, TypeError):
            existing = {}
        existing[TABLE] = int(existing.get(TABLE) or 0) + twins
        ledger.write_text(json.dumps(existing))
        print(f"dedupe ledger: {twins} intentional removals recorded "
              f"at {ledger.name} — shrink gate exempts this count")
        return twins
    finally:
        con.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    n = dedupe(args.db, dry_run=args.dry_run)
    print(f"dedupe_gamelogs_sources: {n} twin rows {'would be ' if args.dry_run else ''}removed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
