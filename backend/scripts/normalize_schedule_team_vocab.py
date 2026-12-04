import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_schedule"
ESPN_TO_NBA = {
    "GS": "GSW",
    "NO": "NOP",
    "NY": "NYK",
    "SA": "SAS",
    "WSH": "WAS",
    "UTAH": "UTA",
}


def normalize(db_path: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return {"remapped": 0, "twins_dropped": 0, "stale_remaining": 0}
        cols = {r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()}
        if not {"team_abbreviation", "_entity", "_season", "id"} <= cols:
            return {"remapped": 0, "twins_dropped": 0, "stale_remaining": 0}
        stale = sorted(ESPN_TO_NBA)
        mapping_sql = " ".join(
            f"WHEN '{s}' THEN '{c}'" for s, c in sorted(ESPN_TO_NBA.items()))
        twins = con.execute(
            f"""
            SELECT COUNT(*) FROM "{TABLE}" stale
            JOIN "{TABLE}" canon
              ON canon.id = stale.id
             AND canon."_season" = stale."_season"
             AND canon.team_abbreviation = CASE stale.team_abbreviation {mapping_sql} END
            WHERE stale.team_abbreviation IN ({",".join(f"'{s}'" for s in stale)})
              AND canon.team_abbreviation NOT IN ({",".join(f"'{s}'" for s in stale)})
            """).fetchone()[0]
        removable = con.execute(
            f"""
            SELECT COUNT(*) FROM "{TABLE}"
            WHERE team_abbreviation IN ({",".join(f"'{s}'" for s in stale)})
            """).fetchone()[0]
        if not dry_run:
            con.execute(
                f"""
                DELETE FROM "{TABLE}"
                WHERE rowid IN (
                    SELECT stale.rowid FROM "{TABLE}" stale
                    JOIN "{TABLE}" canon
                      ON canon.id = stale.id
                     AND canon."_season" = stale."_season"
                     AND canon.team_abbreviation = CASE stale.team_abbreviation {mapping_sql} END
                    WHERE stale.team_abbreviation IN ({",".join(f"'{s}'" for s in stale)})
                      AND canon.team_abbreviation NOT IN ({",".join(f"'{s}'" for s in stale)})
                )
                """)
            for espn, nba in sorted(ESPN_TO_NBA.items()):
                con.execute(
                    f"""
                    UPDATE "{TABLE}"
                    SET team_abbreviation = ?,
                        "_entity" = replace("_entity", ?, ?)
                    WHERE team_abbreviation = ?
                    """, [nba, f"team:{espn}", f"team:{nba}", espn])
        remaining = con.execute(
            f"""
            SELECT COUNT(*) FROM "{TABLE}"
            WHERE team_abbreviation IN ({",".join(f"'{s}'" for s in stale)})
            """).fetchone()[0] if dry_run else con.execute(
            f"""
            SELECT COUNT(*) FROM "{TABLE}"
            WHERE team_abbreviation IN ({",".join(f"'{s}'" for s in stale)})
            """).fetchone()[0]
        remapped = removable - twins if not dry_run else 0
        return {
            "remapped": remapped,
            "twins_dropped": twins,
            "stale_remaining": remaining,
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
    print(f"schedule team-vocab normalization: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
