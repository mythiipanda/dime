import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import duckdb

LEADER_TABLES = {
    f"silver_leaders_{cat}": cat for cat in
    ("pts", "reb", "ast", "stl", "blk", "fg_pct", "ft_pct", "fg3_pct",
     "fg3m", "fta", "dreb", "oreb", "min", "tov", "pf")
}


def season_gaps(seasons: list[str]) -> list[str]:
    labels = sorted(s for s in seasons if s and len(str(s)) == 7 and str(s)[4] == "-")
    missing: list[str] = []
    for earlier, later in zip(labels, labels[1:]):
        year = int(earlier[:4]) + 1
        while year < int(later[:4]):
            missing.append(f"{year}-{str(year + 1)[2:]}")
            year += 1
    return missing


def find_seedable_gaps(warehouse: Path) -> dict[str, list[str]]:
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        gaps: dict[str, list[str]] = {}
        for table in sorted(set(LEADER_TABLES) | {"silver_rosters"}):
            if table not in present:
                continue
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            if "_season" not in cols:
                continue
            seasons = [r[0] for r in con.execute(
                f'SELECT DISTINCT _season FROM "{table}"').fetchall()]
            missing = season_gaps([str(s) for s in seasons])
            if missing:
                gaps[table] = missing
        return gaps
    finally:
        con.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--warehouse", default=str(
        Path(__file__).resolve().parents[1] / "data" / "warehouse-runtime.duckdb"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    gaps = find_seedable_gaps(Path(args.warehouse))
    if not gaps:
        print("no seedable season gaps")
        return 0
    for table, missing in sorted(gaps.items()):
        print(f"{table}: missing {', '.join(missing)}")
    if args.dry_run:
        return 0

    failures = 0
    for table, missing in sorted(gaps.items()):
        for season in missing:
            if table == "silver_rosters":
                print(f"backfilling {table} {season} via seed_rosters.py")
                rc = os_system_rosters(season)
            else:
                cat = LEADER_TABLES[table]
                print(f"backfilling {table} {season} via load_leaders({cat})")
                rc = os_system_leaders(season)
            if rc != 0:
                print(f"FAILED: {table} {season}")
                failures += 1
    return 1 if failures else 0


def os_system_leaders(season: str) -> int:
    import importlib.util
    scripts = Path(__file__).resolve().parent
    spec = importlib.util.spec_from_file_location(
        "seed_current_season", scripts / "seed_current_season.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    try:
        module.load_leaders(season, dry_run=False)
        return 0
    except Exception as exc:
        print(f"load_leaders({season}) raised: {exc}")
        return 1


def os_system_rosters(season: str) -> int:
    import subprocess
    scripts = Path(__file__).resolve().parent
    return subprocess.run(
        [sys.executable, str(scripts / "seed_rosters.py"), "--season", season],
        cwd=scripts.parent).returncode


if __name__ == "__main__":
    raise SystemExit(main())
