import argparse
import os
import sys
import time
import urllib.request
from pathlib import Path

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from shared import store
from shared.sources.base import FetchMeta, FetchResult

SDV = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download"
SRC_TGL = "sportsdataverse:nba_stats_team_game_logs"
SRC_PGL = "sportsdataverse:nba_stats_player_game_logs"
SRC_PSS = "sportsdataverse:nba_stats_player_season_stats"
LEADER_CATS = ["PTS", "REB", "AST", "STL", "BLK", "DREB", "FG_PCT", "FTA", "FT_PCT"]
SRC_SHOTS = "sportsdataverse:nba_stats_shots"
HISTORY_DIR = Path(__file__).resolve().parent.parent / "data" / "history"
ONOFF_MIN_MINUTES = 300
ONOFF_MAX_PLAYERS = 320
LIVE_SLEEP_S = 1.5

TEAM_GAME_SELECT = """
SELECT
  team_id AS "Team_ID",
  game_id AS "Game_ID",
  UPPER(STRFTIME(CAST(game_date AS DATE), '%b %d, %Y')) AS "GAME_DATE",
  matchup AS "MATCHUP",
  wl AS "WL",
  SUM(CASE WHEN wl = 'W' THEN 1 ELSE 0 END) OVER
    (PARTITION BY team_id ORDER BY game_date, game_id
     ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "W",
  SUM(CASE WHEN wl = 'L' THEN 1 ELSE 0 END) OVER
    (PARTITION BY team_id ORDER BY game_date, game_id
     ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "L",
  CAST(SUM(CASE WHEN wl = 'W' THEN 1 ELSE 0 END) OVER
    (PARTITION BY team_id ORDER BY game_date, game_id
     ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS DOUBLE) /
    CAST(ROW_NUMBER() OVER
    (PARTITION BY team_id ORDER BY game_date, game_id) AS DOUBLE) AS "W_PCT",
  min AS "MIN", fgm AS "FGM", fga AS "FGA", fg_pct AS "FG_PCT",
  fg3m AS "FG3M", fg3a AS "FG3A", fg3_pct AS "FG3_PCT",
  ftm AS "FTM", fta AS "FTA", ft_pct AS "FT_PCT",
  oreb AS "OREB", dreb AS "DREB", reb AS "REB", ast AS "AST",
  stl AS "STL", blk AS "BLK", tov AS "TOV", pf AS "PF", pts AS "PTS"
FROM silver_hist_gamelogs
WHERE season = ? AND season_type = 'regular-season'
"""


def end_year(season: str) -> int:
    year, _, tail = str(season).partition("-")
    if len(year) != 4 or not (year.isascii() and year.isdigit()) or len(tail) != 2 \
            or not (tail.isascii() and tail.isdigit()) or int(tail) != (int(year) + 1) % 100:
        raise ValueError(f"season must read YYYY-YY, got {season!r}")
    return int(year) + 1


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


def save(table: str, frame: pl.DataFrame, source: str, season: str,
         entity: str, dry_run: bool) -> int:
    if dry_run:
        print(f"{table}: {frame.height} rows (dry-run)")
        return 0
    res = FetchResult(frame=frame, meta=FetchMeta(source=source, season=season))
    n = store.save_frame(table, res, entity=entity, replace_season=True)
    print(f"{table}: {n} rows")
    return n


def load_hist_gamelogs(season: str, dry_run: bool) -> int:
    y = end_year(season)
    df = pl.read_parquet(f"{SDV}/nba_stats_team_game_logs/team_game_logs_{y}.parquet")
    df = df.filter(pl.col("season_type").is_in(["regular-season", "playoffs"]))
    df = df.with_columns(pl.lit(y).alias("season"))
    return save("silver_hist_gamelogs", df, SRC_TGL, season,
                f"season:{season}", dry_run)


def load_player_gamelogs(season: str, dry_run: bool) -> int:
    y = end_year(season)
    df = pl.read_parquet(f"{SDV}/nba_stats_player_game_logs/player_game_logs_{y}.parquet")
    df = df.filter(pl.col("season_type") == "regular-season")
    import datetime as _dt

    def fmt(d):
        try:
            return _dt.date.fromisoformat(str(d)).strftime("%b %-d, %Y")
        except (TypeError, ValueError):
            return str(d)

    out = pl.DataFrame({
        "SEASON_ID": df["season_id"],
        "Player_ID": df["player_id"],
        "Game_ID": df["game_id"],
        "GAME_DATE": [fmt(d) for d in df["game_date"].to_list()],
        "MATCHUP": df["matchup"],
        "WL": df["wl"],
        "MIN": df["min"],
        "FGM": df["fgm"], "FGA": df["fga"], "FG_PCT": df["fg_pct"],
        "FG3M": df["fg3m"], "FG3A": df["fg3a"], "FG3_PCT": df["fg3_pct"],
        "FTM": df["ftm"], "FTA": df["fta"], "FT_PCT": df["ft_pct"],
        "OREB": df["oreb"], "DREB": df["dreb"], "REB": df["reb"],
        "AST": df["ast"], "STL": df["stl"], "BLK": df["blk"],
        "TOV": df["tov"], "PF": df["pf"], "PTS": df["pts"],
        "PLUS_MINUS": df["plus_minus"] if "plus_minus" in df.columns
            else [None] * df.height,
        "VIDEO_AVAILABLE": [1] * df.height,
    })
    return save("silver_player_gamelogs", out, SRC_PGL, season,
                "league", dry_run)


def build_team_games(season: str, dry_run: bool) -> int:
    con = store.connect()
    try:
        df = con.execute(TEAM_GAME_SELECT + " ORDER BY 1, 2",
                         [end_year(season)]).pl()
    finally:
        con.close()
    if dry_run:
        print(f"silver_team_games: {df.height} rows (dry-run)")
        return 0
    con = store.connect(read_only=False)
    try:
        with store.write_guard():
            present = {r[0] for r in con.execute(
                "SELECT table_name FROM information_schema.tables").fetchall()}
            if "silver_team_games" in present:
                con.execute(
                    "DELETE FROM silver_team_games WHERE _season = ? "
                    "AND _entity = 'league'", [season])
            if "fetch_log" in present:
                con.execute(
                    "DELETE FROM fetch_log WHERE dataset = 'silver_team_games' "
                    "AND season = ? AND entity = 'league'", [season])
    finally:
        con.close()
    total = 0
    team_ids = sorted({int(t) for t in df["Team_ID"].to_list() if t is not None})
    for team_id in team_ids:
        slice_df = df.filter(pl.col("Team_ID") == team_id)
        res = FetchResult(frame=slice_df,
                          meta=FetchMeta(source=SRC_TGL, season=season))
        total += store.save_frame("silver_team_games", res,
                                  entity=f"team:{team_id}")
    print(f"silver_team_games: {total} rows")
    return total


def _true_shooting_pct() -> pl.Expr:
    pts = pl.col("pts").cast(pl.Float64).sum()
    fga = pl.col("fga").cast(pl.Float64).sum()
    fta = pl.col("fta").cast(pl.Float64).sum()
    denominator = 2 * (fga + 0.44 * fta)
    value = pts / denominator
    valid = (denominator > 0) & value.is_finite()
    return (pl.when(valid).then(value).otherwise(None)
            .round(3).cast(pl.Float64).alias("TS_PCT"))


def _ensure_player_season_ts_pct_numeric() -> None:
    con = store.connect(read_only=False)
    try:
        with store.write_guard():
            tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
            if "silver_player_season" not in tables:
                return
            rows = con.execute(
                "PRAGMA table_info(silver_player_season)").fetchall()
            types = {str(r[1]).upper(): str(r[2]).upper() for r in rows}
            dtype = types.get("TS_PCT")
            if dtype in (None, "DOUBLE"):
                return
            if dtype != "VARCHAR":
                raise TypeError(
                    "silver_player_season.TS_PCT must be VARCHAR or DOUBLE "
                    f"before repair, got {dtype}")
            con.execute(
                'ALTER TABLE silver_player_season ALTER COLUMN "TS_PCT" '
                'TYPE DOUBLE USING CASE '
                'WHEN "TS_PCT" IS NULL THEN NULL '
                'WHEN lower(trim("TS_PCT")) IN '
                "('nan', '-nan', '+nan', 'inf', '+inf', '-inf', "
                "'infinity', '+infinity', '-infinity') THEN NULL "
                'ELSE CAST("TS_PCT" AS DOUBLE) END')
    finally:
        con.close()


def load_player_season(season: str, dry_run: bool) -> int:
    y = end_year(season)
    pss = pl.read_parquet(f"{SDV}/nba_stats_player_season_stats/"
                          f"player_season_stats_{y}.parquet")
    pss = pss.filter(pl.col("season_type") == "regular-season")
    ages = {r[0]: r[1] for r in pss.select(
        ["player_id", "age"]).iter_rows()}
    pgl = pl.read_parquet(f"{SDV}/nba_stats_player_game_logs/"
                          f"player_game_logs_{y}.parquet")
    pgl = pgl.filter(pl.col("season_type") == "regular-season")
    agg = pgl.group_by("player_id").agg([
        pl.col("player_name").first().alias("PLAYER"),
        pl.col("team_abbreviation").last().alias("TEAM"),
        pl.len().alias("GP"),
        pl.col("min").mean().round(1).alias("MPG"),
        pl.col("pts").mean().round(1).alias("PPG"),
        pl.col("reb").mean().round(1).alias("RPG"),
        pl.col("ast").mean().round(1).alias("APG"),
        pl.col("stl").mean().round(1).alias("SPG"),
        pl.col("blk").mean().round(1).alias("BPG"),
        (pl.col("fgm").sum() / pl.col("fga").sum()).round(3)
            .alias("FG_PCT"),
        (pl.col("fg3m").sum() / pl.col("fg3a").sum()).round(3)
            .alias("FG3_PCT"),
        (pl.col("ftm").sum() / pl.col("fta").sum()).round(3)
            .alias("FT_PCT"),
        _true_shooting_pct(),
    ])
    out = pl.DataFrame({
        "PLAYER_ID": agg["player_id"],
        "PLAYER": agg["PLAYER"],
        "TEAM": agg["TEAM"],
        "AGE": [ages.get(p) for p in agg["player_id"].to_list()],
        "GP": agg["GP"],
        "GS": [None] * agg.height,
        "MPG": agg["MPG"], "PPG": agg["PPG"], "RPG": agg["RPG"],
        "APG": agg["APG"], "SPG": agg["SPG"], "BPG": agg["BPG"],
        "FG_PCT": agg["FG_PCT"], "FG3_PCT": agg["FG3_PCT"],
        "FT_PCT": agg["FT_PCT"], "TS_PCT": agg["TS_PCT"],
    }).sort("PPG", descending=True)
    if not dry_run:
        _ensure_player_season_ts_pct_numeric()
    return save("silver_player_season", out, SRC_PSS, season,
                "league", dry_run)


def with_team_tricode(frame: "pl.DataFrame") -> "pl.DataFrame":
    from shared.tools._core import _STATIC_TEAMS
    tricode_by_id = {team_id: abbr for abbr, _full, team_id in _STATIC_TEAMS}
    return frame.with_columns(
        pl.col("TeamID").map_elements(
            lambda tid: tricode_by_id.get(int(tid)), return_dtype=pl.String
        ).alias("team_tricode")
    )


def load_standings(season: str, dry_run: bool) -> int:
    from shared.sources import nba_stats
    res = nba_stats.standings(season)
    if not res.ok or res.frame.height == 0:
        print("standings fetch failed:", res.error)
        return 0
    res.frame = with_team_tricode(res.frame)
    if dry_run:
        print(f"silver_standings: {res.frame.height} rows (dry-run)")
        return 0
    n = store.save_frame("silver_standings", res, replace_season=True)
    print(f"silver_standings: {n} rows")
    return n


def load_leaders(season: str, dry_run: bool) -> int:
    from shared.sources import nba_stats
    total = 0
    for cat in LEADER_CATS:
        res = nba_stats.leaders(cat, season)
        if not res.ok or res.frame.height == 0:
            print(f"leaders {cat} fetch failed:", res.error)
            continue
        table = f"silver_leaders_{cat.lower()}"
        if dry_run:
            print(f"{table}: {res.frame.height} rows (dry-run)")
            continue
        n = store.save_frame(table, res, replace_season=True)
        print(f"{table}: {n} rows")
        total += n
    return total


def load_hist_shots(season: str, dry_run: bool) -> int:
    y = end_year(season)
    url = f"{SDV}/nba_stats_shots/shots_{y}.csv"
    dest = HISTORY_DIR / f"shots_{y}.csv"
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    req = urllib.request.Request(url, headers={"User-Agent": "dime-seed/1.0"})
    with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.replace(dest)
    df = pl.read_csv(dest)
    if "season" not in df.columns:
        df = df.with_columns(pl.lit(y).alias("season"))
    from scripts.seed_sportsdataverse import with_zone_labels
    df = with_zone_labels(df)
    from scripts.hist_shot_geometry import patch_zero_distances
    df = patch_zero_distances(df)
    return save("silver_hist_shots", df, SRC_SHOTS, season,
                f"season:{season}", dry_run)


def load_lineups(season: str, dry_run: bool, workers: int = 2) -> int:
    from concurrent.futures import ThreadPoolExecutor
    from shared.sources import nba_stats
    try:
        from nba_api.stats.static import teams as _teams
        all_teams = [(t["id"], t["abbreviation"]) for t in _teams.get_teams()]
    except Exception:
        all_teams = []

    def fetch_team(tid, abbrev):
        frames = []
        for measure, kw in (("base", {}), ("advanced", {"measure_type_detailed": "Advanced"})):
            time.sleep(LIVE_SLEEP_S)
            try:
                res = nba_stats.lineups(tid, season, **kw)
            except Exception:
                print(f"lineups {abbrev} {measure}: fetch failed")
                continue
            if not res.ok or res.frame.height == 0:
                print(f"lineups {abbrev} {measure}: fetch failed")
                continue
            frames.append(res.frame.with_columns(pl.lit(measure).alias("MEASURE")))
        return tid, abbrev, frames

    total = 0
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        for tid, abbrev, frames in pool.map(lambda t: fetch_team(*t), all_teams):
            if not frames:
                continue
            frame = pl.concat(frames, how="diagonal_relaxed")
            if dry_run:
                print(f"silver_lineups {abbrev}: {frame.height} rows (dry-run)")
                continue
            res = FetchResult(frame=frame, meta=FetchMeta(source=nba_stats.SOURCE, season=season))
            n = store.save_frame("silver_lineups", res, entity=f"team:{tid}")
            print(f"silver_lineups {abbrev}: {n} rows")
            total += n
    return total


def load_on_off(season: str, dry_run: bool) -> int:
    from shared.sources import pbpstats
    con = store.connect(read_only=True)
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "silver_leaders_pts" not in tables:
            print("on/off pool: silver_leaders_pts missing")
            return 0
        players = con.execute(
            "SELECT PLAYER_ID, PLAYER, TEAM_ID FROM silver_leaders_pts "
            "WHERE _season = ? AND MIN >= ? ORDER BY MIN DESC LIMIT ?",
            [season, ONOFF_MIN_MINUTES, ONOFF_MAX_PLAYERS]).fetchall()
    finally:
        con.close()
    print(f"on/off pool: {len(players)} rotation players")

    def fetch_player(pid, tid):
        time.sleep(LIVE_SLEEP_S)
        try:
            res = pbpstats.on_off(int(pid), int(tid), season)
            ok = res is not None and res.ok and res.frame.height > 0
        except Exception:
            ok = False
        return pid, res if ok else None

    from concurrent.futures import ThreadPoolExecutor
    total = seeded = 0
    todo = [(int(pid), int(tid)) for pid, name, tid in players if tid]
    names = {int(pid): name for pid, name, tid in players}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for pid, res in pool.map(lambda t: fetch_player(*t), todo):
            if res is None:
                print(f"on/off {names.get(pid, pid)}: fetch failed")
                continue
            seeded += 1
            if dry_run:
                continue
            total += store.save_frame("silver_on_off", res,
                                      entity=f"player:{pid}")
    print(f"silver_on_off: {total} rows across {seeded} players")
    return total


def load_team_ratings(season: str, dry_run: bool) -> int:
    from shared.sources import nba_stats
    res = nba_stats.team_ratings(season)
    if not res.ok or res.frame.height == 0:
        print("team ratings fetch failed:", res.error)
        return 0
    if dry_run:
        print(f"silver_team_ratings: {res.frame.height} rows (dry-run)")
        return 0
    n = store.save_frame("silver_team_ratings", res, replace_season=True)
    print(f"silver_team_ratings: {n} rows")
    return n


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch-db", default="")
    parser.add_argument("--season", default="2026-27")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--skip-live", action="store_true",
                        help="only load sportsdataverse bulk tables")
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
        total += load_hist_gamelogs(args.season, args.dry_run)
        total += load_player_gamelogs(args.season, args.dry_run)
        total += build_team_games(args.season, args.dry_run)
        total += load_player_season(args.season, args.dry_run)
        total += load_hist_shots(args.season, args.dry_run)
        if not args.skip_live:
            total += load_standings(args.season, args.dry_run)
            total += load_leaders(args.season, args.dry_run)
            total += load_lineups(args.season, args.dry_run)
            total += load_on_off(args.season, args.dry_run)
            total += load_team_ratings(args.season, args.dry_run)
    finally:
        store.DB_PATH = old_db
        store.LOCK_PATH = old_lock
        store.warehouse_tables_cache_clear()
        store.warehouse_pool_clear()
    print(f"current-season rows loaded: {total}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
