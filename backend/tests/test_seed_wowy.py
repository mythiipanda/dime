import polars as pl

import scripts.seed_wowy as seed


def _frame(rows):
    return pl.DataFrame(rows) if rows else pl.DataFrame()


def test_parse_self_row_preferred_for_single() -> None:
    rows = [
        {"EntityId": "2544", "Minutes": 3941, "PlusMinus": 144},
        {"EntityId": "2544-123", "Minutes": 226, "PlusMinus": -25},
    ]
    parsed = seed.parse_wowy_frame(_frame(rows), 2544, "2026-27", "ts", "wowy:2544")
    assert parsed is not None
    single, multi, wl, source, season, fetched_at, entity = parsed
    assert single["EntityId"] == "2544"
    assert len(multi) == 2
    assert wl is None
    assert source == "pbpstats"
    assert entity == "wowy:2544"


def test_parse_falls_back_to_unhyphenated_row() -> None:
    rows = [
        {"EntityId": "2544-123", "Minutes": 226},
        {"EntityId": "2544", "Minutes": 100},
    ]
    parsed = seed.parse_wowy_frame(_frame(rows), 9999, "2026-27", "ts", "wowy:9999")
    assert parsed[0]["EntityId"] == "2544"


def test_parse_empty_frame_returns_none() -> None:
    assert seed.parse_wowy_frame(None, 2544, "2026-27", "ts", "wowy:2544") is None
    assert seed.parse_wowy_frame(pl.DataFrame(), 2544, "2026-27", "ts", "wowy:2544") is None


def test_row_shape_matches_existing_warehouse_row() -> None:
    rows = [{"EntityId": "2544", "Minutes": 1}]
    parsed = seed.parse_wowy_frame(_frame(rows), 2544, "2026-27", "ts", "wowy:2544")
    assert len(parsed) == 7
    assert isinstance(parsed[0], dict)
    assert isinstance(parsed[1], list)
    assert isinstance(parsed[1][0], dict)


def test_negative_fetch_log_entries_skip_refetch(tmp_path, capsys) -> None:
    import duckdb
    from datetime import datetime, timezone

    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID INTEGER, teamTricode VARCHAR, PLAYER_ID INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022600001', 1610612763, 'MEM', 1642285, '2026-27')")
    con.execute("CREATE TABLE silver_wowy (single_row_table_data VARCHAR, multi_row_table_data VARCHAR, win_loss_record VARCHAR, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.execute("CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, source VARCHAR, fetched_at VARCHAR, rows INTEGER)")
    now = datetime.now(timezone.utc).isoformat()
    con.execute("INSERT INTO fetch_log VALUES ('silver_wowy', '2026-27', 'wowy:1642285', 'pbpstats', ?, 0)", [now])
    con.close()
    rc = seed.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "1 fresh this week, fetching 0" in out
    con = duckdb.connect(str(db), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_wowy").fetchone()[0] == 0
    con.close()


def test_stale_negative_fetch_log_entries_refetch(tmp_path, capsys) -> None:
    import duckdb

    db = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID INTEGER, teamTricode VARCHAR, PLAYER_ID INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022600001', 1610612763, 'MEM', 1642285, '2026-27')")
    con.execute("CREATE TABLE silver_wowy (single_row_table_data VARCHAR, multi_row_table_data VARCHAR, win_loss_record VARCHAR, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.execute("CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, source VARCHAR, fetched_at VARCHAR, rows INTEGER)")
    con.execute("INSERT INTO fetch_log VALUES ('silver_wowy', '2026-27', 'wowy:1642285', 'pbpstats', '2026-01-01T00:00:00+00:00', 0)")
    con.close()
    rc = seed.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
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
    con.execute("CREATE TABLE silver_wowy (single_row_table_data VARCHAR, multi_row_table_data VARCHAR, win_loss_record VARCHAR, _source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, _entity VARCHAR)")
    con.execute("CREATE TABLE fetch_log (dataset VARCHAR, season VARCHAR, entity VARCHAR, source VARCHAR, fetched_at VARCHAR, rows INTEGER)")
    ts = (datetime.now(timezone.utc) - timedelta(hours=hours_ago)).isoformat()
    con.execute("INSERT INTO fetch_log VALUES ('silver_wowy', '2026-27', 'wowy:1642285', 'pbpstats', ?, ?)", [ts, rows_val])
    con.close()
    return db


def test_error_entries_fresh_within_a_day_skip(tmp_path, capsys) -> None:
    db = _err_db(tmp_path, hours_ago=12, rows_val=-1)
    rc = seed.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
    assert rc == 0
    assert "1 fresh this week, fetching 0" in capsys.readouterr().out


def test_error_entries_stale_after_a_day_refetch(tmp_path, capsys) -> None:
    db = _err_db(tmp_path, hours_ago=36, rows_val=-1)
    rc = seed.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
    assert rc == 0
    assert "0 fresh this week, fetching 1" in capsys.readouterr().out


def test_empty_entries_stay_weekly_not_daily(tmp_path, capsys) -> None:
    db = _err_db(tmp_path, hours_ago=36, rows_val=0)
    rc = seed.main(["--season", "2026-27", "--warehouse", str(db), "--sleep", "0", "--dry-run"])
    assert rc == 0
    assert "1 fresh this week, fetching 0" in capsys.readouterr().out
