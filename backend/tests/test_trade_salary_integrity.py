from shared.tools import get_trade_check

def test_trade_check_fails_closed_on_salary_vintage_mismatch(
        monkeypatch, tmp_path):
    import duckdb

    from shared import store

    path = tmp_path / "vintage.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, "
            "TEAM VARCHAR, SALARY INTEGER, _season VARCHAR, "
            "_fetched_at VARCHAR)")
        con.execute(
            "INSERT INTO silver_salaries VALUES ('LeBron James', 'LAL', "
            "50000000, '2026-27', NULL)")
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Giannis Antetokounmpo', 'MIA', 40000000, '2026-27', NULL)")
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    out = get_trade_check.invoke({
        "team_a": "LAL", "players_a": "LeBron James",
        "team_b": "MIA", "players_b": "Giannis Antetokounmpo",
        "season": "2025-26",
    })
    assert out["ok"] is False
    assert "salary data is for 2026-27, not 2025-26" in out["error"]
    assert "not calculated" in out["error"]


def test_trade_check_serves_season_column_under_later_vintage_label(
        monkeypatch, tmp_path):
    import duckdb

    from shared import store

    path = tmp_path / "vintage.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, "
            "TEAM VARCHAR, SALARY_2025_26 INTEGER, _season VARCHAR, "
            "_fetched_at VARCHAR)")
        con.execute(
            "INSERT INTO silver_salaries VALUES ('LeBron James', 'LAL', "
            "50000000, '2026-27', NULL)")
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Giannis Antetokounmpo', 'MIA', 40000000, '2026-27', NULL)")
        con.execute(
            "CREATE TABLE silver_cap_history (season INTEGER, "
            "season_label VARCHAR, salary_cap DOUBLE, luxury_tax DOUBLE, "
            "apron_1 DOUBLE, apron_2 DOUBLE)")
        con.execute(
            "INSERT INTO silver_cap_history VALUES "
            "(2026, '2025-26', 154647000, 187895000, 195945000, 207824000)")
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    out = get_trade_check.invoke({
        "team_a": "LAL", "players_a": "LeBron James",
        "team_b": "MIA", "players_b": "Giannis Antetokounmpo",
        "season": "2025-26",
    })
    assert out["ok"] is True


def test_trade_check_refuses_season_with_no_salary_column(
        monkeypatch, tmp_path):
    import duckdb

    from shared import store

    path = tmp_path / "vintage.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, "
            "TEAM VARCHAR, SALARY_2025_26 INTEGER, _season VARCHAR, "
            "_fetched_at VARCHAR)")
        con.execute(
            "INSERT INTO silver_salaries VALUES ('LeBron James', 'LAL', "
            "50000000, '2026-27', NULL)")
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Giannis Antetokounmpo', 'MIA', 40000000, '2026-27', NULL)")
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    out = get_trade_check.invoke({
        "team_a": "LAL", "players_a": "LeBron James",
        "team_b": "MIA", "players_b": "Giannis Antetokounmpo",
        "season": "2026-27",
    })
    assert out["ok"] is False
    assert "covers 2025-26, not 2026-27" in out["error"]
    assert "not calculated" in out["error"]


def _vintaged_warehouse(tmp_path, monkeypatch, columns, rows):
    import duckdb

    from shared import store

    path = tmp_path / "vintaged.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, "
            f"TEAM VARCHAR, {columns}, _season VARCHAR)")
        ncols = 3 + columns.count(",") + 1
        for row in rows:
            con.execute(
                "INSERT INTO silver_salaries VALUES (%s)" % ", ".join(
                    ["?"] * ncols), row)
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    return path


def test_unknown_player_typed_reason_on_canonical_salary_schema(
        monkeypatch, tmp_path):
    from shared.tools import league as league_mod

    _vintaged_warehouse(
        tmp_path, monkeypatch, "SALARY INTEGER",
        [("LeBron James", "LAL", 50000000, "2025-26")])
    out = league_mod.get_trade_value.invoke(
        {"team_a": "LAL", "players_a": "Zzx Notaplayer",
         "team_b": "MIA", "players_b": "LeBron James"})
    assert out["ok"] is False
    assert out["reason"] == "unknown_players"


def test_season_matched_column_wins_over_first_match(
        monkeypatch, tmp_path):
    from shared import store
    from shared.tools import league as league_mod

    _vintaged_warehouse(
        tmp_path, monkeypatch,
        "SALARY_2024_25 INTEGER, SALARY_2025_26 INTEGER",
        [("LeBron James", "LAL", 10, 20, "2025-26")])
    con = store.connect(read_only=True)
    try:
        total_2526, roster, _dead = league_mod._payroll(
            "LAL", con, season="2025-26")
        total_2425, _r, _d = league_mod._payroll("LAL", con, season="2024-25")
    finally:
        con.close()
    assert total_2526 == 20
    assert [p["salary"] for p in roster] == [20]
    assert total_2425 == 10


def test_unmatched_season_column_fails_loud_not_wrong_value(
        monkeypatch, tmp_path):
    from shared.tools import league as league_mod

    _vintaged_warehouse(
        tmp_path, monkeypatch,
        "SALARY_2025_26 INTEGER",
        [("LeBron James", "LAL", 20, "2025-26")])
    out = league_mod.get_trade_value.invoke(
        {"team_a": "LAL", "players_a": "LeBron James",
         "team_b": "MIA", "players_b": "LeBron James"})
    assert out["ok"] is False
    assert out["reason"] == "salary_column_unmatched"


def test_cap_ledger_vintage_only_schema_fails_typed(
        monkeypatch, tmp_path):
    from shared.tools import league as league_mod

    _vintaged_warehouse(
        tmp_path, monkeypatch,
        "SALARY_2024_25 INTEGER, SALARY_2025_26 INTEGER",
        [("LeBron James", "LAL", 10, 20, "2025-26")])
    out = league_mod.get_cap_ledger.invoke({"team": "LAL"})
    assert out["ok"] is False
    assert out["reason"] == "salary_column_unmatched"


def test_salary_vintage_prefers_the_newest_season(monkeypatch, tmp_path):
    import duckdb

    from shared import store
    from shared.tools.league import _salary_vintage

    path = tmp_path / "vintage_order.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
            "SALARY INTEGER, _season VARCHAR, _fetched_at VARCHAR)")
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('LeBron James', 'LAL', 50000000, '2025-26', '2026-01-01'), "
            "('Giannis Antetokounmpo', 'MIA', 40000000, '2025-26', "
            "'2026-01-01'), "
            "('Jayson Tatum', 'BOS', 58000000, '2026-27', '2026-09-01')")
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    season, rows, _ = _salary_vintage()
    assert season == "2026-27"
    assert rows == 1


def _memory_salary_row(name, team, salary, salary_2026=None, row_kind="roster"):
    return (name, team, salary, salary, salary_2026,
            "2025-26", "2025-10-01", row_kind)


def _memory_salary_con(rows):
    import duckdb

    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "SALARY BIGINT, SALARY_2025_26 BIGINT, SALARY_2026_27 BIGINT, "
        "_season VARCHAR, _fetched_at VARCHAR, ROW_KIND VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?)", rows)
    return con


def _use_memory_store(monkeypatch, con):
    from shared import store

    monkeypatch.setattr(store, "connect", lambda read_only=True: con.cursor())


def test_null_salary_trade_player_is_unevaluable_not_zero(monkeypatch):
    from shared.tools import get_trade_check
    from shared.tools.league.cba_cap import _match_trade_players

    rows = [
        _memory_salary_row("Known Out", "BOS", 10_000_000),
        _memory_salary_row("Null Mystery", "BOS", None),
        _memory_salary_row("Bos Filler", "BOS", 100_000_000),
        _memory_salary_row("Incoming Star", "MIA", 10_000_000),
        _memory_salary_row("Mia Filler", "MIA", 100_000_000),
    ]
    con = _memory_salary_con(rows)
    try:
        _use_memory_store(monkeypatch, con)
        total, matched, unknown = _match_trade_players(
            "BOS", "Known Out, Null Mystery", con, "2025-26")
        assert total == 10_000_000
        assert matched == ["Known Out"]
        assert len(unknown) == 1
        assert "Null Mystery" in unknown[0]
        assert "salary amount unknown" in unknown[0]

        out = get_trade_check.invoke({
            "team_a": "BOS", "players_a": "Known Out, Null Mystery",
            "team_b": "MIA", "players_b": "Incoming Star",
            "season": "2025-26",
        })
        assert out["ok"] is False
        assert "legal" in out
        assert out["legal"] is None
        assert "Null Mystery" in out["error"]
        assert "salary amount unknown" in out["error"]
    finally:
        con.close()


def test_null_roster_salary_discloses_partial_payroll(monkeypatch):
    from shared.tools import get_cap_ledger
    from shared.tools.league import get_cap_table
    from shared.tools.league.cba_cap import _payroll

    rows = [
        _memory_salary_row("Known Out", "BOS", 10_000_000),
        _memory_salary_row("Null Mystery", "BOS", None),
        _memory_salary_row("Bos Filler", "BOS", 100_000_000),
    ]
    con = _memory_salary_con(rows)
    try:
        _use_memory_store(monkeypatch, con)
        total, roster, dead = _payroll("BOS", con)
        assert total == 110_000_000
        assert dead == []
        null_row = next(row for row in roster if row["player"] == "Null Mystery")
        assert null_row["salary"] is None
        assert null_row["amount_unknown"] is True

        ledger = get_cap_ledger.invoke({"team": "BOS"})
        assert ledger["ok"] is True
        ledger_rows = ledger["rows"]
        assert ledger_rows["payroll"] == 110_000_000
        assert ledger_rows["amount_unknown"] is True
        assert ledger_rows["unknown_amount_count"] == 1
        assert ledger_rows["payroll_semantics"] == "known_amounts_partial_sum"
        assert ledger_rows["roster_payroll_semantics"] == "known_amounts_partial_sum"
        assert ledger_rows["dead_money_semantics"] == "exact"
        assert ledger_rows["room_under_apron2"] is None
        assert ledger_rows["room_under_apron2_upper_bound"] == 97_824_000
        assert ledger_rows["over_tax"] is None

        table = get_cap_table.invoke({"season": "2025-26"})
        assert table["ok"] is True
        bos = next(row for row in table["rows"] if row["team"] == "BOS")
        assert bos["payroll"] == 110_000_000
        assert bos["amount_unknown"] is True
        assert bos["payroll_semantics"] == "known_amounts_partial_sum"
        assert bos["cap_room"] is None
        assert bos["cap_room_upper_bound"] == 44_647_000
        assert bos["room_under_apron2"] is None
        assert bos["room_under_apron2_upper_bound"] == 97_824_000
        assert bos["over_tax"] is None
        assert bos["over_apron1"] is None
        assert bos["over_apron2"] is None
    finally:
        con.close()


def test_null_dead_money_discloses_unknown_instead_of_exact_zero(monkeypatch):
    from shared.tools import get_cap_ledger
    from shared.tools.league.cba_cap import _payroll

    rows = [
        _memory_salary_row("Known Roster", "BOS", 10_000_000),
        _memory_salary_row("Dead Null", "BOS", None, row_kind="dead_money"),
    ]
    con = _memory_salary_con(rows)
    try:
        _use_memory_store(monkeypatch, con)
        total, roster, dead = _payroll("BOS", con)
        assert total == 10_000_000
        assert [row["player"] for row in roster] == ["Known Roster"]
        assert len(dead) == 1
        assert dead[0]["player"] == "Dead Null"
        assert dead[0]["salary"] is None
        assert dead[0]["amount_unknown"] is True

        ledger = get_cap_ledger.invoke({"team": "BOS"})
        assert ledger["ok"] is True
        assert ledger["rows"]["dead_money"] == 0
        assert ledger["rows"]["dead_money_semantics"] == "known_amounts_partial_sum"
        assert ledger["rows"]["dead_unknown_amount_count"] == 1
        assert ledger["rows"]["amount_unknown"] is True
    finally:
        con.close()


def test_null_incoming_location_fails_closed_and_zero_still_resolves():
    from shared.tools.league.cba_cap import (
        _locate_player_team,
        _resolve_stale_trade_player,
    )

    rows = [
        _memory_salary_row("Null Mystery", "BOS", None),
        _memory_salary_row("Zero Wing", "BOS", 0, salary_2026=0),
    ]
    con = _memory_salary_con(rows)
    try:
        assert _locate_player_team("Null Mystery", con, "2025-26") is None
        assert _locate_player_team("Zero Wing", con, "2025-26") == (
            "Zero Wing", "BOS", 0)
        assert _resolve_stale_trade_player("Null Mystery", "BOS", con) == (
            "Null Mystery", None)
    finally:
        con.close()


def test_explicit_zero_and_contract_end_are_not_missing_amounts():
    from shared.tools.league.cba_cap import _payroll

    rows = [
        _memory_salary_row("Zero Wing", "BOS", 0, salary_2026=0),
        _memory_salary_row("Ending Deal", "BOS", 20_000_000),
    ]
    con = _memory_salary_con(rows)
    try:
        current_total, current_roster, _dead = _payroll("BOS", con, "2025-26")
        assert current_total == 20_000_000
        zero_row = next(row for row in current_roster if row["player"] == "Zero Wing")
        assert zero_row["salary"] == 0
        assert "amount_unknown" not in zero_row

        future_total, future_roster, _future_dead = _payroll("BOS", con, "2026-27")
        assert future_total == 0
        assert [row["player"] for row in future_roster] == ["Zero Wing"]
        assert not any(row.get("amount_unknown") for row in future_roster)

        empty_total, empty_roster, empty_dead = _payroll("MIA", con, "2026-27")
        assert empty_total == 0
        assert empty_roster == []
        assert empty_dead == []
    finally:
        con.close()


def _memory_schedule_row(name, team, salary, salary_2025, salary_2026,
                         salary_2027, row_season, row_kind="dead_money"):
    return (name, team, salary, salary_2025, salary_2026, salary_2027,
            row_season, "2026-01-01", row_kind)


def _memory_schedule_con(rows):
    import duckdb

    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "SALARY BIGINT, SALARY_2025_26 BIGINT, SALARY_2026_27 BIGINT, "
        "SALARY_2027_28 BIGINT, _season VARCHAR, _fetched_at VARCHAR, "
        "ROW_KIND VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)", rows)
    return con


def _schedule_roster_row(row_season):
    return _memory_schedule_row(
        "Known Roster", "BOS", 10_000_000, 10_000_000, 10_000_000,
        10_000_000, row_season, "roster")


def _cap_table_row(con, monkeypatch, season):
    from shared.tools.league import get_cap_table

    _use_memory_store(monkeypatch, con)
    out = get_cap_table.invoke({"season": season})
    assert out["ok"] is True
    return next(row for row in out["rows"] if row["team"] == "BOS")


def test_explicit_dead_money_null_uses_contract_span(monkeypatch):
    from shared.tools.league.cba_cap import _payroll

    cases = [
        ("leading_null_not_started", "2025-26", "2025-26", None,
         None, 5_000_000, 5_000_000, False),
        ("trailing_null_ended", "2026-27", "2026-27", None,
         5_000_000, None, None, False),
        ("interior_null_missing", "2026-27", "2026-27", None,
         5_000_000, None, 5_000_000, True),
        ("generic_current_schedule_known", "2025-26", None, None,
         5_000_000, 5_000_000, None, True),
    ]
    for name, row_season, target, salary, s25, s26, s27, expected_unknown in cases:
        rows = [
            _schedule_roster_row(row_season),
            _memory_schedule_row(name, "BOS", salary, s25, s26, s27, row_season),
        ]
        con = _memory_schedule_con(rows)
        try:
            _use_memory_store(monkeypatch, con)
            total, _roster, dead = _payroll("BOS", con, target)
            public = _cap_table_row(con, monkeypatch, target)
            assert total == 10_000_000
            if expected_unknown:
                assert len(dead) == 1
                assert dead[0]["player"] == name
                assert dead[0]["salary"] is None
                assert dead[0]["amount_unknown"] is True
                assert public["dead_money_semantics"] == "known_amounts_partial_sum"
                assert public["payroll_semantics"] == "known_amounts_partial_sum"
                assert public["amount_unknown"] is True
                assert public["unknown_amount_count"] == 1
            else:
                assert dead == []
                assert public["dead_money_semantics"] == "exact"
                assert public["payroll_semantics"] == "exact"
                assert public["amount_unknown"] is False
                assert public["unknown_amount_count"] == 0
        finally:
            con.close()


def test_future_start_roster_null_is_not_missing_target_amount(monkeypatch):
    from shared.tools.league.cba_cap import _payroll

    rows = [
        _schedule_roster_row("2026-27"),
        _memory_schedule_row("Future Deal", "BOS", None, None, None,
                             10_000_000, "2026-27", "roster"),
        _memory_schedule_row("Interior Gap", "BOS", None, 10_000_000,
                             None, 10_000_000, "2026-27", "roster"),
    ]
    con = _memory_schedule_con(rows)
    try:
        _use_memory_store(monkeypatch, con)
        total, roster, _dead = _payroll("BOS", con, "2026-27")
        by_name = {row["player"]: row for row in roster}
        assert total == 10_000_000
        assert "Future Deal" not in by_name
        assert by_name["Interior Gap"]["salary"] is None
        assert by_name["Interior Gap"]["amount_unknown"] is True
        public = _cap_table_row(con, monkeypatch, "2026-27")
        assert public["amount_unknown"] is True
        assert public["roster_unknown_amount_count"] == 1
        assert public["payroll_semantics"] == "known_amounts_partial_sum"
    finally:
        con.close()


def test_single_column_null_dead_money_preserves_vintage_boundaries(monkeypatch):
    import duckdb

    from shared.tools.league.cba_cap import _payroll

    for row_season, expected_unknown in (("2026-27", True), ("2025-26", False)):
        con = duckdb.connect(":memory:")
        try:
            con.execute(
                "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
                "SALARY_2026_27 BIGINT, _season VARCHAR, ROW_KIND VARCHAR)")
            con.executemany(
                "INSERT INTO silver_salaries VALUES (?,?,?,?,?)",
                [("Known Roster", "BOS", 10_000_000, row_season, "roster"),
                 ("Dead Single", "BOS", None, row_season, "dead_money")])
            _use_memory_store(monkeypatch, con)
            total, _roster, dead = _payroll("BOS", con, "2026-27")
            assert total == 10_000_000
            if expected_unknown:
                assert len(dead) == 1
                assert dead[0]["amount_unknown"] is True
            else:
                assert dead == []
        finally:
            con.close()


def test_explicit_dead_rows_follow_latest_salary_vintage(monkeypatch):
    from shared.tools.league.cba_cap import _payroll

    rows = [
        _schedule_roster_row("2026-27"),
        _memory_schedule_row("Stale Interior Dead", "BOS", None, 5_000_000,
                             None, 5_000_000, "2025-26"),
        _memory_schedule_row("Stale Known Dead", "BOS", None, 5_000_000,
                             5_000_000, 5_000_000, "2025-26"),
    ]
    con = _memory_schedule_con(rows)
    try:
        _use_memory_store(monkeypatch, con)
        total, roster, dead = _payroll("BOS", con, "2026-27")
        assert total == 10_000_000
        assert [row["player"] for row in roster] == ["Known Roster"]
        assert dead == []
        public = _cap_table_row(con, monkeypatch, "2026-27")
        assert public["payroll"] == 10_000_000
        assert public["dead_money"] == 0
        assert public["payroll_semantics"] == "exact"
        assert public["dead_money_semantics"] == "exact"
        assert public["amount_unknown"] is False
        assert public["unknown_amount_count"] == 0
    finally:
        con.close()


def test_target_start_boundary_uses_exact_contract_coverage(monkeypatch):
    from shared.tools.league.cba_cap import _payroll

    rows = [
        _schedule_roster_row("2026-27"),
        _memory_schedule_row("Target Missing", "BOS", None, None, None,
                             10_000_000, "2026-27", "roster"),
        _memory_schedule_row("Future Prestart", "BOS", None, None, None,
                             10_000_000, "2026-27", "roster"),
    ]
    con = _memory_schedule_con(rows)
    try:
        con.execute(
            "CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, PLAYER_ID BIGINT, "
            "TEAM VARCHAR, SALARY BIGINT, TWO_WAY BOOLEAN, TERMINATED BOOLEAN, "
            "_season VARCHAR)")
        con.execute(
            "INSERT INTO silver_contracts VALUES (?,?,?,?,?,?,?)",
            ["Target Missing", 920010, "BOS", None, False, False, "2026-27"])
        _use_memory_store(monkeypatch, con)
        _total, roster, _dead = _payroll("BOS", con, "2026-27")
        by_name = {row["player"]: row for row in roster}
        assert by_name["Target Missing"]["salary"] is None
        assert by_name["Target Missing"]["amount_unknown"] is True
        assert "Future Prestart" not in by_name
        public = _cap_table_row(con, monkeypatch, "2026-27")
        assert public["roster_unknown_amount_count"] == 1
        assert public["payroll_semantics"] == "known_amounts_partial_sum"
    finally:
        con.close()


def test_target_start_boundary_uses_typed_cap_player_coverage(monkeypatch):
    from shared.tools.league.cba_cap import _payroll

    rows = [
        _schedule_roster_row("2026-27"),
        _memory_schedule_row("Typed Target Missing", "BOS", None, None, None,
                             10_000_000, "2026-27", "roster"),
    ]
    con = _memory_schedule_con(rows)
    try:
        con.execute(
            "CREATE TABLE silver_cap_players (player VARCHAR, team VARCHAR, "
            "salary BIGINT, contract_type VARCHAR, _season VARCHAR)")
        con.execute(
            "INSERT INTO silver_cap_players VALUES (?,?,?,?,?)",
            ["Typed Target Missing", "BOS", None, "Veteran", "2026-27"])
        _use_memory_store(monkeypatch, con)
        _total, roster, _dead = _payroll("BOS", con, "2026-27")
        row = next(row for row in roster if row["player"] == "Typed Target Missing")
        assert row["salary"] is None
        assert row["amount_unknown"] is True
    finally:
        con.close()


def test_target_option_marks_boundary_null_as_contract_coverage(monkeypatch):
    import duckdb

    from shared.tools.league.cba_cap import _payroll

    con = duckdb.connect(":memory:")
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
            "SALARY BIGINT, SALARY_2025_26 BIGINT, SALARY_2026_27 BIGINT, "
            "SALARY_2027_28 BIGINT, OPTION_2026_27 VARCHAR, _season VARCHAR, "
            "ROW_KIND VARCHAR)")
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [("Known Roster", "BOS", 10_000_000, 10_000_000, 10_000_000,
              10_000_000, None, "2026-27", "roster"),
             ("Option Boundary", "BOS", None, None, None, 10_000_000,
              "team", "2026-27", "roster")])
        _use_memory_store(monkeypatch, con)
        _total, roster, _dead = _payroll("BOS", con, "2026-27")
        row = next(row for row in roster if row["player"] == "Option Boundary")
        assert row["salary"] is None
        assert row["amount_unknown"] is True
    finally:
        con.close()
