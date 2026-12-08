import os
import sys
from pathlib import Path

import duckdb

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
SEASON = "2024-25"
TEAM_COUNT = 30


def rows():
    teams = [(1610612700 + index, f"T{index:02d}") for index in range(TEAM_COUNT)]
    output = []
    for game_index in range(TEAM_COUNT // 2):
        home = teams[game_index * 2]
        away = teams[game_index * 2 + 1]
        game_id = f"proof-{game_index:02d}"
        for side, (team_id, abbreviation), opponent, won in (
                ("home", home, away, True), ("away", away, home, False)):
            output.append((
                team_id,
                game_id,
                SEASON,
                36 + game_index % 5,
                9 + game_index % 3,
                78 + game_index % 7,
                20 + game_index % 4,
                11 + game_index % 3,
                9 + game_index % 2,
                31 + game_index % 4,
                240.0,
                104 + game_index % 9 + (4 if won else 0),
                "W" if won else "L",
                f"{abbreviation} {'vs.' if side == 'home' else '@'} {opponent[1]}",
            ))
    return output


def build(path):
    if path.exists():
        if "--replace" not in sys.argv:
            raise SystemExit(f"refusing to replace existing warehouse at {path}; pass --replace for a disposable proof warehouse")
        path.unlink()
    path.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(path))
    try:
        con.execute("CREATE TABLE silver_team_games (Team_ID BIGINT, Game_ID VARCHAR, _season VARCHAR, FGM DOUBLE, FG3M DOUBLE, FGA DOUBLE, FTA DOUBLE, TOV DOUBLE, OREB DOUBLE, DREB DOUBLE, MIN DOUBLE, PTS DOUBLE, WL VARCHAR, MATCHUP VARCHAR)")
        con.executemany("INSERT INTO silver_team_games VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows())
        con.execute("CREATE TABLE silver_team_ratings (team_id BIGINT, _season VARCHAR, off_rating DOUBLE, def_rating DOUBLE, net_rating DOUBLE)")
        con.executemany("INSERT INTO silver_team_ratings VALUES (?, ?, ?, ?, ?)",
                        [(1610612700 + index, SEASON, 110.0 + index % 7, 108.0 + index % 5, 2.0 - index % 4) for index in range(TEAM_COUNT)])
        con.execute("CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, source VARCHAR, fetched_at VARCHAR, rows INTEGER)")
        con.execute("INSERT INTO fetch_log VALUES (?, ?, ?, ?, ?, ?)",
                    ["silver_team_ratings", SEASON, "teamratings:overall", "proof-fixture", "proof", TEAM_COUNT])
        count = con.execute("SELECT COUNT(*) FROM silver_team_games WHERE _season = ?", [SEASON]).fetchone()[0]
    finally:
        con.close()
    if count != TEAM_COUNT:
        raise SystemExit(f"proof warehouse row count {count}, expected {TEAM_COUNT}")
    print(f"runtime proof warehouse: {count} synthetic team-game rows for {SEASON}")


def main():
    build(Path(os.environ.get("DIME_WAREHOUSE", str(ROOT / "backend" / "data" / "warehouse.duckdb"))))


if __name__ == "__main__":
    main()
