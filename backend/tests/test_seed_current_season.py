import io
import sys
from pathlib import Path

import duckdb
import polars as pl
import pytest

from scripts import seed_current_season as seed
from shared import store


def _make_db(tmp_path: Path) -> Path:
    db = tmp_path / "warehouse.duckdb"
    import duckdb
    con = duckdb.connect(str(db))
    con.execute(
        "CREATE TABLE silver_hist_gamelogs (season_id VARCHAR, "
        "team_id INTEGER, team_abbreviation VARCHAR, team_name VARCHAR, "
        "game_id VARCHAR, game_date VARCHAR, matchup VARCHAR, wl VARCHAR, "
        "min DOUBLE, fgm DOUBLE, fga DOUBLE, fg_pct DOUBLE, fg3m DOUBLE, "
        "fg3a DOUBLE, fg3_pct DOUBLE, ftm DOUBLE, fta DOUBLE, ft_pct DOUBLE, "
        "oreb DOUBLE, dreb DOUBLE, reb DOUBLE, ast DOUBLE, stl DOUBLE, "
        "blk DOUBLE, tov DOUBLE, pf DOUBLE, pts DOUBLE, plus_minus DOUBLE, "
        "video_available INTEGER, season INTEGER, season_type VARCHAR, "
        "_source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, "
        "_entity VARCHAR)")
    con.execute(
        "CREATE TABLE silver_team_games (\"Team_ID\" INTEGER, "
        "\"Game_ID\" VARCHAR, \"GAME_DATE\" VARCHAR, \"MATCHUP\" VARCHAR, "
        "\"WL\" VARCHAR, \"W\" BIGINT, \"L\" BIGINT, \"W_PCT\" DOUBLE, "
        "\"MIN\" DOUBLE, \"FGM\" DOUBLE, \"FGA\" DOUBLE, \"FG_PCT\" DOUBLE, "
        "\"FG3M\" DOUBLE, \"FG3A\" DOUBLE, \"FG3_PCT\" DOUBLE, "
        "\"FTM\" DOUBLE, \"FTA\" DOUBLE, \"FT_PCT\" DOUBLE, "
        "\"OREB\" DOUBLE, \"DREB\" DOUBLE, \"REB\" DOUBLE, \"AST\" DOUBLE, "
        "\"STL\" DOUBLE, \"BLK\" DOUBLE, \"TOV\" DOUBLE, \"PF\" DOUBLE, "
        "\"PTS\" DOUBLE, _source VARCHAR, _season VARCHAR, "
        "_fetched_at VARCHAR, _entity VARCHAR)")
    con.execute(
        "CREATE TABLE silver_player_gamelogs (\"SEASON_ID\" VARCHAR, "
        "\"Player_ID\" INTEGER, \"Game_ID\" VARCHAR, \"GAME_DATE\" VARCHAR, "
        "\"MATCHUP\" VARCHAR, \"WL\" VARCHAR, \"MIN\" DOUBLE, \"FGM\" DOUBLE, "
        "\"FGA\" DOUBLE, \"FG_PCT\" DOUBLE, \"FG3M\" DOUBLE, \"FG3A\" DOUBLE, "
        "\"FG3_PCT\" DOUBLE, \"FTM\" DOUBLE, \"FTA\" DOUBLE, "
        "\"FT_PCT\" DOUBLE, \"OREB\" DOUBLE, \"DREB\" DOUBLE, "
        "\"REB\" DOUBLE, \"AST\" DOUBLE, \"STL\" DOUBLE, \"BLK\" DOUBLE, "
        "\"TOV\" DOUBLE, \"PF\" DOUBLE, \"PTS\" DOUBLE, "
        "\"PLUS_MINUS\" DOUBLE, \"VIDEO_AVAILABLE\" INTEGER, "
        "_source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, "
        "_entity VARCHAR)")
    con.execute(
        "CREATE TABLE silver_player_season (\"PLAYER_ID\" INTEGER, "
        "\"PLAYER\" VARCHAR, \"TEAM\" VARCHAR, \"AGE\" DOUBLE, \"GP\" BIGINT, "
        "\"GS\" INTEGER, \"MPG\" DOUBLE, \"PPG\" DOUBLE, \"RPG\" DOUBLE, "
        "\"APG\" DOUBLE, \"SPG\" DOUBLE, \"BPG\" DOUBLE, \"FG_PCT\" DOUBLE, "
        "\"FG3_PCT\" DOUBLE, \"FT_PCT\" DOUBLE, _source VARCHAR, "
        "_season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.close()
    return db


PGL = pl.DataFrame({
    "season_id": ["22026", "22026"],
    "player_id": [1, 1],
    "player_name": ["Test Player", "Test Player"],
    "team_id": [10, 10],
    "team_abbreviation": ["BOS", "BOS"],
    "team_name": ["Boston Celtics", "Boston Celtics"],
    "game_id": ["0022600001", "0022600002"],
    "game_date": ["2026-10-20", "2026-10-22"],
    "matchup": ["BOS @ DET", "BOS vs. MIA"],
    "wl": ["W", "L"],
    "min": [30.0, 34.0],
    "fgm": [10.0, 8.0], "fga": [20.0, 20.0],
    "fg_pct": [0.5, 0.4], "fg3m": [2.0, 1.0],
    "fg3a": [5.0, 4.0], "fg3_pct": [0.4, 0.25],
    "ftm": [4.0, 5.0], "fta": [5.0, 6.0],
    "ft_pct": [0.8, 0.833],
    "oreb": [1.0, 0.0], "dreb": [5.0, 6.0], "reb": [6.0, 6.0],
    "ast": [7.0, 9.0], "stl": [1.0, 2.0], "blk": [0.0, 1.0],
    "tov": [3.0, 2.0], "pf": [2.0, 4.0],
    "pts": [26.0, 22.0], "plus_minus": [5.0, -3.0],
    "season_type": ["regular-season", "regular-season"],
})

TGL = pl.DataFrame({
    "season_id": ["22026", "22026"],
    "team_id": [10, 10],
    "team_abbreviation": ["BOS", "BOS"],
    "team_name": ["Boston Celtics", "Boston Celtics"],
    "game_id": ["0022600001", "0022600002"],
    "game_date": ["2026-10-20", "2026-10-22"],
    "matchup": ["BOS @ DET", "BOS vs. MIA"],
    "wl": ["W", "L"],
    "min": [240.0, 240.0],
    "fgm": [40.0, 38.0], "fga": [90.0, 88.0],
    "fg_pct": [0.444, 0.432], "fg3m": [15.0, 12.0],
    "fg3a": [40.0, 38.0], "fg3_pct": [0.375, 0.316],
    "ftm": [18.0, 20.0], "fta": [22.0, 25.0],
    "ft_pct": [0.818, 0.8],
    "oreb": [10.0, 8.0], "dreb": [30.0, 32.0], "reb": [40.0, 40.0],
    "ast": [25.0, 22.0], "stl": [8.0, 6.0], "blk": [5.0, 4.0],
    "tov": [12.0, 14.0], "pf": [18.0, 20.0],
    "pts": [113.0, 108.0], "plus_minus": [5.0, -5.0],
    "video_available": [1, 1],
    "season_type": ["regular-season", "regular-season"],
})

PSS = pl.DataFrame({
    "player_id": [1],
    "player_name": ["Test Player"],
    "team_abbreviation": ["BOS"],
    "age": [27.0],
    "gp": [2],
    "min": [32.0],
    "season_type": ["regular-season"],
})


def _add_legacy_ts_rows(db: Path,
                        rows: list[tuple[int, str, str | None]]) -> None:
    con = duckdb.connect(str(db))
    try:
        con.execute(
            'ALTER TABLE silver_player_season ADD COLUMN "TS_PCT" VARCHAR')
        con.execute(
            'ALTER TABLE silver_player_season ADD COLUMN "_prov_TS_PCT" VARCHAR')
        con.executemany(
            'INSERT INTO silver_player_season ("PLAYER_ID", "PLAYER", '
            '"TEAM", "TS_PCT", "_prov_TS_PCT", _source, _season, '
            '_fetched_at, _entity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [(pid, name, "BOS", value, f"prov:{pid}", "fixture",
              "2025-26", "2026-01-01", "league")
             for pid, name, value in rows])
    finally:
        con.close()


@pytest.fixture
def scratch(tmp_path, monkeypatch):
    db = _make_db(tmp_path)
    monkeypatch.setattr(store, "DB_PATH", db)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    monkeypatch.setattr(store, "CANONICAL_DB_PATH",
                        tmp_path / "canonical.duckdb")
    monkeypatch.setenv("DIME_WAREHOUSE", str(db))
    frames = {
        "team_game_logs": TGL,
        "player_game_logs": PGL,
        "player_season_stats": PSS,
    }

    def fake_read(url):
        for key, frame in frames.items():
            if key in url:
                return frame
        raise AssertionError(url)

    monkeypatch.setattr(seed.pl, "read_parquet", fake_read)
    return db


def test_end_year():
    assert seed.end_year("2026-27") == 2027
    with pytest.raises(ValueError):
        seed.end_year("2027")


def test_resolve_target_refuses_canonical(monkeypatch, tmp_path):
    canon = tmp_path / "canon.duckdb"
    monkeypatch.setattr(store, "CANONICAL_DB_PATH", canon.resolve())
    monkeypatch.setenv("DIME_WAREHOUSE", str(canon))
    assert seed.resolve_target(None) is None


def test_load_hist_gamelogs(scratch):
    n = seed.load_hist_gamelogs("2026-27", dry_run=False)
    assert n == 2
    con = store.connect()
    rows = con.execute(
        "SELECT season, season_type, _source, _season FROM "
        "silver_hist_gamelogs").fetchall()
    con.close()
    assert rows == [(2027, "regular-season",
                     seed.SRC_TGL, "2026-27")] * 2


def test_load_player_gamelogs(scratch):
    n = seed.load_player_gamelogs("2026-27", dry_run=False)
    assert n == 2
    con = store.connect()
    row = con.execute(
        "SELECT \"Player_ID\", \"GAME_DATE\", \"PTS\", _season FROM "
        "silver_player_gamelogs ORDER BY \"Game_ID\" LIMIT 1").fetchone()
    con.close()
    assert row == (1, "Oct 20, 2026", 26.0, "2026-27")


def test_build_team_games(scratch):
    seed.load_hist_gamelogs("2026-27", dry_run=False)
    n = seed.build_team_games("2026-27", dry_run=False)
    assert n == 2
    con = store.connect()
    rows = con.execute(
        "SELECT \"W\", \"L\", \"W_PCT\", \"GAME_DATE\" FROM "
        "silver_team_games ORDER BY \"Game_ID\"").fetchall()
    con.close()
    assert rows == [(1, 0, 1.0, "OCT 20, 2026"),
                    (1, 1, 0.5, "OCT 22, 2026")]


def test_load_player_season(scratch):
    n = seed.load_player_season("2026-27", dry_run=False)
    assert n == 1
    con = store.connect()
    row = con.execute(
        "SELECT \"PLAYER\", \"GP\", \"MPG\", \"PPG\", \"FG_PCT\", \"AGE\" "
        "FROM silver_player_season").fetchone()
    con.close()
    assert row == ("Test Player", 2, 32.0, 24.0, 0.45, 27.0)


def test_load_player_season_populates_ts_pct(scratch):
    n = seed.load_player_season("2026-27", dry_run=False)
    assert n == 1
    con = store.connect()
    row = con.execute(
        "SELECT \"TS_PCT\" FROM silver_player_season").fetchone()
    con.close()
    assert row is not None and row[0] is not None
    assert abs(row[0] - 0.535) < 0.002


def test_load_player_season_repairs_legacy_varchar_ts_pct(scratch):
    _add_legacy_ts_rows(scratch, [
        (900, "Legacy Number", "0.616"),
        (901, "Legacy Null", None),
        (902, "Legacy Nan", "-nan"),
    ])

    n = seed.load_player_season("2026-27", dry_run=False)

    assert n == 1
    con = store.connect()
    rows = con.execute(
        "SELECT \"PLAYER_ID\", \"TS_PCT\", typeof(\"TS_PCT\"), _source, "
        "_season, \"_prov_TS_PCT\" FROM silver_player_season "
        "ORDER BY \"PLAYER_ID\"").fetchall()
    con.close()
    by_id = {r[0]: r for r in rows}
    assert [r[2] for r in rows] == ["DOUBLE"] * 4
    assert by_id[1][1] == pytest.approx(0.535)
    assert by_id[900][1] == pytest.approx(0.616)
    assert by_id[901][1] is None
    assert by_id[902][1] is None
    assert by_id[1][3:5] == (seed.SRC_PSS, "2026-27")
    assert by_id[900][3:] == ("fixture", "2025-26", "prov:900")
    assert by_id[902][5] == "prov:902"


def test_load_player_season_rejects_nonnumeric_legacy_ts_pct(scratch):
    _add_legacy_ts_rows(scratch, [(900, "Legacy Bad", "not-a-number")])

    with pytest.raises(duckdb.ConversionException, match="Could not convert"):
        seed.load_player_season("2026-27", dry_run=False)

    con = store.connect()
    rows = con.execute(
        "SELECT \"TS_PCT\", typeof(\"TS_PCT\"), COUNT(*) FILTER "
        "(_season = '2026-27') FROM silver_player_season "
        "GROUP BY \"TS_PCT\"").fetchall()
    con.close()
    assert rows == [("not-a-number", "VARCHAR", 0)]


def test_load_player_season_dry_run_preserves_legacy_ts_pct_schema(scratch):
    _add_legacy_ts_rows(scratch, [(900, "Legacy Number", "0.616")])

    n = seed.load_player_season("2026-27", dry_run=True)

    assert n == 0
    con = store.connect()
    row = con.execute(
        "SELECT \"TS_PCT\", typeof(\"TS_PCT\") FROM silver_player_season"
    ).fetchone()
    con.close()
    assert row == ("0.616", "VARCHAR")


def test_load_player_season_zero_attempt_ts_pct_is_null(scratch, monkeypatch):
    zero = PGL.with_columns([
        pl.lit(0.0).alias("pts"),
        pl.lit(0.0).alias("fga"),
        pl.lit(0.0).alias("fta"),
    ])
    frames = {
        "team_game_logs": TGL,
        "player_game_logs": zero,
        "player_season_stats": PSS,
    }

    def fake_read(url):
        for key, frame in frames.items():
            if key in url:
                return frame
        raise AssertionError(url)

    monkeypatch.setattr(seed.pl, "read_parquet", fake_read)
    n = seed.load_player_season("2026-27", dry_run=False)

    assert n == 1
    con = store.connect()
    row = con.execute(
        "SELECT \"TS_PCT\", typeof(\"TS_PCT\") FROM silver_player_season"
    ).fetchone()
    con.close()
    assert row == (None, "DOUBLE")


def test_load_hist_shots_dry_run_offline(monkeypatch, tmp_path, capsys):
    payload = (b"player_id,shot_made,shot_value,x_legacy,y_legacy,shot_distance\n"
               b"1,1,3,223,2,0\n2,0,2,0,5,1\n")
    monkeypatch.setattr(seed, "HISTORY_DIR", tmp_path)
    monkeypatch.setattr(seed.urllib.request, "urlopen",
                        lambda *args, **kwargs: io.BytesIO(payload))

    n = seed.load_hist_shots("2026-27", dry_run=True)

    assert n == 0
    assert (tmp_path / "shots_2027.csv").read_bytes() == payload
    assert "silver_hist_shots: 2 rows (dry-run)" in capsys.readouterr().out


def test_main_dry_run(scratch, monkeypatch, capsys):
    monkeypatch.setattr(seed, "load_hist_shots", lambda season, dry_run: 0)
    rc = seed.main(["--scratch-db", str(scratch), "--season", "2026-27",
                    "--dry-run", "--skip-live"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "dry-run" in out
    con = store.connect()
    assert con.execute("SELECT COUNT(*) FROM silver_hist_gamelogs"
                       ).fetchone()[0] == 0
    con.close()


def test_load_on_off_parallel_writes_each_player_once(monkeypatch, scratch):
    import sys
    from pathlib import Path as _P
    import seed_current_season as scs
    import polars as pl
    from shared.sources.base import FetchMeta, FetchResult

    players = [(1001 + i, f"Player{i}", 2000 + i) for i in range(6)]
    monkeypatch.setattr(scs.time, "sleep", lambda s: None)

    class FakeCon:
        def execute(self, q, params=None):
            class R:
                def fetchall(self):
                    if "SHOW TABLES" in q:
                        return [("silver_leaders_pts",)]
                    return players
            return R()
        def close(self):
            pass

    monkeypatch.setattr(scs.store, "connect", lambda read_only=True: FakeCon())

    saved = []

    def fake_save(table, res, entity=None):
        saved.append((table, entity, res.frame.height))
        return res.frame.height

    monkeypatch.setattr(scs.store, "save_frame", fake_save)

    def fake_on_off(pid, tid, season):
        frame = pl.DataFrame({"player_id": [pid], "net": [1.5]})
        return FetchResult(frame=frame, meta=FetchMeta(source="t", season=season))

    import shared.sources.pbpstats as pbp
    monkeypatch.setattr(pbp, "on_off", fake_on_off)
    scs.pbpstats = pbp

    total = scs.load_on_off("2026-27", False)
    assert len(saved) == 6
    assert {e for _, e, _ in saved} == {f"player:{1001+i}" for i in range(6)}
    assert total == 6


def test_load_on_off_parallel_skips_failures(monkeypatch, scratch):
    import sys
    from pathlib import Path as _P
    import seed_current_season as scs
    import polars as pl
    from shared.sources.base import FetchMeta, FetchResult

    players = [(1001, "A", 2001), (1002, "B", 2002), (1003, "C", 2003)]
    monkeypatch.setattr(scs.time, "sleep", lambda s: None)

    class FakeCon:
        def execute(self, q, params=None):
            class R:
                def fetchall(self):
                    if "SHOW TABLES" in q:
                        return [("silver_leaders_pts",)]
                    return players
            return R()
        def close(self):
            pass

    monkeypatch.setattr(scs.store, "connect", lambda read_only=True: FakeCon())
    saved = []
    monkeypatch.setattr(scs.store, "save_frame",
                        lambda table, res, entity=None: saved.append(entity) or 1)

    def fake_on_off(pid, tid, season):
        if pid == 1002:
            raise RuntimeError("boom")
        frame = pl.DataFrame({"player_id": [pid]})
        return FetchResult(frame=frame, meta=FetchMeta(source="t", season=season))

    import shared.sources.pbpstats as pbp
    monkeypatch.setattr(pbp, "on_off", fake_on_off)
    scs.pbpstats = pbp

    total = scs.load_on_off("2026-27", False)
    assert sorted(saved) == ["player:1001", "player:1003"]
    assert total == 2


def _two_team_frames(monkeypatch):
    away = TGL.with_columns([
        pl.lit(20).cast(TGL.schema["team_id"]).alias("team_id"),
        pl.lit("DET").alias("team_abbreviation"),
        pl.lit("Detroit Pistons").alias("team_name"),
    ])
    two = pl.concat([TGL, away])
    frames = {
        "team_game_logs": two,
        "player_game_logs": PGL,
        "player_season_stats": PSS,
    }

    def fake_read(url):
        for key, frame in frames.items():
            if key in url:
                return frame
        raise AssertionError(url)

    monkeypatch.setattr(seed.pl, "read_parquet", fake_read)


def test_build_team_games_team_entity_contract(scratch, monkeypatch):
    _two_team_frames(monkeypatch)
    seed.load_hist_gamelogs("2026-27", dry_run=False)
    n = seed.build_team_games("2026-27", dry_run=False)
    assert n == 4
    con = store.connect()
    try:
        league_rows = con.execute(
            "SELECT COUNT(*) FROM silver_team_games WHERE _entity = 'league'"
        ).fetchone()[0]
        pairs = con.execute(
            "SELECT \"Team_ID\", _entity FROM silver_team_games"
        ).fetchall()
    finally:
        con.close()
    assert league_rows == 0
    assert pairs, "seeded rows present"
    for team_id, entity in pairs:
        assert entity == f"team:{team_id}"
    assert {t for t, _ in pairs} == {10, 20}


def test_build_team_games_self_heals_legacy_league_rows(scratch, monkeypatch):
    _two_team_frames(monkeypatch)
    seed.load_hist_gamelogs("2026-27", dry_run=False)
    con = store.connect()
    try:
        con.execute(
            "INSERT INTO silver_team_games (\"Team_ID\", \"Game_ID\", "
            "\"GAME_DATE\", \"MATCHUP\", \"WL\", \"W\", \"L\", \"W_PCT\", "
            "_source, _season, _fetched_at, _entity) VALUES "
            "(10, '0022600001', 'OCT 20, 2026', 'BOS @ DET', 'W', 1, 0, 1.0, "
            "'legacy', '2026-27', '2026-01-01', 'league'), "
            "(20, '0022600001', 'OCT 20, 2026', 'DET vs. BOS', 'L', 0, 1, 0.0, "
            "'legacy', '2026-27', '2026-01-01', 'league')")
    finally:
        con.close()
    seed.build_team_games("2026-27", dry_run=False)
    con = store.connect()
    try:
        league_rows = con.execute(
            "SELECT COUNT(*) FROM silver_team_games WHERE _entity = 'league'"
        ).fetchone()[0]
        total = con.execute(
            "SELECT COUNT(*) FROM silver_team_games WHERE _season = '2026-27'"
        ).fetchone()[0]
        log_entities = [r[0] for r in con.execute(
            "SELECT DISTINCT entity FROM fetch_log "
            "WHERE dataset = 'silver_team_games' AND season = '2026-27'"
        ).fetchall()]
    finally:
        con.close()
    assert league_rows == 0, "legacy league rows purged by the seed"
    assert total == 4, "only the canonical team-scoped rows remain"
    assert "league" not in log_entities
    assert set(log_entities) == {"team:10", "team:20"}


def test_team_games_entity_invariant_detects_dual_entity(tmp_path):
    from scripts.warehouse_invariants import check_team_games_entity_invariants
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute(
        'CREATE TABLE silver_team_games ("Team_ID" INTEGER, "Game_ID" VARCHAR, '
        "_season VARCHAR, _entity VARCHAR)")
    con.execute(
        "INSERT INTO silver_team_games VALUES "
        "(10, 'g1', '2026-27', 'league'), (10, 'g1', '2026-27', 'team:10'), "
        "(20, 'g1', '2026-27', 'team:20')")
    con.close()
    con = duckdb.connect(str(db), read_only=True)
    try:
        problems = check_team_games_entity_invariants(con)
    finally:
        con.close()
    assert any("multiple _entity" in p for p in problems)
    assert any("coexist" in p for p in problems)


def test_team_games_entity_invariant_passes_canonical_layout(tmp_path):
    from scripts.warehouse_invariants import check_team_games_entity_invariants
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute(
        'CREATE TABLE silver_team_games ("Team_ID" INTEGER, "Game_ID" VARCHAR, '
        "_season VARCHAR, _entity VARCHAR)")
    con.execute(
        "INSERT INTO silver_team_games VALUES "
        "(10, 'g1', '2026-27', 'team:10'), (20, 'g1', '2026-27', 'team:20')")
    con.close()
    con = duckdb.connect(str(db), read_only=True)
    try:
        problems = check_team_games_entity_invariants(con)
    finally:
        con.close()
    assert problems == []


def test_team_games_entity_invariant_flags_misplaced_rows(tmp_path):
    from scripts.warehouse_invariants import check_team_games_entity_invariants
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute(
        'CREATE TABLE silver_team_games ("Team_ID" INTEGER, "Game_ID" VARCHAR, '
        "_season VARCHAR, _entity VARCHAR)")
    con.execute(
        "INSERT INTO silver_team_games VALUES "
        "(10, 'g1', '2026-27', 'team:20')")
    con.close()
    con = duckdb.connect(str(db), read_only=True)
    try:
        problems = check_team_games_entity_invariants(con)
    finally:
        con.close()
    assert any("does not match" in p for p in problems)
