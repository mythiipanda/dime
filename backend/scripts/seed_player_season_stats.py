import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import polars as pl

from shared import store
from shared.sources.base import FetchMeta, FetchResult

BASE = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download/nba_stats_player_season_stats"

BASE_COLS = [
    "player_id", "player_name", "team_abbreviation", "season", "age", "gp", "min",
    "pts", "reb", "ast", "stl", "blk", "tov", "fgm", "fga", "fg_pct",
    "fg3m", "fg3a", "fg3_pct", "ftm", "fta", "ft_pct",
]
ADV_COLS = ["player_id", "season", "ts_pct", "efg_pct", "usg_pct", "off_rating",
            "def_rating", "net_rating", "pie", "pace"]


def label(end_year: int) -> str:
    return f"{end_year - 1}-{str(end_year)[2:]}"


def seeded_seasons() -> set[str]:
    con = store.connect()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_hist_player_seasons" not in tables:
            return set()
        return {r[0] for r in con.execute(
            "SELECT DISTINCT _season FROM silver_hist_player_seasons").fetchall()}
    except Exception:
        return set()
    finally:
        con.close()


def transform_player_season_stats(df: pl.DataFrame) -> pl.DataFrame:
    rs = df.filter(pl.col("season_type") == "regular-season")

    base = rs.filter(
        (pl.col("per_mode") == "pergame") & (pl.col("measure_type") == "base")
    ).select(BASE_COLS)

    adv = rs.filter(
        (pl.col("per_mode") == "pergame") & (pl.col("measure_type") == "advanced")
    ).select(ADV_COLS)

    tot = rs.filter(
        (pl.col("per_mode") == "totals") & (pl.col("measure_type") == "base")
    ).select(
        pl.col("player_id"),
        pl.col("season"),
        pl.col("gp").alias("gp_total"),
        pl.col("pts").alias("pts_total"),
        pl.col("reb").alias("reb_total"),
        pl.col("ast").alias("ast_total"),
    )

    merged = base.join(adv, on=["player_id", "season"], how="left", validate="1:1")
    merged = merged.join(tot, on=["player_id", "season"], how="left", validate="1:1")
    return merged


def main() -> None:
    args = argparse.ArgumentParser()
    args.add_argument("--start", type=int, default=2015)
    args.add_argument("--end", type=int, default=0)
    args.add_argument("--force", action="store_true")
    ns = args.parse_args()
    if not ns.end:
        from shared.tools._core import completed_season_for_date
        from datetime import date
        cs = completed_season_for_date(date.today()) or "2025-26"
        ns.end = 2000 + int(cs.split("-")[1])
    have = set() if ns.force else seeded_seasons()
    total = 0
    for y in range(ns.start, ns.end + 1):
        if label(y) in have:
            continue
        try:
            df = pl.read_parquet(f"{BASE}/player_season_stats_{y}.parquet")
        except Exception as exc:
            print(f"skip {y}: {exc}")
            continue
        merged = transform_player_season_stats(df)
        res = FetchResult(
            frame=merged,
            meta=FetchMeta(source="sportsdataverse:nba_stats_player_season_stats",
                           season=label(y)),
        )
        n = store.save_frame("silver_hist_player_seasons", res,
                             entity="league", replace_season=True)
        total += n
        print(f"{label(y)}: {n} player-seasons")
    print(f"silver_hist_player_seasons loaded: {total} rows")


if __name__ == "__main__":
    main()
