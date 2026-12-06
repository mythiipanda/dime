import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_hist_pbp"

IMPLIED_SEASON_SQL = (
    "('20' || SUBSTRING(game_id, 4, 2) || '-' || "
    "LPAD(CAST((CAST(SUBSTRING(game_id, 4, 2) AS INTEGER) + 1) % 100 AS VARCHAR), 2, '0'))"
)


def retag(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return {"retagged": 0, "deduped": 0}
        cols = {r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()}
        if not {"game_id", "_season"} <= cols:
            return {"retagged": 0, "deduped": 0}
        mismatched = con.execute(
            f"""SELECT COUNT(*) FROM "{TABLE}"
            WHERE game_id IS NOT NULL
            AND LENGTH(CAST(game_id AS VARCHAR)) >= 5
            AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006')
            AND _season != {IMPLIED_SEASON_SQL}"""
        ).fetchone()[0]
        if dry_run:
            return {"retagged": mismatched, "deduped": 0}
        if mismatched:
            con.execute(
                f"""UPDATE "{TABLE}" SET _season = {IMPLIED_SEASON_SQL}
                WHERE game_id IS NOT NULL
                AND LENGTH(CAST(game_id AS VARCHAR)) >= 5
                AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006')
                AND _season != {IMPLIED_SEASON_SQL}"""
            )
        season_fixed = 0
        if "season" in cols:
            IMPLIED_END_YEAR_SQL = (
                "(2001 + CAST(SUBSTRING(game_id, 4, 2) AS INTEGER))"
            )
            stale = con.execute(
                f"""SELECT COUNT(*) FROM "{TABLE}"
                WHERE game_id IS NOT NULL
                AND LENGTH(CAST(game_id AS VARCHAR)) >= 5
                AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006')
                AND season IS NOT NULL
                AND season != {IMPLIED_END_YEAR_SQL}"""
            ).fetchone()[0]
            if stale:
                con.execute(
                    f"""UPDATE "{TABLE}" SET season = {IMPLIED_END_YEAR_SQL}
                    WHERE game_id IS NOT NULL
                    AND LENGTH(CAST(game_id AS VARCHAR)) >= 5
                    AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006')
                    AND season IS NOT NULL
                    AND season != {IMPLIED_END_YEAR_SQL}"""
                )
                season_fixed = int(stale)
        dupes = con.execute(
            f"""SELECT COUNT(*) FROM "{TABLE}" legacy
            WHERE legacy.event_type IS NULL
            AND EXISTS (
                SELECT 1 FROM "{TABLE}" rich
                WHERE rich.game_id = legacy.game_id AND rich.period = legacy.period
                AND rich.action_number = legacy.action_number
                AND rich.person_id = legacy.person_id
                AND rich.clock = legacy.clock
                AND rich.event_type IS NOT NULL
            )"""
        ).fetchone()[0]
        if dupes:
            con.execute(
                f"""DELETE FROM "{TABLE}" WHERE rowid IN (
                    SELECT legacy.rowid FROM "{TABLE}" legacy
                    WHERE legacy.event_type IS NULL
                    AND EXISTS (
                        SELECT 1 FROM "{TABLE}" rich
                        WHERE rich.game_id = legacy.game_id AND rich.period = legacy.period
                        AND rich.action_number = legacy.action_number
                        AND rich.person_id = legacy.person_id
                        AND rich.clock = legacy.clock
                        AND rich.event_type IS NOT NULL
                    )
                )"""
            )
        if dupes:
            wh = Path(str(db_path))
            ledger = wh.parent / (wh.name + ".repairs.json")
            try:
                existing = json.loads(ledger.read_text()) if ledger.is_file() else {}
            except (ValueError, TypeError):
                existing = {}
            existing[TABLE] = int(existing.get(TABLE) or 0) + dupes
            ledger.write_text(json.dumps(existing))
            print(f"retag ledger: {dupes} intentional removals recorded "
                  f"at {ledger.name} — shrink gate exempts this count")
        if mismatched or dupes or season_fixed:
            con.execute(
                f'CREATE OR REPLACE TABLE "{TABLE}_compact" AS SELECT * FROM "{TABLE}"')
            con.execute(f'DROP TABLE "{TABLE}"')
            con.execute(f'ALTER TABLE "{TABLE}_compact" RENAME TO "{TABLE}"')
        return {"retagged": int(mismatched), "deduped": int(dupes),
                "season_fixed": int(season_fixed)}
    finally:
        con.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    out = retag(args.db, dry_run=args.dry_run)
    print(f"retag_hist_pbp_seasons: {out['retagged']} retagged, {out['deduped']} deduped, "
          f"{out.get('season_fixed', 0)} season-aligned")
    return 0


if __name__ == "__main__":
    sys.exit(main())
