import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store
from shared.sources.cap_history import history

TABLE = "silver_cap_history"
MIN_SEASONS = 42


def _save(res):
    return store.save_frame(TABLE, res, entity="league")


def _save_per_season(res):
    from shared.sources.base import FetchMeta, FetchResult
    total = 0
    labels = sorted(res.frame["season_label"].unique().to_list())
    for label in labels:
        sub = res.frame.filter(res.frame["season_label"] == label)
        part = FetchResult(frame=sub, meta=FetchMeta(
            source=res.meta.source, season=label))
        try:
            total += _save(part)
        except Exception as exc:
            msg = str(exc).lower()
            if "lock" not in msg and "conflict" not in msg:
                raise
            time.sleep(5)
            total += _save(part)
    return total


def main() -> None:
    res = history()
    print(f"cap history rows: {len(res.frame)}")
    con = store.connect()
    try:
        con.execute(f"DELETE FROM {TABLE} WHERE _season = ?", ["league"])
    finally:
        con.close()
    n = _save_per_season(res)
    print(f"{TABLE}: {n} rows saved")
    con = store.connect()
    try:
        (count,) = con.execute(
            f"SELECT COUNT(DISTINCT season) FROM {TABLE}").fetchone()
        (aprons,) = con.execute(
            f"SELECT COUNT(*) FROM {TABLE} WHERE apron_1 IS NOT NULL"
        ).fetchone()
    finally:
        con.close()
    print(f"{TABLE}: {count} seasons, {aprons} apron-era rows")
    if count < MIN_SEASONS or aprons < 3:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
