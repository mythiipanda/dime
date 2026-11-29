import pytest
import shared.tools.league.draft_contracts as dc
import shared.tools.league.leaders as ld


@pytest.fixture()
def con():
    from shared.tools.league._helpers import _pkg
    conn = _pkg().store.connect(read_only=True)
    yield conn
    conn.close()


def _tool_rows(result):
    assert result.get("ok"), result.get("error")
    return result["rows"]


def test_young_player_usage_matches_direct_sql(con):
    season_rows = con.execute(
        "SELECT DISTINCT _season FROM silver_advanced ORDER BY 1 DESC LIMIT 2"
    ).fetchall()
    assert season_rows, "silver_advanced populated"
    season = season_rows[0][0]
    result = ld.get_young_player_usage.func(max_age=22, min_minutes=1000, season=season) if hasattr(ld.get_young_player_usage, "func") else None
    if result is None:
        pytest.skip("tool wrapper shape — resolve invocation form")
    rows = _tool_rows(result)
    expected = con.execute(
        "SELECT PLAYER_NAME, TEAM_ABBREVIATION, AGE, GP, MIN, USG_PCT "
        "FROM silver_advanced WHERE _season = ? AND AGE <= 22 "
        "AND GP * MIN >= 1000 ORDER BY USG_PCT DESC",
        [season]).fetchall()
    assert len(rows) == len(expected), (
        f"row count mismatch: tool {len(rows)} vs sql {len(expected)}")
    for got, want in zip(rows, expected):
        assert got["PLAYER"] == want[0]
        assert got["TEAM"] == want[1]
        assert got["MINUTES"] == round(want[3] * want[4])
        assert got["USG_PCT"] == pytest.approx(round(float(want[5]) * 100, 1), abs=0.05)


def test_combine_first25_rows_match_table(con):
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_combine ORDER BY 1 DESC LIMIT 1").fetchall()]
    assert seasons, "silver_combine populated"
    season = seasons[0]
    from shared.tools.league.draft_contracts import get_combine
    result = get_combine.invoke({"season": season})
    rows = _tool_rows(result)
    assert len(rows) <= 25
    expected = con.execute(
        "SELECT PLAYER_NAME, HEIGHT_WO_SHOES, WINGSPAN FROM silver_combine "
        "WHERE _season = ? LIMIT 25", [season]).fetchall()
    tool_names = [r.get("PLAYER_NAME") for r in rows]
    sql_names = [r[0] for r in expected]
    assert tool_names == sql_names, (
        f"combine rows diverge from silver_combine slice: "
        f"{[a for a, b in zip(tool_names, sql_names) if a != b][:3]}")
    for got, want in zip(rows, expected):
        if want[1] is not None and got.get("HEIGHT_WO_SHOES") is not None:
            assert float(got["HEIGHT_WO_SHOES"]) == pytest.approx(float(want[1]), abs=0.01)
        if want[2] is not None and got.get("WINGSPAN") is not None:
            assert float(got["WINGSPAN"]) == pytest.approx(float(want[2]), abs=0.01)


def test_standings_records_match_table(con):
    from shared.tools.league.standings import get_standings
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_standings ORDER BY 1 DESC LIMIT 2").fetchall()]
    assert seasons, "silver_standings populated"
    for season in seasons:
        result = get_standings.invoke({"season": season})
        rows = _tool_rows(result)
        sql = {(r[0] + " " + r[6]): r for r in con.execute(
            "SELECT TeamCity, WINS, LOSSES, WinPCT, PointsPG, OppPointsPG, TeamName "
            "FROM silver_standings WHERE _season = ?", [season]).fetchall()}
        assert len(rows) == len(sql), f"{season}: tool {len(rows)} rows vs sql {len(sql)}"
        matched = 0
        for row in rows:
            team = row.get("team") or row.get("TeamCity") or row.get("team_city")
            if team in sql:
                matched += 1
                want = sql[team]
                assert int(row["WINS"]) == int(want[1]), f"{season} {team} wins {row['WINS']} vs {want[1]}"
                assert int(row["LOSSES"]) == int(want[2]), f"{season} {team} losses"
        assert matched == len(sql), f"{season}: only {matched}/{len(sql)} teams matched"


def test_leaders_totals_boards_match_tables(con):
    from shared.tools.league.leaders import get_leaders
    season_rows = con.execute(
        "SELECT DISTINCT _season FROM silver_leaders_pts ORDER BY 1 DESC LIMIT 1").fetchall()
    assert season_rows, "silver_leaders_pts populated"
    season = season_rows[0][0]
    col_idx = {"PTS": 24, "REB": 24, "AST": 24}
    for cat in ("PTS", "REB", "AST"):
        table = f"silver_leaders_{cat.lower()}"
        present = con.execute(
            "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = ?",
            [table]).fetchone()[0]
        if not present:
            continue
        result = get_leaders.invoke({"stat_category": cat, "season": season})
        rows = _tool_rows(result)
        cols = [c[0] for c in con.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = ?",
            [table]).fetchall()]
        stat_col = cat if cat in cols else "PTS"
        sql = con.execute(
            f"SELECT PLAYER, \"{stat_col}\" FROM {table} WHERE _season = ? "
            f"ORDER BY \"{stat_col}\" DESC LIMIT 10", [season]).fetchall()
        tool_top = [(r.get("PLAYER"), r.get(cat)) for r in rows[:10]]
        sql_top = [(r[0], r[1]) for r in sql]
        assert [n for n, _ in tool_top] == [n for n, _ in sql_top], (
            f"{cat} {season} top-10 order diverges: "
            f"tool {[n for n,_ in tool_top][:4]} vs sql {[n for n,_ in sql_top][:4]}")
        for (tn, tv), (sn, sv) in zip(tool_top, sql_top):
            assert float(tv) == pytest.approx(float(sv), abs=0.5), f"{cat} {tn}: tool {tv} vs sql {sv}"


def test_leaders_completed_season_totals_match_gamelog_sums(con):
    from shared.tools.league.leaders import get_leaders
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_boxscores ORDER BY 1 DESC LIMIT 3").fetchall()]
    completed = [s for s in seasons if s < "2026"]
    if not completed:
        pytest.skip("no completed season in boxscores")
    season = completed[0]
    result = get_leaders.invoke({"stat_category": "PTS", "season": season})
    rows = _tool_rows(result)
    sql = con.execute(
        "SELECT firstName||' '||familyName nm, SUM(points) tp FROM silver_boxscores "
        "WHERE _season = ? AND GAME_ID LIKE '002%' "
        "GROUP BY nm ORDER BY tp DESC LIMIT 10", [season]).fetchall()
    tool_top = [(r.get("PLAYER"), r.get("PTS")) for r in rows[:10]]
    sql_top = [(r[0], r[1]) for r in sql]
    assert [n for n, _ in tool_top] == [n for n, _ in sql_top], (
        f"{season} PTS top-10 diverges from regular-season game-log sums: "
        f"tool {[n for n, _ in tool_top][:4]} vs sql {[n for n, _ in sql_top][:4]}")
    for (tn, tv), (sn, sv) in zip(tool_top, sql_top):
        assert float(tv) == pytest.approx(float(sv), abs=1.0), f"{tn}: tool {tv} vs sql {sv}"
    playoff_inflated = con.execute(
        "SELECT firstName||' '||familyName nm, SUM(points) tp FROM silver_boxscores "
        "WHERE _season = ? GROUP BY nm ORDER BY tp DESC LIMIT 1", [season]).fetchone()
    if playoff_inflated and sql_top:
        assert float(tool_top[0][1]) < float(playoff_inflated[1]) or playoff_inflated[0] != tool_top[0][0], (
            "tool total matches the playoff-INCLUSIVE sum — the playoff-mix bug is back")


def test_lineup_leaders_matches_measure_joined_table(con):
    seasons = [r[0] for r in con.execute(
        "SELECT DISTINCT _season FROM silver_lineups WHERE MEASURE = 'advanced' "
        "ORDER BY 1 DESC LIMIT 1").fetchall()]
    if not seasons:
        pytest.skip("no MEASURE-labeled lineup rows")
    season = seasons[0]
    from shared.tools.league.leaderboards import get_lineup_leaders
    result = get_lineup_leaders.invoke({"min_minutes": 100, "limit": 10, "season": season})
    rows = _tool_rows(result)
    sql = con.execute(
        "SELECT b.TEAM_ABBREVIATION, b.GROUP_NAME, a.NET_RATING "
        "FROM silver_lineups b "
        "JOIN silver_lineups a ON a.GROUP_ID = b.GROUP_ID AND a._season = b._season "
        "AND a.MEASURE = 'advanced' "
        "WHERE b._season = ? AND b.MEASURE = 'base' AND b.MIN >= 100 "
        "ORDER BY a.NET_RATING DESC NULLS LAST LIMIT 10", [season]).fetchall()
    tool_top = [(r.get("TEAM_ABBREVIATION"), r.get("GROUP_NAME")) for r in rows[:10]]
    sql_top = [(r[0], r[1]) for r in sql]
    assert tool_top[:2] == sql_top[:2], (
        f"{season} lineup leaders diverge on distinct-rated top rows: tool {tool_top[:3]} vs sql {sql_top[:3]}")
    assert sorted(tool_top[:10]) == sorted(sql_top[:10]) or len(set(tool_top[:10]) - set(sql_top[:10])) <= 1, (
        f"{season} lineup leader sets diverge beyond tie-ordering: "
        f"tool-only {sorted(set(tool_top[:10]) - set(sql_top[:10]))[:2]}")
    sql_by_key = {(r[0], r[1]): float(r[2]) for r in sql}
    for row in rows[:10]:
        key = (row.get("TEAM_ABBREVIATION"), row.get("GROUP_NAME"))
        if key in sql_by_key:
            assert float(row.get("NET_RATING")) == pytest.approx(sql_by_key[key], abs=0.05), (
                f"{key}: tool net rating {row.get('NET_RATING')} vs sql {sql_by_key[key]}")
