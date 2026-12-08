import pytest


def _salary_rows(team, count, salary=10_000_000):
    return [
        (f"{team} Player {index}", team, salary, salary, salary,
         "2025-26", "2025-10-01", "roster")
        for index in range(count)
    ]


def _cap_rows(team, count):
    return [
        (f"{team} Player {index}", team, 10_000_000.0, "Veteran", "2025-26")
        for index in range(count)
    ]


def _fixture_con(salary_rows, cap_rows):
    import duckdb

    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "SALARY BIGINT, SALARY_2025_26 BIGINT, SALARY_2026_27 BIGINT, "
        "_season VARCHAR, _fetched_at VARCHAR, ROW_KIND VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?)", salary_rows)
    con.execute(
        "CREATE TABLE silver_cap_players (player VARCHAR, team VARCHAR, "
        "salary DOUBLE, contract_type VARCHAR, _season VARCHAR)")
    con.executemany(
        "INSERT INTO silver_cap_players VALUES (?,?,?,?,?)", cap_rows)
    return con


def _use_memory_store(monkeypatch, con):
    from shared import store

    monkeypatch.setattr(store, "connect", lambda read_only=True: con.cursor())


def _ledger(monkeypatch, salary_rows, cap_rows, team="BOS"):
    from shared.tools import get_cap_ledger

    con = _fixture_con(salary_rows, cap_rows)
    try:
        _use_memory_store(monkeypatch, con)
        return get_cap_ledger.invoke({"team": team})
    finally:
        con.close()


def test_subset_roster_cannot_support_team_total_claim(monkeypatch):
    ledger = _ledger(monkeypatch, _salary_rows("BOS", 6), _cap_rows("BOS", 15))
    assert ledger["ok"] is True
    rows = ledger["rows"]
    assert rows["roster_rows_present"] == 6
    assert rows["roster_rows_expected"] == 15
    assert rows["population_complete"] is False
    assert rows["supports_team_total"] is False
    assert rows["population_reference"] == "silver_cap_players"


def test_full_roster_population_supports_team_total(monkeypatch):
    ledger = _ledger(monkeypatch, _salary_rows("BOS", 15), _cap_rows("BOS", 15))
    assert ledger["ok"] is True
    rows = ledger["rows"]
    assert rows["roster_rows_present"] == 15
    assert rows["roster_rows_expected"] == 15
    assert rows["population_complete"] is True
    assert rows["supports_team_total"] is True


def test_overcovered_roster_is_population_complete(monkeypatch):
    ledger = _ledger(monkeypatch, _salary_rows("BOS", 17), _cap_rows("BOS", 15))
    assert ledger["ok"] is True
    rows = ledger["rows"]
    assert rows["population_complete"] is True
    assert rows["supports_team_total"] is True


@pytest.mark.parametrize("dropped", [1, 5, 9])
def test_every_dropped_row_below_reference_flips_completeness(monkeypatch, dropped):
    full = _ledger(monkeypatch, _salary_rows("BOS", 15), _cap_rows("BOS", 15))
    assert full["rows"]["population_complete"] is True
    subset = _ledger(
        monkeypatch, _salary_rows("BOS", 15 - dropped), _cap_rows("BOS", 15))
    assert subset["rows"]["population_complete"] is False, (
        f"dropping {dropped} roster rows must flip population completeness — "
        "a subset ledger can never support a team-total claim")
    assert subset["rows"]["supports_team_total"] is False


def test_missing_reference_table_reports_unknown_not_incomplete(monkeypatch):
    import duckdb

    from shared.tools import get_cap_ledger

    con = duckdb.connect(":memory:")
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
            "SALARY BIGINT, SALARY_2025_26 BIGINT, SALARY_2026_27 BIGINT, "
            "_season VARCHAR, _fetched_at VARCHAR, ROW_KIND VARCHAR)")
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?)",
            _salary_rows("BOS", 6))
        _use_memory_store(monkeypatch, con)
        ledger = get_cap_ledger.invoke({"team": "BOS"})
        assert ledger["ok"] is True
        rows = ledger["rows"]
        assert rows["roster_rows_expected"] is None
        assert rows["population_complete"] is None
        assert rows["supports_team_total"] is True
    finally:
        con.close()


def test_population_metadata_is_team_scoped(monkeypatch):
    salary_rows = _salary_rows("BOS", 6) + _salary_rows("MIA", 15)
    cap_rows = _cap_rows("BOS", 15) + _cap_rows("MIA", 15)
    bos = _ledger(monkeypatch, salary_rows, cap_rows, team="BOS")
    assert bos["rows"]["population_complete"] is False
    mia = _ledger(monkeypatch, salary_rows, cap_rows, team="MIA")
    assert mia["rows"]["population_complete"] is True


def test_population_status_unit_mutation_proof():
    from shared.tools.league.roster_population import roster_population_status

    con = _fixture_con(_salary_rows("BOS", 6), _cap_rows("BOS", 15))
    try:
        status = roster_population_status(con, "BOS", 6)
        assert status["population_complete"] is False
        status = roster_population_status(con, "BOS", 15)
        assert status["population_complete"] is True
        status = roster_population_status(con, "BOS", 14)
        assert status["supports_team_total"] is False
        status = roster_population_status(con, "NYK", 15)
        assert status["population_complete"] is None
    finally:
        con.close()
