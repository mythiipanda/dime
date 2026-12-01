import sys
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

COLS = ("Player_ID, _season, _entity, Game_ID, GAME_DATE, MATCHUP, WL, MIN, FGM,"
        " FGA, FG3M, FG3A, FTM, FTA, OREB, DREB, REB, AST, STL, BLK, TOV, PF,"
        " PTS, PLUS_MINUS, FG_PCT, FG3_PCT")

def _make_con():
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_player_gamelogs ("
        "Player_ID INTEGER, _season VARCHAR, _entity VARCHAR, Game_ID VARCHAR,"
        " GAME_DATE VARCHAR, MATCHUP VARCHAR, WL VARCHAR, MIN DOUBLE, FGM DOUBLE,"
        " FGA DOUBLE, FG3M DOUBLE, FG3A DOUBLE, FTM DOUBLE, FTA DOUBLE,"
        " OREB DOUBLE, DREB DOUBLE, REB DOUBLE, AST DOUBLE, STL DOUBLE,"
        " BLK DOUBLE, TOV DOUBLE, PF DOUBLE, PTS DOUBLE, PLUS_MINUS DOUBLE,"
        " FG_PCT DOUBLE, FG3_PCT DOUBLE, FT_PCT DOUBLE)")
    rows = []
    for pid in (101, 102):
        for i, gid in enumerate(("0022500001", "0022500002", "0022500003")):
            rows.append((pid, "2025-26", "league", gid, f"Oct 2{i + 1}, 2025",
                         "LAL vs. DEN", "W", 30.0, 8.0, 15.0, 2.0, 5.0, 2.0, 2.0,
                         1.0, 4.0, 5.0, 6.0, 1.0, 1.0, 2.0, 3.0, 20.0, 5.0,
                         0.5, 0.4, 0.8))
        for i, gid in enumerate(("202510210LAL", "202510220LAL", "202510230LAL")):
            rows.append((pid, "2025-26", f"player:{pid}", gid, f"Oct 2{i + 1}, 2025",
                         "LAL vs. DEN", "W", 30.0, 8.0, 15.0, 2.0, 5.0, 2.0, 2.0,
                         1.0, 4.0, 5.0, 6.0, 1.0, 1.0, 2.0, 3.0, 20.0, 5.0,
                         0.5, 0.4, 0.8))
    con.executemany(
        "INSERT INTO silver_player_gamelogs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?"
        ",?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    return con


def _df_reader(con):
    def read(sql, params, tries=5):
        cur = con.execute(sql, params)
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, r)) for r in cur.fetchall()]
    return read


def test_comps_pool_no_mega_entity(monkeypatch):
    import shared.tools.player as player_pkg
    from shared.tools.player.comps import _pool_from_gamelogs

    con = _make_con()
    for pid in (101, 102):
        extra = []
        for i in range(4, 16):
            extra.append((pid, "2025-26", "league", f"00225000{i:02d}",
                          f"Nov {i}, 2025", "LAL vs. DEN", "W", 30.0, 8.0, 15.0,
                          2.0, 5.0, 2.0, 2.0, 1.0, 4.0, 5.0, 6.0, 1.0, 1.0, 2.0,
                          3.0, 20.0, 5.0, 0.5, 0.4, 0.8))
        con.executemany(
            "INSERT INTO silver_player_gamelogs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?"
            ",?,?,?,?,?,?,?,?,?,?,?,?,?)", extra)
    monkeypatch.setattr(player_pkg, "_read_df", _df_reader(con))
    try:
        pool = _pool_from_gamelogs("2025-26")
    finally:
        con.close()
    pids = sorted(p["pid"] for p in pool)
    assert pids == [101, 102], (
        "pool must be one entry per real player; entity-grouping collapses "
        f"canonical rows into one mega-player, got {pids}")
    for p in pool:
        assert p["feats"] is not None


def test_comparisons_gamelogs_player_id_scoping(monkeypatch):
    import shared.tools.player as player_pkg

    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_player_gamelogs ("
        "Player_ID INTEGER, _season VARCHAR, _entity VARCHAR, Game_ID VARCHAR,"
        " GAME_DATE VARCHAR, MIN DOUBLE, PTS DOUBLE)")
    con.execute(
        "INSERT INTO silver_player_gamelogs VALUES "
        "(101, '2026-27', 'league', '0022600001', 'Oct 21, 2026', 30.0, 20.0)")
    captured = {}

    def read(sql, params, tries=5):
        captured["sql"] = sql
        captured["params"] = list(params)
        cur = con.execute(sql, params)
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, r)) for r in cur.fetchall()]

    monkeypatch.setattr(player_pkg, "_read_df", read)
    rows = read(
        "SELECT * FROM silver_player_gamelogs WHERE "
        + player_pkg.player_gamelog_where(), ["2026-27", 101])
    con.close()
    assert len(rows) == 1, (
        "canonical 2026-27 rows are entity='league'; Player_ID scoping must find them")


def test_std_context_gp_fallback_uses_player_id(monkeypatch):
    import shared.tools.player as player_pkg
    from shared.tools.player import _helpers

    con = _make_con()
    monkeypatch.setattr(_helpers, "_read_df", _df_reader(con))
    rows = _helpers._read_df(
        "SELECT COUNT(DISTINCT Game_ID) AS n FROM silver_player_gamelogs WHERE "
        + player_pkg.player_gamelog_where(), ["2025-26", 101])
    con.close()
    assert rows[0]["n"] == 3, f"dual-sourced games must count once, got {rows[0]['n']}"


def test_leaders_aggregation_no_double_count():
    from shared.tools._core import canonical_gamelog_sql

    con = _make_con()
    try:
        total = con.execute(
            "SELECT SUM(PTS) FROM silver_player_gamelogs g WHERE g._season = '2025-26'"
            " AND " + canonical_gamelog_sql("g.Game_ID")).fetchone()[0]
    finally:
        con.close()
    assert total == 120.0, f"two players x 3 games x 20pts canonical-only, got {total}"
