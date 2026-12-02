import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_player_gamelogs"
MAP_SOURCE = "silver_shots"
BBREF_VOCAB = {"BRK": "BKN", "CHO": "CHA", "PHO": "PHX"}


def _build_lookup(con) -> dict:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if MAP_SOURCE not in tables:
        return {}
    cols = {r[0] for r in con.execute(f'DESCRIBE "{MAP_SOURCE}"').fetchall()}
    if not {"GAME_ID", "GAME_DATE", "HTM", "VTM"} <= cols:
        return {}
    rows = con.execute(
        f'SELECT DISTINCT "GAME_ID", "GAME_DATE", "HTM", "VTM" FROM "{MAP_SOURCE}"'
    ).fetchall()
    lookup = {}
    for game_id, date, htm, vtm in rows:
        if not game_id or not date:
            continue
        key_date = str(date).strip()
        for abbr in (htm, vtm):
            if abbr:
                lookup[(key_date, str(abbr))] = str(game_id)
    return lookup


def normalize(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return {"matched": 0, "unmatched": 0, "remnant_removed": 0}
        cols = {r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()}
        if not {"Game_ID", "_season"} <= cols:
            return {"matched": 0, "unmatched": 0, "remnant_removed": 0}
        lookup = _build_lookup(con)
        rows = con.execute(
            f'SELECT rowid, "Game_ID" FROM "{TABLE}" '
            "WHERE \"Game_ID\" NOT LIKE '00%'").fetchall()
        updates = []
        unmatched = 0
        for rowid, gid in rows:
            gid = str(gid or "")
            if len(gid) != 12 or not gid[:8].isdigit():
                unmatched += 1
                continue
            date_key, suffix = gid[:8], gid[-3:]
            abbr = BBREF_VOCAB.get(suffix, suffix)
            canonical = lookup.get((date_key, abbr))
            if canonical:
                updates.append((canonical, rowid))
            else:
                unmatched += 1
        if updates and not dry_run:
            con.executemany(
                f'UPDATE "{TABLE}" SET "Game_ID" = ? WHERE rowid = ?', updates)
        remnant_rows = con.execute(
            f'SELECT COUNT(*), COUNT(DISTINCT "Player_ID") FROM "{TABLE}" '
            "WHERE _season = '2024-25'").fetchone()
        remnant = remnant_rows[0] if remnant_rows[0] <= 100 and remnant_rows[1] <= 1 else 0
        if remnant and not dry_run:
            con.execute(f'DELETE FROM "{TABLE}" WHERE _season = \'2024-25\'')
            wh = Path(str(db_path))
            ledger = wh.parent / (wh.name + ".repairs.json")
            try:
                existing = json.loads(ledger.read_text()) if ledger.is_file() else {}
            except (ValueError, TypeError):
                existing = {}
            existing[TABLE] = int(existing.get(TABLE) or 0) + remnant
            ledger.write_text(json.dumps(existing))
            print(f"gamelog-id normalize ledger: {remnant} 2024-25 remnant rows "
                  f"recorded as intentional removal at {ledger.name}")
        return {"matched": len(updates), "unmatched": unmatched,
                "remnant_removed": remnant if not dry_run else 0}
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
