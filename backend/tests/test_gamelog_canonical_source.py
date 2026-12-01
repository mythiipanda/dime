import re
import duckdb

from shared.tools._core import canonical_gamelog_sql


def _make_con():
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_player_gamelogs ("
        "Player_ID INTEGER, _season VARCHAR, _entity VARCHAR, Game_ID VARCHAR,"
        " GAME_DATE VARCHAR, MATCHUP VARCHAR, WL VARCHAR, MIN DOUBLE, FGM DOUBLE,"
        " FGA DOUBLE, FG3M DOUBLE, FG3A DOUBLE, FTM DOUBLE, FTA DOUBLE,"
        " OREB DOUBLE, DREB DOUBLE, REB DOUBLE, AST DOUBLE, STL DOUBLE,"
        " BLK DOUBLE, TOV DOUBLE, PF DOUBLE, PTS DOUBLE, PLUS_MINUS DOUBLE,"
        " FG_PCT DOUBLE, FG3_PCT DOUBLE)")
    rows = []
    for i, (gid, pts) in enumerate((
            ("0022500001", 20), ("0022500002", 25), ("0022500003", 30),
            ("202510210LAL", 20), ("202510220LAL", 25), ("202510230LAL", 30))):
        rows.append((101, "2025-26", "player:101", gid, f"Oct 2{i % 3 + 1}, 2025",
                     "LAL vs. DEN", "W", 30.0, 8.0, 15.0, 2.0, 5.0, 2.0, 2.0,
                     1.0, 4.0, 5.0, 6.0, 1.0, 1.0, 2.0, 3.0, float(pts), 5.0,
                     0.5, 0.4))
    con.executemany(
        "INSERT INTO silver_player_gamelogs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?"
        ",?,?,?,?,?,?,?,?,?,?,?,?)", rows)
    return con


class _NoClose:
    def __init__(self, con):
        self.con = con
        self.queries = []

    def execute(self, query, params=None):
        self.queries.append(str(query))
        return self.con.execute(query, params) if params else self.con.execute(query)

    def close(self):
        pass


def test_predicate_selects_nba_api_format_only():
    con = _make_con()
    try:
        n = con.execute(
            "SELECT COUNT(*) FROM silver_player_gamelogs WHERE "
            + canonical_gamelog_sql()).fetchone()[0]
        total = con.execute("SELECT COUNT(*) FROM silver_player_gamelogs").fetchone()[0]
    finally:
        con.close()
    assert total == 6
    assert n == 3


def test_gapfill_keeps_bbref_only_games():
    con = _make_con()
    try:
        con.execute(
            "INSERT INTO silver_player_gamelogs VALUES (101, '2025-26',"
            " 'player:101', '202510250LAL', 'Oct 25, 2025', 'LAL at DEN', 'W',"
            " 30.0, 8.0, 15.0, 2.0, 5.0, 2.0, 2.0, 1.0, 4.0, 5.0, 6.0, 1.0,"
            " 1.0, 2.0, 3.0, 33.0, 5.0, 0.5, 0.4)")
        rows = con.execute(
            "SELECT Game_ID, PTS FROM silver_player_gamelogs WHERE "
            + canonical_gamelog_sql() + " ORDER BY Game_ID").fetchall()
    finally:
        con.close()
    ids = [r[0] for r in rows]
    assert ids.count("202510210LAL") == 0, "overlapped bbref rows must dedupe away"
    assert "202510250LAL" in ids, "bbref-only games must survive as gap-fill"
    assert len(rows) == 4


def test_load_games_dedupes_dual_source_season(monkeypatch):
    from shared.tools import gamelog
    from shared.tools.league import _helpers

    inner = _NoClose(_make_con())
    monkeypatch.setattr(gamelog.store, "connect", lambda **_: inner)
    monkeypatch.setattr(_helpers, "_warehouse_tables",
                        lambda con: {"silver_player_gamelogs"})
    monkeypatch.setattr(gamelog, "_warehouse_tables",
                        lambda con: {"silver_player_gamelogs"})
    games = gamelog._load_games("silver_player_gamelogs", "2025-26", pid=101)
    assert len(games) == 3, f"dual-sourced season must load each game once, got {len(games)}"
    assert all(str(g["game_id"]).startswith("002") for g in games)
    assert sum(g["pts"] for g in games) == 75
    select_queries = [q for q in inner.queries if "FROM silver_player_gamelogs" in q]
    assert any("substring(Game_ID, 1, 3) = '002'" in q for q in select_queries)


def test_streaks_scan_carries_canonical_filter(monkeypatch):
    from shared import store
    from shared.tools import streaks

    inner = _NoClose(_make_con())
    monkeypatch.setattr(store, "connect", lambda **_: inner)
    monkeypatch.setattr(streaks, "_warehouse_tables",
                        lambda con: {"silver_player_gamelogs"})
    games, _meta = streaks._load_player_games("2025-26")
    pts = sum(g.get("PTS") or 0 for g in games if g.get("holder_id") == 101)
    assert len([g for g in games if g.get("holder_id") == 101]) == 3
    assert pts == 75, f"streak input rows double-counted: {pts}"


def test_risers_scan_carries_canonical_filter():
    from shared.tools.league import ratings
    import inspect
    src = inspect.getsource(ratings)
    assert 'canonical_gamelog_sql("g.Game_ID")' in src


def test_standings_finders_carry_canonical_filter():
    from shared.tools.league import standings
    import inspect
    src = inspect.getsource(standings)
    assert src.count("canonical_gamelog_sql()") >= 2


def test_splits_filter_carries_canonical_predicate():
    from shared.tools import splits
    import inspect
    src = inspect.getsource(splits)
    assert "player_gamelog_where()" in src


def test_headtohead_loader_single_counts(monkeypatch):
    from shared import store
    from shared.tools import headtohead

    inner = _NoClose(_make_con())
    monkeypatch.setattr(store, "connect", lambda **_: inner)
    monkeypatch.setattr(headtohead, "_warehouse_tables",
                        lambda con: {"silver_player_gamelogs"})
    rows = headtohead._load_player_games(101, "2025-26")
    assert len(rows) == 3, f"head-to-head rows double-counted: {len(rows)}"
    assert all(str(r["Game_ID"]).startswith("002") for r in rows)


def test_entity_keyed_consumers_migrated_to_player_id():
    import inspect
    from shared.tools import headtohead, preview, splits
    from shared.tools.league import ratings
    from shared.tools.player import clutch_splits, profile
    for mod in (ratings, preview, splits, headtohead, profile, clutch_splits):
        src = inspect.getsource(mod)
        combined = src
        assert ("canonical_gamelog_sql" in combined
                or "player_gamelog_where" in combined), mod.__name__
    assert "player_gamelog_where()" in inspect.getsource(splits)
    assert "g.Player_ID" in inspect.getsource(ratings)
    pair = re.compile(
        r'"silver_player_gamelogs",\s*"\s*"_season = \? AND _entity = \?', re.S)
    for mod in (profile, clutch_splits):
        body = inspect.getsource(mod)
        assert not re.search(
            r'"silver_player_gamelogs",\s+"_season = \? AND _entity = \?"', body), (
            f"{mod.__name__} still entity-scopes regular-season gamelog rows")


def test_sql_schema_guidance_teaches_the_filter():
    from shared.tools.league import sql_schema
    import inspect
    src = inspect.getsource(sql_schema)
    assert "substring(g.Game_ID, 1, 3) = '002'" in src
