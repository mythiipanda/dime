import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))


def _connect(warehouse: str):
    import duckdb
    return duckdb.connect(warehouse)


def superseded_row_counts(con, seasons: list[str]) -> dict:
    out = {}
    for season in seasons:
        league = con.execute(
            "SELECT COUNT(*) FROM silver_lineups WHERE _season = ?"
            " AND _entity = ?",
            [season, f"lineups:{season}"],
        ).fetchone()[0]
        remnant = con.execute(
            'SELECT COUNT(*) FROM silver_lineups WHERE _season = ?'
            ' AND _entity IS NULL AND "MIN" IS NULL',
            [season],
        ).fetchone()[0]
        out[season] = {"league_wide": league, "null_remnants": remnant}
    return out


def remove_superseded_rows(con, seasons: list[str]) -> dict:
    counts = superseded_row_counts(con, seasons)
    for season in seasons:
        con.execute(
            "DELETE FROM silver_lineups WHERE _season = ? AND _entity = ?",
            [season, f"lineups:{season}"],
        )
        con.execute(
            'DELETE FROM silver_lineups WHERE _season = ?'
            ' AND _entity IS NULL AND "MIN" IS NULL'
            ' AND EXISTS (SELECT 1 FROM silver_lineups b'
            '  WHERE b."TEAM_ID" = silver_lineups."TEAM_ID"'
            '   AND b."GROUP_ID" = silver_lineups."GROUP_ID"'
            '   AND b._season = silver_lineups._season'
            '   AND b._entity IS NOT NULL)',
            [season],
        )
    return {s: {"league_wide_deleted": counts[s]["league_wide"],
                "remnants_deleted": counts[s]["null_remnants"]}
            for s in seasons}


def coverage_ratios(con, seasons: list[str]) -> dict:
    rows = {}
    for season in seasons:
        res = con.execute(
            "WITH lu AS ("
            ' SELECT "TEAM_ID" tid, SUM(CAST("MIN" AS DOUBLE)) m'
            " FROM silver_lineups WHERE _season = ? GROUP BY 1),"
            "tg AS ("
            ' SELECT "Team_ID" tid, SUM(CAST("MIN" AS DOUBLE)) m'
            " FROM silver_team_games WHERE _season = ? GROUP BY 1)"
            " SELECT lu.tid, lu.m / NULLIF(tg.m, 0)"
            " FROM lu JOIN tg ON lu.tid = tg.tid",
            [season, season],
        ).fetchall()
        rows[season] = {r[0]: r[1] for r in res}
    return rows


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--seasons", nargs="+", required=True)
    parser.add_argument("--warehouse",
                        default=os.environ.get("DIME_WAREHOUSE") or "backend/data/warehouse.duckdb")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    import os
    os.environ["DIME_WAREHOUSE"] = str(Path(args.warehouse).resolve())

    import seed_current_season as scs

    for season in args.seasons:
        print(f"=== {season}: per-team deep fetch", flush=True)
        n = scs.load_lineups(season, dry_run=args.dry_run, workers=args.workers)
        print(f"=== {season}: {n} rows written", flush=True)
        if args.dry_run:
            continue

        con = _connect(str(Path(args.warehouse).resolve()))
        try:
            before = superseded_row_counts(con, [season])[season]
            remove_superseded_rows(con, [season])
            print(f"=== {season}: superseded rows before delete: {before}",
                  flush=True)
        finally:
            con.close()

        import subprocess
        repair = Path(__file__).resolve().parent / \
            "repair_lineups_measure_merge.py"
        proc = subprocess.run(
            [sys.executable, str(repair), "--scratch-db",
             str(Path(args.warehouse).resolve())],
            capture_output=True, text=True)
        print(proc.stdout.strip() or proc.stderr.strip(), flush=True)
        if proc.returncode != 0:
            print(f"=== {season}: measure-merge repair FAILED", flush=True)
            return 1

    if args.dry_run:
        return 0

    con = _connect(str(Path(args.warehouse).resolve()))
    try:
        ratios = coverage_ratios(con, args.seasons)
        bad = []
        for season, teams in ratios.items():
            for tid, ratio in teams.items():
                if ratio is not None and (ratio < 0.15 or ratio > 0.2041):
                    bad.append((season, tid, round(ratio, 4)))
        if bad:
            print(f"coverage violations post-backfill: {bad}", flush=True)
            return 1
        print("coverage verified: every team-season within [0.15, 0.204]",
              flush=True)
    finally:
        con.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
