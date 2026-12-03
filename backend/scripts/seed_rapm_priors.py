
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np
import polars as pl
from scipy.sparse import csr_matrix
from sklearn.linear_model import RidgeCV

OFF = [f"off_player_{i}" for i in range(1, 6)]
DEF = [f"def_player_{i}" for i in range(1, 6)]

FIRST_PRIOR_END_YEAR = 2022
ALPHAS = [500, 1000, 2000, 4000]
MIN_POSS = 500
MIN_ROWS = 100

def completed_season_label() -> str:
    from datetime import date
    from shared.tools._core import completed_season_for_date
    return completed_season_for_date(date.today())

def end_year_of(season: str) -> int:
    return int(season[:4]) + 1

def label_for_end_year(end_year: int) -> str:
    return f"{int(end_year) - 1}-{str(int(end_year))[2:]}"

def prior_end_years() -> list[int]:
    return list(range(FIRST_PRIOR_END_YEAR,
                      end_year_of(completed_season_label()) + 1))

def season_label(end_year: int) -> str:
    latest = end_year_of(completed_season_label())
    if int(end_year) > latest:
        raise ValueError(
            f"end-year {end_year} ({label_for_end_year(end_year)}) is the live "
            "or a future season, never a prior")
    if int(end_year) < FIRST_PRIOR_END_YEAR:
        raise ValueError(f"prior end-year must be >= {FIRST_PRIOR_END_YEAR}")
    return label_for_end_year(end_year)

def build_matrix(stints: pl.DataFrame):
    players = sorted({str(v) for c in OFF + DEF
                      for v in stints[c].to_list() if v})
    idx = {p: i for i, p in enumerate(players)}
    rows, cols, data = [], [], []
    pts: list[float] = []
    for n, r in enumerate(stints.to_dicts()):
        try:
            pts.append(float(r.get("points") or 0))
        except (TypeError, ValueError):
            continue
        for c in OFF:
            if r.get(c):
                rows.append(n)
                cols.append(idx[str(r[c])])
                data.append(1.0)
        for c in DEF:
            if r.get(c):
                rows.append(n)
                cols.append(idx[str(r[c])])
                data.append(-1.0)
    X = csr_matrix((data, (rows, cols)), shape=(len(pts), len(players)))
    y = np.array(pts) - np.mean(pts)
    counts = np.bincount(np.array(cols, dtype=int), minlength=len(players))
    return X, y, players, counts

def fit_ridge(X, y):
    model = RidgeCV(alphas=ALPHAS)
    model.fit(X, y)
    return model.coef_, model.alpha_

def compute_season_rapm(stints: pl.DataFrame, season: str,
                        min_poss: int = MIN_POSS) -> pl.DataFrame:
    if end_year_of(season) > end_year_of(completed_season_label()):
        raise ValueError(f"{season} is the live or a future season, never a prior")
    X, y, players, counts = build_matrix(stints)
    coef, _ = fit_ridge(X, y)
    try:
        from nba_api.stats.static import players as _pl

        names = {str(p["id"]): p["full_name"] for p in _pl.get_players()}
    except Exception:
        names = {}
    out = [{"player_id": p, "name": names.get(p, p),
            "rapm": round(float(coef[i]) * 100, 2),
            "possessions": int(counts[i])}
           for p, i in ({p: i for i, p in enumerate(players)}).items()
           if counts[i] >= min_poss]
    out.sort(key=lambda r: r["rapm"], reverse=True)
    return pl.DataFrame(out, schema=["player_id", "name", "rapm", "possessions"])

def fetch_stints(con, season: str) -> pl.DataFrame:
    return pl.from_arrow(con.execute(
        f"""SELECT {', '.join(OFF + DEF)}, points
        FROM silver_hist_possessions
        WHERE _season = ? AND garbage = 0""",
        [season],
    ).to_arrow_table())

def seed_season(season: str, min_poss: int = MIN_POSS) -> int:
    from shared import store
    from shared.sources.base import FetchMeta, FetchResult

    con = store.connect()
    try:
        stints = fetch_stints(con, season)
    finally:
        con.close()
    frame = compute_season_rapm(stints, season, min_poss)
    assert frame.height >= MIN_ROWS, f"prior season {season} too thin: {frame.height} rows"
    res = FetchResult(frame=frame, meta=FetchMeta(source="rapm-prior", season=season))
    return store.save_frame("silver_rapm_prior", res, entity=f"season:{season}")

def seeded_seasons() -> set[str]:
    from shared import store
    con = store.connect()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_rapm_prior" not in tables:
            return set()
        return {r[0] for r in con.execute(
            "SELECT DISTINCT _season FROM silver_rapm_prior").fetchall()}
    finally:
        con.close()

def main() -> None:
    args = argparse.ArgumentParser()
    args.add_argument("--end-years", type=int, nargs="*",
                      default=None)
    args.add_argument("--min-poss", type=int, default=MIN_POSS)
    args.add_argument("--force", action="store_true")
    args.add_argument("--self-check", action="store_true")
    ns = args.parse_args()
    if ns.self_check:
        _self_check()
        return
    end_years = ns.end_years if ns.end_years else prior_end_years()
    have = set() if ns.force else seeded_seasons()
    for end_year in end_years:
        season = season_label(end_year)
        if season in have:
            print(f"prior {season}: already seeded, skipping")
            continue
        n = seed_season(season, ns.min_poss)
        print(f"seeded prior {season}: {n} players")

def _self_check() -> None:
    star = {"points": 1.2, **{c: v for c, v in zip(
        OFF, ["1", "2", "3", "4", "5"])},
        **{c: v for c, v in zip(DEF, ["6", "7", "8", "9", "10"])}}
    weak = {"points": 0.8, **{c: v for c, v in zip(
        OFF, ["6", "7", "8", "9", "10"])},
        **{c: v for c, v in zip(DEF, ["1", "2", "3", "4", "5"])}}
    stints = pl.DataFrame([star] * 60 + [weak] * 60)
    frame = compute_season_rapm(stints, "2021-22", min_poss=10)
    by_id = {r["player_id"]: r["rapm"] for r in frame.to_dicts()}
    assert by_id["1"] > by_id["6"], "ridge must rank the high-efficiency side first"
    assert frame.height == 10
    print(f"self-check ok: {frame.height} players, star {by_id['1']} > weak {by_id['6']}")

if __name__ == "__main__":
    main()
