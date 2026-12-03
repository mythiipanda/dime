from __future__ import annotations

import argparse
from pathlib import Path
import sys

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.sources.base import FetchMeta, FetchResult
from scripts.seed_current_season import SDV, resolve_target

TABLE = "silver_player_dimension"
FIRST_YEAR = 2003
LAST_YEAR = 2026
SRC = "sportsdataverse nba_stats_player_game_logs parquets (all seasons)"


def dimension_frame(years: range) -> pl.DataFrame:
    frames = []
    for y in years:
        url = f"{SDV}/nba_stats_player_game_logs/player_game_logs_{y}.parquet"
        try:
            df = pl.read_parquet(url, columns=["season_id", "player_id", "player_name", "team_id"])
        except Exception as exc:
            msg = str(exc).lower()
            if "404" in msg or "not found" in msg or "no such file" in msg:
                continue
            print(f"WARNING: player_game_logs_{y}.parquet unreadable but present "
                  f"({type(exc).__name__}: {str(exc)[:100]}) — treating as absent; "
                  "if upstream is corrupt this season is silently missing", flush=True)
            continue
        if df.height == 0:
            continue
        frames.append(df)
    if not frames:
        return pl.DataFrame()
    all_rows = pl.concat(frames)
    regular = all_rows.filter(pl.col("season_id").cast(pl.Utf8).str.starts_with("2"))
    base = regular if regular.height else all_rows
    out = (
        base.group_by("player_id")
        .agg([
            pl.col("player_name").last().alias("player_name"),
            pl.col("season_id").cast(pl.Utf8).str.slice(1, 4).cast(pl.Int32).min().alias("first_season_year"),
            pl.col("season_id").cast(pl.Utf8).str.slice(1, 4).cast(pl.Int32).max().alias("last_season_year"),
        ])
        .sort("player_id")
    )
    return out


def load(years: range, dry_run: bool) -> int:
    out = dimension_frame(years)
    if out.height == 0:
        print(f"{TABLE}: no rows extracted from source; skipped")
        return 0
    if dry_run:
        print(f"{TABLE}: {out.height} rows (dry-run)")
        return 0
    res = FetchResult(frame=out, meta=FetchMeta(source=SRC, season="all"))
    n = store.save_frame(TABLE, res, entity="league")
    print(f"{TABLE}: {n} rows")
    return n


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch-db", default="")
    parser.add_argument("--first-year", type=int, default=FIRST_YEAR)
    parser.add_argument("--last-year", type=int, default=LAST_YEAR)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    target = resolve_target(args.scratch_db)
    if target is None:
        return 2
    target.parent.mkdir(parents=True, exist_ok=True)

    old_db, old_lock = store.DB_PATH, store.LOCK_PATH
    store.DB_PATH = target
    store.LOCK_PATH = target.parent / ".write.lock"
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    try:
        n = load(range(args.first_year, args.last_year + 1), args.dry_run)
    finally:
        store.DB_PATH = old_db
        store.LOCK_PATH = old_lock
        store.warehouse_tables_cache_clear()
        store.warehouse_pool_clear()
    print(f"{TABLE}: {n} rows total")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
