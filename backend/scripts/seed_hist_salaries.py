import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.sources.base import FetchMeta, FetchResult
from shared.sources.hist_salaries import history

TABLE = "silver_hist_salaries"
MIN_ROWS = 15_000
MIN_SEASONS = 37


def _save(res):
    return store.save_frame(TABLE, res, entity="league")


def main() -> None:
    res = history()
    print(f"hist salary rows: {len(res.frame)}")
    if not res.ok or res.frame.height == 0:
        raise SystemExit(res.error or "hist salaries fetch failed")
    con = store.connect()
    try:
        con.execute(f"DELETE FROM {TABLE} WHERE _season = ?", ["1984-2021"])
    finally:
        con.close()
    n = 0
    for label in sorted(res.frame["SEASON"].unique().to_list()):
        sub = res.frame.filter(res.frame["SEASON"] == label)
        part = FetchResult(frame=sub, meta=FetchMeta(
            source=res.meta.source, season=label))
        try:
            n += _save(part)
        except Exception as exc:
            msg = str(exc).lower()
            if "lock" not in msg and "conflict" not in msg:
                raise
            time.sleep(5)
            n += _save(part)
    print(f"{TABLE}: {n} rows saved")
    con = store.connect()
    try:
        dupes = con.execute(
            f"SELECT COUNT(*) - COUNT(DISTINCT (_entity, PLAYER_ID, PLAYER_NAME, SEASON_YEAR, SEASON, TEAM_NAME, TEAM_ABBREVIATION, SALARY)) FROM {TABLE}").fetchone()[0]
        if dupes:
            con.execute(
                f"DELETE FROM {TABLE} WHERE rowid NOT IN ("
                f"SELECT MIN(rowid) FROM {TABLE} GROUP BY _entity, PLAYER_ID, PLAYER_NAME, SEASON_YEAR, SEASON, TEAM_NAME, TEAM_ABBREVIATION, SALARY)")
            print(f"dedupe removed {dupes} duplicate salary rows", flush=True)
        (count,) = con.execute(
            f"SELECT COUNT(DISTINCT SEASON) FROM {TABLE}").fetchone()
        (rows,) = con.execute(
            f"SELECT COUNT(*) FROM {TABLE}").fetchone()
    finally:
        con.close()
    print(f"{TABLE}: {count} seasons, {rows} rows")
    if count < MIN_SEASONS or rows < MIN_ROWS:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
