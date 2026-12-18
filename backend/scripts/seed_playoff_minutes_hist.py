import argparse
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.setdefault("DIME_LIVE_ATTEMPTS", "3")
os.environ.setdefault("DIME_LIVE_BACKOFF_S", "4")

import duckdb

TABLE = "silver_playoff_gamelogs"


def fetch_league_playoff_gamelogs(season: str):
    from nba_api.stats.endpoints import playergamelogs
    attempts = int(os.environ.get("DIME_LIVE_ATTEMPTS", "3"))
    backoff = float(os.environ.get("DIME_LIVE_BACKOFF_S", "4"))
    last = None
    for i in range(attempts):
        try:
            r = playergamelogs.PlayerGameLogs(
                season_nullable=season, season_type_nullable="Playoffs",
                timeout=60)
            return r.get_data_frames()[0]
        except Exception as exc:
            last = exc
            time.sleep(backoff * (i + 1))
    raise last or RuntimeError("fetch failed")


def seasons_needing_backfill(con) -> list[str]:
    rows = con.execute(
        f"""SELECT DISTINCT _season FROM "{TABLE}"
        WHERE _season < '2015-16' ORDER BY 1"""
    ).fetchall()
    return [str(r[0]) for r in rows]


def seed(db_path: Path, dry_run: bool = False, only_seasons: list[str] | None = None) -> dict:
    started = time.monotonic()
    con = duckdb.connect(str(db_path))
    out: dict = {"seasons": {}}
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if TABLE not in present:
            return {"skipped": f"{TABLE} not in warehouse"}
        if not dry_run:
            con.execute(
                f'ALTER TABLE "{TABLE}" ALTER COLUMN "MIN" SET DATA TYPE DOUBLE'
            )
        seasons = only_seasons or seasons_needing_backfill(con)
        for season in seasons:
            try:
                df = fetch_league_playoff_gamelogs(season)
            except Exception as exc:
                out["seasons"][season] = {"error": str(exc)[:200]}
                continue
            if df.empty:
                out["seasons"][season] = {"rows": 0}
                continue
            pairs = [
                (int(r.PLAYER_ID), str(r.GAME_ID), float(r.MIN))
                for r in df.itertuples()
                if r.MIN is not None and r.MIN == r.MIN
            ]
            total = con.execute(
                f'SELECT COUNT(*) FROM "{TABLE}" WHERE _season = ?', [season]
            ).fetchone()[0]
            if dry_run:
                out["seasons"][season] = {"upstream_rows": len(pairs), "warehouse_rows": total}
                continue
            con.execute("CREATE TEMPORARY TABLE IF NOT EXISTS _min_fix (pid BIGINT, gid VARCHAR, exact_min DOUBLE)")
            con.execute("DELETE FROM _min_fix")
            con.executemany("INSERT INTO _min_fix VALUES (?, ?, ?)", pairs)
            con.execute(
                f"""UPDATE "{TABLE}" g
                SET "MIN" = f.exact_min
                FROM _min_fix f
                WHERE g."Player_ID" = f.pid AND g."Game_ID" = f.gid
                AND g._season = ?""",
                [season],
            )
            fractional = con.execute(
                f'SELECT COUNT(*) FROM "{TABLE}" WHERE _season = ? AND "MIN" <> floor("MIN")',
                [season],
            ).fetchone()[0]
            out["seasons"][season] = {
                "upstream_rows": len(pairs), "warehouse_rows": total,
                "fractional_rows": fractional,
            }
        out["elapsed_s"] = round(time.monotonic() - started, 1)
        return out
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=os.environ.get(
        "DIME_WAREHOUSE", "data/warehouse.duckdb"))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--seasons", default="", help="comma list override")
    args = ap.parse_args()
    only = [s.strip() for s in args.seasons.split(",") if s.strip()] or None
    result = seed(Path(args.db), dry_run=args.dry_run, only_seasons=only)
    print(f"seed_playoff_minutes_hist: {result}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
