import argparse
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import duckdb


def payload_sql(cols: list[str]) -> str:
    value_cols = [
        c for c in cols
        if c not in ("GAME_ID", "TEAM_ID", "TEAM_ABBREVIATION", "PLAYER_ID",
                     "firstName", "familyName", "MINUTES",
                     "_source", "_season", "_fetched_at", "_entity")
    ]
    terms = []
    for c in value_cols:
        terms.append(
            f'(CASE WHEN "{c}" IS NOT NULL AND CAST("{c}" AS VARCHAR) '
            f"NOT IN ('', '0', '0.0') THEN 1 ELSE 0 END)")
    minutes_score = ("(CASE WHEN MINUTES IS NOT NULL AND MINUTES != '' "
                     "THEN 1 ELSE 0 END)")
    if not terms:
        return minutes_score
    return minutes_score + " + " + " + ".join(terms)


def repair(db_path: Path, dry_run: bool = False) -> tuple:
    started = time.monotonic()
    con = duckdb.connect(str(db_path))
    cols = [r[0] for r in con.execute(
        "SELECT * FROM silver_boxscores_ext LIMIT 0").description]
    key_cols = ["GAME_ID", "TEAM_ID", "PLAYER_ID"]
    score = payload_sql(cols)
    dup_count = con.execute(
        "SELECT COUNT(*) FROM ("
        "SELECT GAME_ID, TEAM_ID, PLAYER_ID, COUNT(*) c "
        "FROM silver_boxscores_ext GROUP BY 1, 2, 3 HAVING c > 1)"
    ).fetchone()[0]
    total_before = con.execute(
        "SELECT COUNT(*) FROM silver_boxscores_ext").fetchone()[0]
    if dry_run:
        print(f"dry run: {dup_count} duplicated keys in {total_before} rows")
        con.close()
        return dup_count, total_before, 0
    if dup_count:
        collist = ", ".join(f'"{c}"' for c in cols)
        con.execute(f"""
            CREATE TABLE __dedup AS
            SELECT {collist} FROM (
                SELECT silver_boxscores_ext.*,
                       ROW_NUMBER() OVER (
                           PARTITION BY "GAME_ID", "TEAM_ID", "PLAYER_ID"
                           ORDER BY ({score}) DESC
                       ) __rn
                FROM silver_boxscores_ext) z
            WHERE __rn = 1""")
        con.execute("DROP TABLE silver_boxscores_ext")
        con.execute("ALTER TABLE __dedup RENAME TO silver_boxscores_ext")
    total_after = con.execute(
        "SELECT COUNT(*) FROM silver_boxscores_ext").fetchone()[0]
    dup_after = con.execute(
        "SELECT COUNT(*) FROM ("
        "SELECT GAME_ID, TEAM_ID, PLAYER_ID, COUNT(*) c "
        "FROM silver_boxscores_ext GROUP BY 1, 2, 3 HAVING c > 1)"
    ).fetchone()[0]
    con.close()
    elapsed = time.monotonic() - started
    removed = total_before - total_after
    if removed and not dry_run:
        import json
        ledger = db_path.parent / (db_path.name + ".repairs.json")
        try:
            existing = json.loads(ledger.read_text()) if ledger.is_file() else {}
        except (ValueError, TypeError):
            existing = {}
        existing["silver_boxscores_ext"] = removed
        ledger.write_text(json.dumps(existing))
        print(f"repair ledger: {removed} intentional removals recorded "
              f"at {ledger.name} — shrink gate exempts this count")
    print(f"repair: {total_before} -> {total_after} rows "
          f"({total_before - total_after} removed), duplicated keys "
          f"{dup_count} -> {dup_after}, {elapsed:.0f}s")
    return total_before, total_after, dup_after


def main() -> int:
    ap = argparse.ArgumentParser(
        description="Collapse silver_boxscores_ext multiplied rows to the "
                    "payload-richest row per (GAME_ID, TEAM_ID, PLAYER_ID) — "
                    "repairs upstream name-vintage join multiplication")
    ap.add_argument("--db", default=os.environ.get(
        "DIME_WAREHOUSE") or str(Path(__file__).resolve().parents[1]
                                 / "data" / "warehouse-runtime.duckdb"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    repair(Path(args.db), dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
