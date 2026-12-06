import duckdb


def _tables(con):
    return {row[0] for row in con.execute("SHOW TABLES").fetchall()}


def _free_agents(con):
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    con.executemany(
        "INSERT INTO silver_free_agents VALUES (?, ?, ?, ?, ?, ?, ?)",
        [("Prior Wing", "NYK", "priorwi01", 2027, "ufa", 10_000_000, 15_000_000),
         ("Target Wing", "NYK", "target01", 2028, "ufa", 12_000_000, 18_000_000)])


def _cap_room(con, include_season=True):
    columns = "TEAM VARCHAR, COMMITTED_SALARY BIGINT, PENDING_OPTION_SALARY BIGINT, " \
        "FA_HOLDS_EST BIGINT, INCOMPLETE_ROSTER_CHARGES BIGINT, PROJECTED_ROOM BIGINT, " \
        "PROJECTED_CAP BIGINT, PLAYERS_UNDER_CONTRACT BIGINT, ROSTER_CHARGE_MINIMUM BIGINT"
    if include_season:
        columns = "TEAM VARCHAR, CAP_SEASON VARCHAR, " + columns[len("TEAM VARCHAR, "):]
    con.execute(f"CREATE TABLE silver_cap_room ({columns})")


def _insert_cap_rows(con):
    rows = [
        ("NYK", "2027-28", 10_000_000, 0, 0, 0, 180_000_000, 190_000_000, 11, 1_000_000),
        ("BOS", "2027-28", 20_000_000, 0, 0, 0, 170_000_000, 190_000_000, 11, 1_000_000),
        ("NYK", "2028-29", 100_000_000, 5_000_000, 0, 0, 45_000_000, 150_000_000, 11, 1_000_000),
        ("BOS", "2028-29", 80_000_000, 0, 0, 0, 70_000_000, 150_000_000, 11, 1_000_000),
    ]
    con.executemany("INSERT INTO silver_cap_room VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)


def _multi_season_con():
    con = duckdb.connect(":memory:")
    _free_agents(con)
    _cap_room(con)
    _insert_cap_rows(con)
    return con


def test_league_cap_room_filters_adversarial_rows_to_max_fa_year_projection():
    from analyst.direct_data import _draft_cap_room
    con = _multi_season_con()
    try:
        result = _draft_cap_room(con, _tables(con))
    finally:
        con.close()
    assert result["ok"] is True
    assert result["cap_season"] == "2028-29"
    assert len(result["rows"]) == 2
    assert {row["team"] for row in result["rows"]} == {"NYK", "BOS"}
    assert all(row["cap_season"] == "2028-29" for row in result["rows"])
    assert {row["team"]: row["committed"] for row in result["rows"]} == {
        "NYK": 100_000_000,
        "BOS": 80_000_000,
    }


def test_team_fit_reads_only_the_target_projection_season():
    from analyst.direct_data import _draft_fit
    con = _multi_season_con()
    try:
        result = _draft_fit(con, _tables(con), "NYK", None)
    finally:
        con.close()
    assert result["cap_season"] == "2028-29"
    assert result["cap"]["cap_season"] == "2028-29"
    assert result["cap"]["committed"] == 100_000_000
    assert result["cap"]["option_salary"] == 5_000_000


def test_product_draft_derives_cap_season_from_max_fa_year_not_draft_class(monkeypatch):
    from analyst.direct_data import product_draft
    from shared import store
    con = _multi_season_con()
    monkeypatch.setattr(store, "connect", lambda read_only=True: con)
    result = product_draft.invoke({"team": "NYK", "season": "2026"})
    assert result["ok"] is True
    assert result["blocks"]["cap_room"]["cap_season"] == "2028-29"
    assert {row["team"]: row["committed"] for row in result["blocks"]["cap_room"]["rows"]}["NYK"] == 100_000_000
    assert result["blocks"]["fit"]["cap_season"] == "2028-29"
    assert result["blocks"]["fit"]["cap"]["cap_season"] == "2028-29"


def test_missing_cap_season_column_is_explicitly_unavailable():
    from analyst.direct_data import _draft_cap_room, _draft_fit
    con = duckdb.connect(":memory:")
    try:
        _free_agents(con)
        _cap_room(con, include_season=False)
        con.execute(
            "INSERT INTO silver_cap_room VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ["NYK", 100_000_000, 5_000_000, 0, 0, 45_000_000, 150_000_000, 11, 1_000_000])
        tables = _tables(con)
        league = _draft_cap_room(con, tables)
        fit = _draft_fit(con, tables, "NYK", None)
    finally:
        con.close()
    assert league["ok"] is False
    assert league["rows"] == []
    assert league["cap_season"] == "2028-29"
    assert "missing CAP_SEASON" in league["error"]
    assert fit["cap"] is None
    assert any("missing CAP_SEASON" in error for error in fit["errors"])


def test_missing_target_rows_are_explicitly_unavailable():
    from analyst.direct_data import _draft_cap_room, _draft_fit
    con = duckdb.connect(":memory:")
    try:
        _free_agents(con)
        _cap_room(con)
        con.execute(
            "INSERT INTO silver_cap_room VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ["NYK", "2027-28", 100_000_000, 5_000_000, 0, 0, 45_000_000, 150_000_000, 11, 1_000_000])
        tables = _tables(con)
        league = _draft_cap_room(con, tables)
        fit = _draft_fit(con, tables, "NYK", None)
    finally:
        con.close()
    assert league["ok"] is False
    assert league["rows"] == []
    assert league["error"] == "no cap room rows for cap season 2028-29"
    assert fit["cap"] is None
    assert "no cap room row for NYK in cap season 2028-29" in fit["errors"]
