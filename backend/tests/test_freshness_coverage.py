import duckdb
import pytest


from shared.freshness import table_data_through

def _cols(con, t):
    return [r[1] for r in con.execute(f"PRAGMA table_info({t})").fetchall()]

@pytest.fixture()
def warehouse():
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE silver_gamelogs (GAME_DATE VARCHAR)")
    con.execute(
        "INSERT INTO silver_gamelogs VALUES "
        "('Oct 28, 2025'), ('2026-09-26'), ('not a date'), (NULL)"
    )
    con.execute("CREATE TABLE silver_team_games (GAME_DATE VARCHAR)")
    con.execute("INSERT INTO silver_team_games VALUES ('2026-09-24'), ('2026-09-20')")
    con.execute("CREATE TABLE silver_standings (TEAM VARCHAR)")
    con.execute("INSERT INTO silver_standings VALUES ('BOS')")
    con.execute("CREATE TABLE silver_empty (GAME_DATE VARCHAR)")
    con.execute("CREATE TABLE silver_junk (GAME_DATE VARCHAR)")
    con.execute("INSERT INTO silver_junk VALUES ('garbage'), ('1800-01-01')")
    con.execute("CREATE TABLE silver_date_typed (GAME_DATE DATE)")
    con.execute(
        "INSERT INTO silver_date_typed VALUES "
        "('2026-09-30'), ('2025-10-28'), (NULL)"
    )
    con.execute("CREATE TABLE silver_date_typed_nulls (game_date DATE)")
    con.execute("INSERT INTO silver_date_typed_nulls VALUES (NULL), (NULL)")
    yield con
    con.close()

def test_mixed_date_formats_take_max(warehouse):
    assert table_data_through(
        warehouse, "silver_gamelogs", _cols(warehouse, "silver_gamelogs")
    ) == "2026-09-26"

def test_iso_dates(warehouse):
    assert table_data_through(
        warehouse, "silver_team_games", _cols(warehouse, "silver_team_games")
    ) == "2026-09-24"

def test_no_date_column_returns_none(warehouse):
    assert table_data_through(
        warehouse, "silver_standings", _cols(warehouse, "silver_standings")
    ) is None

def test_empty_table_returns_none(warehouse):
    assert table_data_through(
        warehouse, "silver_empty", _cols(warehouse, "silver_empty")
    ) is None

def test_unparseable_and_out_of_range_clamped(warehouse):
    assert table_data_through(
        warehouse, "silver_junk", _cols(warehouse, "silver_junk")
    ) is None

def test_missing_table_never_raises(warehouse):
    assert table_data_through(warehouse, "missing_table", []) is None

def test_date_typed_column_uses_max_directly(warehouse):
    assert table_data_through(
        warehouse, "silver_date_typed", _cols(warehouse, "silver_date_typed")
    ) == "2026-09-30"

def test_date_typed_all_null_returns_none(warehouse):
    assert (
        table_data_through(
            warehouse,
            "silver_date_typed_nulls",
            _cols(warehouse, "silver_date_typed_nulls"),
        )
        is None
    )


def test_static_snapshot_access_date_surfaces_as_data_through():
    import duckdb
    con = duckdb.connect()
    con.execute(
        "CREATE TABLE snap (PLAYER_NAME VARCHAR, SALARY BIGINT, "
        "CONTRACT_SOURCE VARCHAR)")
    con.execute(
        "INSERT INTO snap VALUES ('a', 1, "
        "'HoopsHype salaries GraphQL endpoint, accessed 2026-07-07')")
    cols = [r[0] for r in con.execute("DESCRIBE snap").fetchall()]
    assert table_data_through(con, "snap", cols) == "2026-07-07"


def test_tables_without_dates_or_access_marks_stay_unknown():
    import duckdb
    con = duckdb.connect()
    con.execute("CREATE TABLE plain (a VARCHAR, b BIGINT)")
    con.execute("INSERT INTO plain VALUES ('x', 1)")
    cols = [r[0] for r in con.execute("DESCRIBE plain").fetchall()]
    assert table_data_through(con, "plain", cols) is None
