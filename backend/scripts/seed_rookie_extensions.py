import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

TABLE = "silver_rookie_extensions"
DETAIL_RE = re.compile(
    r"re-signed\s+(?:(?:forward|center|guard)(?:-(?:forward|center|guard))?\s+)?"
    r"(?P<name>.+?)\s+to a\s+(?P<kind>Rookie Scale) Extension",
    re.IGNORECASE)
SALARY_COLS = ["SALARY_2025_26", "SALARY_2026_27", "SALARY_2027_28", "SALARY_2028_29"]
OPTION_COLS = ["OPTION_2025_26", "OPTION_2026_27", "OPTION_2027_28", "OPTION_2028_29"]

DDL = f"""CREATE TABLE IF NOT EXISTS "{TABLE}"(
    player_name VARCHAR, txn_date VARCHAR, team VARCHAR, extension_type VARCHAR,
    salaries_json VARCHAR, options_json VARCHAR,
    detail VARCHAR, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)"""


def parse_detail(detail: str) -> tuple[str, str] | None:
    m = DETAIL_RE.search(str(detail or ""))
    if not m:
        return None
    return m.group("name").strip(), m.group("kind")


def norm(name: str) -> str:
    return re.sub(r"[^a-z]", "", str(name or "").lower())


def seed(db_path: str, season: str, dry_run: bool = False) -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_transactions" not in present or "silver_salaries" not in present:
            return {"rows": 0, "unmatched": 0}
        con.execute(DDL)
        tx = con.execute(
            "SELECT txn_date, player, team, detail FROM silver_transactions "
            "WHERE detail IS NOT NULL AND lower(detail) LIKE '%extension%'").fetchall()
        sal_cols = {r[0] for r in con.execute('DESCRIBE "silver_salaries"').fetchall()}
        use_salary = [c for c in SALARY_COLS if c in sal_cols]
        use_option = [c for c in OPTION_COLS if c in sal_cols]
        sel = ", ".join(['"PLAYER_NAME"', '"TEAM"'] + [f'"{c}"' for c in use_salary + use_option])
        salaries = con.execute(f'SELECT {sel} FROM silver_salaries').fetchall()
        by_name = {}
        for row in salaries:
            entry = {"team": row[1],
                     "salaries": {c.replace("SALARY_", "").replace("_", "-"): row[2 + i]
                                  for i, c in enumerate(use_salary) if row[2 + i] is not None},
                     "options": {c.replace("OPTION_", "").replace("_", "-"): row[2 + len(use_salary) + i]
                                 for i, c in enumerate(use_option) if row[2 + len(use_salary) + i] is not None}}
            by_name.setdefault(norm(row[0]), entry)
        rows, unmatched = [], 0
        for txn_date, player, team, detail in tx:
            parsed = parse_detail(detail)
            if not parsed:
                continue
            name, kind = parsed
            hit = by_name.get(norm(name))
            sal_json = json.dumps(hit["salaries"]) if hit else None
            opt_json = json.dumps(hit["options"]) if hit else None
            rows.append((name, str(txn_date), team, kind, sal_json, opt_json,
                         str(detail), "silver_transactions+silver_salaries",
                         season, None, f"txn:{player}:{txn_date}"))
            if not hit:
                unmatched += 1
        if not dry_run:
            con.execute(f'DELETE FROM "{TABLE}"')
            if rows:
                con.executemany(
                    f'INSERT INTO "{TABLE}" (player_name, txn_date, team, '
                    f'extension_type, salaries_json, options_json, detail, '
                    f'_source, _season, _fetched_at, _entity) '
                    f'VALUES (?,?,?,?,?,?,?,?,?,?,?)', rows)
        return {"rows": len(rows), "unmatched": unmatched}
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", default=None)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    from shared import store
    db_path = str(store.DB_PATH)
    season = args.season
    if not season:
        from shared.tools._core import current_season
        season = current_season() or "2026-27"
    out = seed(db_path, season, dry_run=args.dry_run)
    print(f"seed_rookie_extensions: {out['rows']} rows, {out['unmatched']} unmatched to salary rows")
    return 0


if __name__ == "__main__":
    sys.exit(main())
