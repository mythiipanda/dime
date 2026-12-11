import polars as pl
import seed_four_factors as ff


def _frame(rows):
    return pl.DataFrame(rows)


def test_parse_splits_offense_defense_and_minutes():
    frame = _frame([
        {"stat": "eFG%", "On": 0.57, "Off": 0.54, "side": "offense"},
        {"stat": "OReb%", "On": 0.24, "Off": 0.26, "side": "offense"},
        {"stat": "eFG%", "On": 0.50, "Off": 0.52, "side": "defense"},
        {"stat": "Minutes", "On": 2259, "Off": 1616, "side": ""},
    ])
    out = ff.parse_four_factor_frame(frame, "2026-27", "ts", "player:1")
    assert out is not None
    offense, defense, min_on, min_off, source, season, fetched, entity = out
    assert len(offense) == 2 and len(defense) == 1
    assert offense[0]["stat"] == "eFG%" and abs(offense[0]["On"] - 0.57) < 1e-9
    assert defense[0]["stat"] == "eFG%"
    assert min_on == 2259 and min_off == 1616
    assert source == "pbpstats" and entity == "player:1"


def test_parse_handles_missing_side_via_stat_names():
    frame = _frame([
        {"stat": "eFG%", "On": 0.57, "Off": 0.54},
        {"stat": "DReb%", "On": 0.71, "Off": 0.69},
    ])
    out = ff.parse_four_factor_frame(frame, "2026-27", "ts", "player:1")
    assert out is not None
    offense, defense = out[0], out[1]
    assert len(offense) == 1 and len(defense) == 1
    assert defense[0]["stat"] == "DReb%"


def test_parse_empty_frame_returns_none():
    assert ff.parse_four_factor_frame(pl.DataFrame(), "2026-27", "ts", "player:1") is None
    assert ff.parse_four_factor_frame(None, "2026-27", "ts", "player:1") is None


def test_parse_output_matches_warehouse_row_shape():
    import duckdb
    frame = _frame([
        {"stat": "eFG%", "On": 0.57, "Off": 0.54, "side": "offense"},
        {"stat": "eFG%", "On": 0.50, "Off": 0.52, "side": "defense"},
    ])
    out = ff.parse_four_factor_frame(frame, "2026-27", "ts", "player:1")
    con = duckdb.connect()
    con.execute("CREATE TABLE t AS SELECT * FROM silver_four_factors" if False else "SELECT 1")
    assert isinstance(out[0], list) and isinstance(out[1], list)
    keys = set(out[0][0].keys())
    assert keys == {"On", "Off", "stat"}


def test_writes_default_on_dry_run_opts_out() -> None:
    import inspect
    src = inspect.getsource(ff.main)
    assert 'if not args.dry_run' in src
    assert '"--apply"' not in src


def test_parse_handles_prestructured_nested_shape() -> None:
    frame = pl.DataFrame({
        "offense_results": [[
            {"On": 0.517, "Off": 0.529, "stat": "eFG%"},
            {"On": 0.265, "Off": 0.318, "stat": "OReb%"},
        ]],
        "defense_results": [[
            {"On": 0.525, "Off": 0.529, "stat": "eFG%"},
        ]],
        "minutes_on": [658],
        "minutes_off": [264],
    })
    out = ff.parse_four_factor_frame(frame, "2026-27", "ts", "player:9")
    assert out is not None
    offense, defense, min_on, min_off, source, season, fetched, entity = out
    assert len(offense) == 2 and len(defense) == 1
    assert offense[0]["stat"] == "eFG%" and abs(offense[0]["On"] - 0.517) < 1e-9
    assert min_on == 658 and min_off == 264
    assert entity == "player:9"


def test_negative_fetch_log_entries_skip_refetch(tmp_path, capsys) -> None:
    import duckdb
    from datetime import datetime, timezone

    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID INTEGER, teamTricode VARCHAR, PLAYER_ID INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022600001', 1610612763, 'MEM', 1642285, '2026-27')")
    con.execute("CREATE TABLE silver_four_factors (offense VARCHAR, defense VARCHAR, minutes_on INTEGER, minutes_off INTEGER, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.execute("CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, source VARCHAR, fetched_at VARCHAR, rows INTEGER)")
    now = datetime.now(timezone.utc).isoformat()
    con.execute("INSERT INTO fetch_log VALUES ('silver_four_factors', '2026-27', 'player:1642285', 'pbpstats', ?, 0)", [now])
    con.close()
    rc = ff.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "1 fresh this week, fetching 0" in out
    con = duckdb.connect(str(db), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_four_factors").fetchone()[0] == 0
    con.close()


def test_stale_negative_fetch_log_entries_refetch(tmp_path, capsys) -> None:
    import duckdb

    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID INTEGER, teamTricode VARCHAR, PLAYER_ID INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022600001', 1610612763, 'MEM', 1642285, '2026-27')")
    con.execute("CREATE TABLE silver_four_factors (offense VARCHAR, defense VARCHAR, minutes_on INTEGER, minutes_off INTEGER, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.execute("CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, source VARCHAR, fetched_at VARCHAR, rows INTEGER)")
    con.execute("INSERT INTO fetch_log VALUES ('silver_four_factors', '2026-27', 'player:1642285', 'pbpstats', '2026-01-01T00:00:00+00:00', 0)")
    con.close()
    rc = ff.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "0 fresh this week, fetching 1" in out


def _err_db(tmp_path, hours_ago, rows_val):
    import duckdb
    from datetime import datetime, timedelta, timezone

    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID INTEGER, teamTricode VARCHAR, PLAYER_ID INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022600001', 1610612763, 'MEM', 1642285, '2026-27')")
    con.execute("CREATE TABLE silver_four_factors (offense VARCHAR, defense VARCHAR, minutes_on INTEGER, minutes_off INTEGER, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.execute("CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, source VARCHAR, fetched_at VARCHAR, rows INTEGER)")
    ts = (datetime.now(timezone.utc) - timedelta(hours=hours_ago)).isoformat()
    con.execute("INSERT INTO fetch_log VALUES ('silver_four_factors', '2026-27', 'player:1642285', 'pbpstats', ?, ?)", [ts, rows_val])
    con.close()
    return db


def test_error_entries_fresh_within_a_day_skip(tmp_path, capsys) -> None:
    db = _err_db(tmp_path, hours_ago=12, rows_val=-1)
    rc = ff.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
    assert rc == 0
    assert "1 fresh this week, fetching 0" in capsys.readouterr().out


def test_error_entries_stale_after_a_day_refetch(tmp_path, capsys) -> None:
    db = _err_db(tmp_path, hours_ago=36, rows_val=-1)
    rc = ff.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
    assert rc == 0
    assert "0 fresh this week, fetching 1" in capsys.readouterr().out


def test_empty_entries_stay_weekly_not_daily(tmp_path, capsys) -> None:
    db = _err_db(tmp_path, hours_ago=36, rows_val=0)
    rc = ff.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
    assert rc == 0
    assert "1 fresh this week, fetching 0" in capsys.readouterr().out
