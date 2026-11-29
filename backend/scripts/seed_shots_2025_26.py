import sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import os

from shared import store
from shared.sources import nba_stats
from shared.tools._core import current_season

SEASON = current_season() or "2026-27"
SLEEP = 0.6
MIN_SHOTS_PER_GAME_AVG = 100.0


def team_games() -> list[tuple[str, int]]:
    with store.connect() as con:
        rows = con.execute(
            'SELECT DISTINCT "Game_ID", "Team_ID" FROM silver_team_games '
            "WHERE _season = ? ORDER BY 1", [SEASON]).fetchall()
    return [(str(g).zfill(10), int(t)) for g, t in rows]


def seed_game_scoped() -> None:
    pairs = team_games()
    with store.connect() as con:
        have = {r[0] for r in con.execute(
            "SELECT DISTINCT _entity FROM silver_shots WHERE _season = ?",
            [SEASON]).fetchall()}
    todo = [(g, t) for g, t in pairs if f"game:{g}:{t}" not in have]
    print(f"team-games={len(pairs)} todo={len(todo)}", flush=True)
    failed: list[tuple[str, int]] = []

    def fetch_one(pair: tuple[str, int]) -> tuple[tuple[str, int], bool]:
        gid, tid = pair
        try:
            res = nba_stats.shot_chart(0, SEASON, team_id=tid, game_id=gid)
            if res.ok and res.frame.height > 0:
                store.save_frame("silver_shots", res, f"game:{gid}:{tid}")
                return pair, True
        except Exception as exc:
            print(f"ERR {gid}/{tid}: {exc}", flush=True)
        return pair, False

    workers = int(os.environ.get("DIME_SHOTS_WORKERS", "4"))
    done = 0
    if workers > 1 and len(todo) > 1:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for pair, ok in pool.map(fetch_one, todo):
                done += 1
                if not ok:
                    failed.append(pair)
                if done % 50 == 0:
                    print(f"{done}/{len(todo)} done, {len(failed)} failed", flush=True)
                time.sleep(SLEEP / workers)
    else:
        for pair in todo:
            done += 1
            _, ok = fetch_one(pair)
            if not ok:
                failed.append(pair)
            time.sleep(SLEEP)
    for pair in list(failed):
        time.sleep(2)
        _, ok = fetch_one(pair)
        if ok:
            failed.remove(pair)
    print(f"seeded={done - len(failed)} failed={len(failed)}", flush=True)


def migrate_player_rows() -> None:
    with store.connect() as con:
        n = con.execute(
            "SELECT COUNT(*) FROM silver_shots WHERE _season = ? AND _entity LIKE 'player:%'",
            [SEASON]).fetchone()[0]
        if n:
            con.execute(
                "DELETE FROM silver_shots WHERE _season = ? AND _entity LIKE 'player:%'",
                [SEASON])
            print(f"migration dropped {n} incomplete player-scoped rows", flush=True)


def dedupe_and_guard() -> None:
    with store.connect() as con:
        dupes = con.execute(
            "SELECT COUNT(*) - COUNT(DISTINCT (GAME_ID, GAME_EVENT_ID)) "
            "FROM silver_shots").fetchone()[0]
        if dupes:
            con.execute(
                "DELETE FROM silver_shots WHERE rowid NOT IN ("
                "SELECT MIN(rowid) FROM silver_shots "
                "GROUP BY GAME_ID, GAME_EVENT_ID)")
            print(f"dedupe removed {dupes} duplicate shot rows", flush=True)
        row = con.execute(
            "SELECT COUNT(*), COUNT(DISTINCT GAME_ID) FROM silver_shots WHERE _season = ?",
            [SEASON]).fetchone()
        n, games = row[0], row[1]
        avg = n / games if games else 0.0
        p = con.execute(
            "SELECT COUNT(DISTINCT _entity) FROM silver_shots WHERE _season = ?",
            [SEASON]).fetchone()[0]
    print(f"DONE rows={n} games={games} avg_per_game={avg:.1f} entities={p}", flush=True)
    if games and avg < MIN_SHOTS_PER_GAME_AVG:
        raise SystemExit(
            f"guard: silver_shots {SEASON} averages {avg:.1f} shots/game across {games} games "
            f"(expect {MIN_SHOTS_PER_GAME_AVG:.0f}+); refusing to leave an under-seeded table")


def main() -> None:
    seed_game_scoped()
    migrate_player_rows()
    dedupe_and_guard()


if __name__ == "__main__":
    main()
