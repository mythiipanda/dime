import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store

ADVANCED_ONLY = [
    "E_OFF_RATING", "OFF_RATING", "E_DEF_RATING", "DEF_RATING", "E_NET_RATING",
    "NET_RATING", "AST_PCT", "AST_TO", "AST_RATIO", "OREB_PCT", "DREB_PCT",
    "REB_PCT", "TM_TOV_PCT", "EFG_PCT", "TS_PCT", "E_PACE", "PACE",
    "PACE_PER40", "POSS", "PIE", "OFF_RATING_RANK", "DEF_RATING_RANK",
    "NET_RATING_RANK", "AST_PCT_RANK", "AST_TO_RANK", "AST_RATIO_RANK",
    "OREB_PCT_RANK", "DREB_PCT_RANK", "REB_PCT_RANK", "TM_TOV_PCT_RANK",
    "EFG_PCT_RANK", "TS_PCT_RANK", "PACE_RANK", "PIE_RANK",
]

IDENTITY = ["GROUP_SET", "GROUP_ID", "TEAM_ID", "_season"]


def repair(con) -> dict:
    present = [r[0] for r in con.execute(
        "SELECT table_name FROM information_schema.tables "
        "WHERE table_name = 'silver_lineups'").fetchall()]
    if not present:
        return {"merged_rows": 0, "skipped": "silver_lineups absent"}
    all_cols = [r[0] for r in con.execute('DESCRIBE "silver_lineups"').fetchall()]
    adv_set = set(ADVANCED_ONLY)
    shared_cols = [c for c in all_cols if c not in adv_set and c != "MEASURE"]
    adv_cols = [c for c in ADVANCED_ONLY if c in all_cols]
    join_cond = " AND ".join(f"b.{k} = a.{k}" for k in IDENTITY)
    coalesce_cols = []
    for c in shared_cols:
        if c in IDENTITY:
            coalesce_cols.append(f"COALESCE(b.{c}, a.{c}) AS {c}")
        else:
            coalesce_cols.append(f"b.{c}")
    adv_select = [f"a.{c}" for c in adv_cols]
    select_list = ", ".join(coalesce_cols + ["NULL AS MEASURE"] + adv_select)
    before = con.execute(
        "SELECT COUNT(*), COUNT(*) FILTER (MEASURE IS NOT NULL) "
        "FROM silver_lineups").fetchone()
    con.execute("BEGIN TRANSACTION")
    try:
        con.execute(f"""
            CREATE OR REPLACE TABLE _lineups_merged AS
            WITH base_rows AS (
                SELECT * FROM silver_lineups WHERE MEASURE = 'base'
            ),
            adv_rows AS (
                SELECT * FROM silver_lineups WHERE MEASURE = 'advanced'
            ),
            joined AS (
                SELECT {select_list}
                FROM base_rows b
                FULL OUTER JOIN adv_rows a ON {join_cond}
            )
            SELECT * FROM joined
        """)
        merged_count = con.execute(
            "SELECT COUNT(*) FROM _lineups_merged").fetchone()[0]
        collist = ", ".join(shared_cols + ["MEASURE"] + adv_cols)
        con.execute(
            "DELETE FROM silver_lineups WHERE MEASURE IN ('base', 'advanced')")
        con.execute(f"""
            INSERT INTO silver_lineups ({collist})
            SELECT {collist} FROM _lineups_merged
        """)
        con.execute("DROP TABLE _lineups_merged")
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise
    after = con.execute(
        "SELECT COUNT(*), COUNT(*) FILTER (MEASURE IS NOT NULL) "
        "FROM silver_lineups").fetchone()
    expect = before[0] - before[1] + merged_count
    return {
        "before_rows": before[0], "before_tagged": before[1],
        "merged_rows": merged_count, "after_rows": after[0],
        "after_tagged": after[1], "expected_rows": expect,
        "ok": after[0] == expect and after[1] == 0,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch-db", type=Path)
    args = parser.parse_args()
    target = args.scratch_db or Path(
        os.environ.get("DIME_WAREHOUSE") or store.DB_PATH)
    if target.resolve() == store.CANONICAL_DB_PATH:
        parser.error("use --scratch-db or noncanonical DIME_WAREHOUSE")
    if not target.is_file():
        parser.error("scratch warehouse must be an existing copy")
    import duckdb
    con = duckdb.connect(str(target))
    try:
        result = repair(con)
    finally:
        con.close()
    print(result)
    if not result["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
