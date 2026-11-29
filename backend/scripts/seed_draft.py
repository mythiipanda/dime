
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import polars as pl

from shared import store
from shared.sources.base import FetchMeta, FetchResult

BASE = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download/nba_stats_draft"

def label(end_year: int) -> str:
    return f"{end_year - 1}-{str(end_year)[2:]}"

def latest_completed_draft_end_year(season: str) -> int:
    start_year = int(season.split("-")[0])
    return start_year + 1


def main() -> None:
    from datetime import date
    from shared.tools._core import current_season
    cs = current_season(date.today()) or "2025-26"
    end_year = int(cs.split("-")[0]) + 2
    required_end_year = latest_completed_draft_end_year(cs)
    print(f"Fetching draft data 1997..{end_year - 1}...")
    dfs: list[pl.DataFrame] = []
    loaded_years: set[int] = set()
    missing_years: list[int] = []
    for y in range(1997, end_year):
        url = f"{BASE}/draft_{y}.parquet"
        try:
            df = pl.read_parquet(url)
            df = df.rename({c: c.upper() for c in df.columns})
            dfs.append(df)
            loaded_years.add(y)
        except Exception as exc:
            print(f"skip {y}: {exc}")
            missing_years.append(y)
    if missing_years:
        print(f"WARNING: draft parquet years missing upstream or unreadable: {missing_years}")
    if not dfs:
        raise SystemExit("No draft data found — refusing to leave silver_hist_draft stale")
    if required_end_year not in loaded_years:
        raise SystemExit(
            f"freshness check failed: latest completed draft (end-year {required_end_year}, "
            f"the class entering {cs}) did not load — silver_hist_draft would silently fall a draft behind")
    combined = pl.concat(dfs, how="diagonal")
    combined = combined.with_columns((pl.col("SEASON").cast(pl.Int64) - 1).alias("DRAFT_YEAR"))
    total = 0
    for s in sorted(combined["SEASON"].unique().to_list()):
        chunk = combined.filter(pl.col("SEASON") == s)
        s_int = int(s)
        res = FetchResult(
            frame=chunk,
            meta=FetchMeta(source="sportsdataverse:nba_stats_draft", season=label(s_int)),
        )
        total += store.save_frame("silver_hist_draft", res, entity="draft", replace_season=True)
    print(f"silver_hist_draft loaded: {total} rows across {len(dfs)} draft classes")

if __name__ == "__main__":
    main()
