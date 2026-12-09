
import argparse
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import polars as pl

from shared import store

BASE = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download"
DATA = Path(__file__).resolve().parent.parent / "data" / "history"

FILES = {
    "silver_hist_possessions": ("nba_stats_possessions", "nba_possessions_{y}.parquet"),
    "silver_hist_gamelogs": ("nba_stats_player_game_logs", "player_game_logs_{y}.parquet"),
    "silver_hist_shots": ("nba_stats_shots", "shots_{y}.parquet"),
    "silver_hist_standings": ("nba_stats_standings", "standings_{y}.parquet"),
    "silver_hist_lineups": ("nba_stats_lineups", "lineups_{y}.parquet"),
    "silver_hist_hustle": (
        "nba_stats_hustle",
        "leaguehustlestatsplayer_regular-season_pergame_{y}.parquet",
    ),
}

def season_label(end_year: int) -> str:
    return f"{end_year - 1}-{str(end_year)[2:]}"

def seeded_seasons(table: str) -> set[str]:
    con = store.connect()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if table not in tables:
            return set()
        return {r[0] for r in con.execute(
            f'SELECT DISTINCT _season FROM "{table}"').fetchall()}
    except Exception:
        return set()
    finally:
        con.close()

def full_name_map() -> dict[int, str]:
    from nba_api.stats.static import players

    return {int(p["id"]): str(p["full_name"])
            for p in players.get_players()
            if p.get("id") is not None and p.get("full_name")}

def normalize_shot_names(frame):
    if "person_id" not in frame.columns or "player_name" not in frame.columns:
        return frame
    names = full_name_map()
    if not names:
        return frame
    mapped = frame["person_id"].map_elements(
        lambda pid: names.get(int(pid)) if pid is not None else None,
        return_dtype=pl.String)
    return frame.with_columns(
        pl.when(mapped.is_not_null()).then(mapped)
        .otherwise(frame["player_name"]).alias("player_name"))

def fetch(url: str, dest: Path) -> bool:
    if dest.exists() and dest.stat().st_size > 0:
        return True
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "dime-seed/1.0"})
        with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
            f.write(r.read())
        return True
    except Exception as exc:
        print(f"skip {url.split('/')[-1]}: {str(exc)[:80]}")
        return False

def unify(frames: list) -> list:
    order: dict[str, list[str]] = {}
    for f in frames:
        for name, dtype in f.schema.items():
            order.setdefault(name, []).append(str(dtype))
    target: dict[str, object] = {}
    for name, seen in order.items():
        kinds = set()
        for s in seen:
            kinds.add("num" if s.startswith(("Int", "UInt", "Float", "Double")) else "other")
        target[name] = (
            frames[0].schema[name] if kinds == {"num"} else pl.String
        )
    out = []
    for f in frames:
        missing = [c for c in target if c not in f.columns]
        g = f
        for c in missing:
            g = g.with_columns(pl.lit(None).cast(target[c]).alias(c))
        out.append(g.select(list(target)).cast(
            {c: t for c, t in target.items()}, strict=False))
    return out

def main() -> None:
    args = argparse.ArgumentParser()
    args.add_argument("--seasons", default="2022,2023,2024,2025,2026")
    args.add_argument("--force", action="store_true")
    ns = args.parse_args()
    years = [int(y) for y in ns.seasons.split(",")]
    DATA.mkdir(parents=True, exist_ok=True)

    from shared.sources.base import FetchMeta, FetchResult

    total = 0
    for table, (tag, pattern) in FILES.items():
        have = set() if ns.force else seeded_seasons(table)
        todo = [y for y in years if season_label(y) not in have]
        skipped = len(years) - len(todo)
        if skipped:
            print(f"{table}: skipping {skipped} already-seeded seasons")
        staged: list[tuple] = []
        for y in todo:
            name = pattern.format(y=y)
            dest = DATA / f"{table}_{y}.parquet"
            if not fetch(f"{BASE}/{tag}/{name}", dest):
                continue
            staged.append((y, pl.read_parquet(dest)))
        if not staged:
            continue
        unified = unify([f for _, f in staged])
        if table == "silver_hist_shots":
            unified = [normalize_shot_names(f) for f in unified]
        for (y, _), frame in zip(staged, unified):
            res = FetchResult(
                frame=frame,
                meta=FetchMeta(source=f"sportsdataverse:{tag}",
                               season=season_label(y)),
            )
            n = store.save_frame(table, res, entity=f"season:{season_label(y)}")
            total += n
            print(f"{table} {season_label(y)}: {n} rows")
    print(f"history rows loaded: {total}")

if __name__ == "__main__":
    main()
