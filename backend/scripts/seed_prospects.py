import argparse
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.sources import cbb as _cbb
from shared.sources import tankathon as _tk
from scripts.seed_draft_boards import (BRONZE, SILVER, _save as _save_board,
                                       with_player_key)


def resolve_target(raw_db: str | None) -> Path | None:
    raw = raw_db or os.environ.get("DIME_WAREHOUSE", "")
    if not raw:
        print("refusing: DIME_WAREHOUSE is not set")
        return None
    target = Path(raw).expanduser().resolve()
    print(f"target: {target}")
    if target == store.CANONICAL_DB_PATH:
        print("refusing: target is the canonical warehouse")
        return None
    return target


def load_boards(dry_run: bool) -> int:
    total = 0
    for board, fn in (("mock_draft", _tk.mock_draft),
                      ("big_board", _tk.big_board)):
        res = fn()
        if not res.ok or res.frame.height == 0:
            print(f"{board}: FAILED {res.error}", flush=True)
            continue
        season = res.meta.season
        if dry_run:
            print(f"{board} ({season}): {res.frame.height} rows (dry-run)")
            continue
        frame = res.frame
        if "PICK" in frame.columns:
            frame = frame.rename({"PICK": "ORDER"})
        elif "RANK" in frame.columns:
            frame = frame.rename({"RANK": "ORDER"})
        n_bronze = _save_board(BRONZE, res.frame, season, board)
        n = _save_board(SILVER, with_player_key(frame), season, board)
        total += n
        print(f"{board} ({season}): bronze {n_bronze} rows, "
              f"silver {n} rows", flush=True)
        time.sleep(2)
    return total


FIRST_STATS_YEAR = 2008


def load_prospect_stats(year: int, dry_run: bool) -> int:
    res = _cbb.get_player_stats(year)
    if not res.ok or res.frame.height == 0:
        print(f"prospect stats {year}: FAILED {res.error}", flush=True)
        return 0
    if dry_run:
        print(f"silver_prospect_stats ({year}): {res.frame.height} rows "
              f"(dry-run)")
        return 0
    if res.frame.height:
        from dataclasses import replace
        res = replace(res, frame=with_player_key(res.frame))
    n = store.save_frame("silver_prospect_stats", res, entity="league")
    print(f"silver_prospect_stats ({year}): {n} rows")
    return n


def loaded_stats_seasons() -> set[str]:
    try:
        con = store.connect(read_only=True)
        tables = {row[0] for row in con.execute("SHOW TABLES").fetchall()}
        if "silver_prospect_stats" not in tables:
            return set()
        rows = con.execute(
            "SELECT DISTINCT _season FROM silver_prospect_stats").fetchall()
        con.close()
        return {r[0] for r in rows}
    except Exception:
        return set()


def prospect_years(current: int, first: int = FIRST_STATS_YEAR) -> list[int]:
    return list(range(first, current + 1))


def load_prospect_stats_multi(years: list[int], current: int,
                              dry_run: bool) -> int:
    done = loaded_stats_seasons()
    total = 0
    for y in years:
        if str(y) in done and y != current:
            print(f"prospect stats {y}: already loaded, skip")
            continue
        total += load_prospect_stats(y, dry_run)
        time.sleep(2)
    return total


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch-db", default="")
    parser.add_argument("--year", type=int, default=2027,
                        help="current draft/class year (season end year)")
    parser.add_argument("--years", default="",
                        help="comma list of class years, overrides the "
                             "default first-to-current backfill range")
    parser.add_argument("--first", type=int, default=FIRST_STATS_YEAR,
                        help="first class year for the backfill range")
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
    total = 0
    try:
        total += load_boards(args.dry_run)
        if args.years.strip():
            years = [int(x) for x in args.years.split(",") if x.strip()]
        else:
            years = prospect_years(args.year, args.first)
        total += load_prospect_stats_multi(years, args.year, args.dry_run)
    finally:
        store.DB_PATH = old_db
        store.LOCK_PATH = old_lock
        store.warehouse_tables_cache_clear()
        store.warehouse_pool_clear()
    print(f"prospect rows loaded: {total}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
