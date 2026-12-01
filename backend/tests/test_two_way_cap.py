import hashlib
import json

import duckdb
import pytest

from shared.tools.league.cap_projection import project_cap_scenario
from shared.tools.league.cap_sheet import cap_sheet_rows
from shared.tools.league.cba_cap import _payroll, _season_player_team
from shared.tools.league.cba_two_way import (
    active_two_way_for_season,
    salary_row_cap_status,
    two_way_state_for_record,
    two_way_states,
    two_way_states_for_records,
)


def _salary_table(con):
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, SALARY BIGINT, "
        "SALARY_2026_27 BIGINT, GUARANTEED BIGINT, SALARY_2027_28 BIGINT, "
        "_season VARCHAR, ROW_KIND VARCHAR)")


def _transaction_table(con):
    con.execute(
        "CREATE TABLE silver_transactions ("
        "txn_date VARCHAR, txn_type VARCHAR, player VARCHAR, player_id BIGINT, "
        "team VARCHAR, team_id BIGINT, detail VARCHAR, _season VARCHAR)")


def _clayton_warehouse(con):
    _salary_table(con)
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
        [
            ("Walter Clayton", "MEM", 1642383, 4_190_520, 4_190_520,
             4_190_520, None, "2026-27", None),
            ("Standard Mav", "DAL", 900001, 10_000_000, 10_000_000,
             10_000_000, None, "2026-27", "roster"),
            ("Standard Grizzly", "MEM", 900002, 20_000_000, 20_000_000,
             20_000_000, None, "2026-27", "roster"),
        ])
    con.execute(
        "CREATE TABLE silver_player_season (PLAYER VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, _season VARCHAR)")
    con.execute(
        "INSERT INTO silver_player_season VALUES "
        "('Walter Clayton Jr.', 'DAL', 1642383, '2026-27')")
    _transaction_table(con)
    con.executemany(
        "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
        [
            ("2026-10-19", "Waive", "walter-clayton-jr", 1642383,
             "grizzlies", 1610612763,
             "Memphis Grizzlies waived guard Walter Clayton Jr..", "2026-27"),
            ("2026-10-21", "Signing", "walter-clayton-jr", 1642383,
             "mavericks", 1610612742,
             "Dallas Mavericks signed guard Walter Clayton Jr. to a Two-Way Contract.",
             "2026-27"),
        ])


def test_clayton_two_way_is_not_dallas_salary_and_memphis_keeps_dead_money():
    con = duckdb.connect()
    try:
        _clayton_warehouse(con)
        assert _season_player_team(
            con, "Walter Clayton", "2026-27", player_id=1642383) == "DAL"
        dal_total, dal_roster, dal_dead = _payroll("DAL", con, "2026-27")
        assert dal_total == 10_000_000
        assert [row["player"] for row in dal_roster] == ["Standard Mav"]
        assert dal_dead == []

        mem_total, mem_roster, mem_dead = _payroll("MEM", con, "2026-27")
        assert mem_total == 24_190_520
        assert [row["player"] for row in mem_roster] == ["Standard Grizzly"]
        assert len(mem_roster) == 1
        assert len(mem_dead) == 1
        assert mem_dead[0]["player"] == "Walter Clayton"
        assert mem_dead[0]["salary"] == 4_190_520
        assert mem_dead[0]["team"] == "MEM"
    finally:
        con.close()


def test_scoped_two_way_states_match_full_states_for_requested_records():
    con = duckdb.connect()
    try:
        _clayton_warehouse(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2026-10-20', 'Signing', 'unrelated-wing', 977777, "
            "'lakers', 1610612747, "
            "'Los Angeles Lakers signed forward Unrelated Wing.', '2026-27')")
        rows = [dict(zip(["PLAYER_NAME", "PLAYER_ID"], values, strict=False))
                for values in con.execute(
                    "SELECT PLAYER_NAME, PLAYER_ID FROM silver_salaries").fetchall()]
        full = two_way_states(con, "2026-27", {"silver_transactions"})
        scoped = two_way_states_for_records(con, "2026-27", {"silver_transactions"}, rows)
        for row in rows:
            assert two_way_state_for_record(
                scoped, row["PLAYER_NAME"], row["PLAYER_ID"]) == two_way_state_for_record(
                full, row["PLAYER_NAME"], row["PLAYER_ID"])
        assert two_way_state_for_record(
            scoped, "Unrelated Wing", 977777) == {"transaction_coverage_present": True}
    finally:
        con.close()


def test_explicit_two_way_row_kind_is_excluded_from_payroll_and_roster_count():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Two Way Wing", "DAL", 800001, 678_882, 678_882,
                 91_000, None, "2026-27", "two_way"),
                ("Standard Mav", "DAL", 800002, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        total, roster, dead = _payroll("DAL", con, "2026-27")
        assert total == 10_000_000
        assert [row["player"] for row in roster] == ["Standard Mav"]
        assert dead == []
    finally:
        con.close()


def test_conversion_to_nba_contract_restores_standard_salary():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Converted Wing', 'DAL', 800003, 2_000_000, 2_000_000, "
            "2_000_000, NULL, '2026-27', 'roster')")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-01", "Signing", "converted-wing", 800003,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Converted Wing to a Two-Way Contract.",
                 "2026-27"),
                ("2026-11-01", "ContractConverted", "converted-wing", 800003,
                 "mavericks", 1610612742,
                 "Dallas Mavericks converted the contract of forward Converted Wing to an NBA Contract.",
                 "2026-27"),
            ])
        total, roster, dead = _payroll("DAL", con, "2026-27")
        assert total == 2_000_000
        assert [row["player"] for row in roster] == ["Converted Wing"]
        assert dead == []
    finally:
        con.close()


def test_contracts_two_way_flag_is_used_when_transaction_coverage_is_absent():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Flagged Two Way", "SAC", 810001, 559_782, 559_782,
                 50_000, None, "2026-27", None),
                ("Standard King", "SAC", 810002, 8_000_000, 8_000_000,
                 8_000_000, None, "2026-27", "roster"),
            ])
        con.execute(
            "CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, PLAYER_ID BIGINT, TEAM VARCHAR, "
            "SALARY BIGINT, TWO_WAY BOOLEAN, TERMINATED BOOLEAN, _season VARCHAR)")
        con.execute(
            "INSERT INTO silver_contracts VALUES "
            "('Flagged Two Way', 810001, 'SAC', 559782, TRUE, FALSE, '2026-27')")
        total, roster, dead = _payroll("SAC", con, "2026-27")
        assert total == 8_000_000
        assert [row["player"] for row in roster] == ["Standard King"]
        assert dead == []
    finally:
        con.close()


def _transaction_table_with_ordering(con):
    con.execute(
        "CREATE TABLE silver_transactions ("
        "txn_date VARCHAR, txn_type VARCHAR, player VARCHAR, player_id BIGINT, "
        "team VARCHAR, team_id BIGINT, detail VARCHAR, _season VARCHAR, "
        "group_sort VARCHAR, additional_sort DOUBLE)")


def _insert_ordered_transactions(con, rows):
    con.executemany(
        "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?,?,?)", rows)


def _single_two_way_salary(con, name="Offseason Two Way", salary=678_882):
    _salary_table(con)
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
        [
            (name, "DAL", 820001, salary, salary, 91_000,
             None, "2026-27", None),
            ("Standard Mav", "DAL", 820002, 10_000_000, 10_000_000,
             10_000_000, None, "2026-27", "roster"),
        ])


def test_offseason_signing_for_upcoming_league_year_is_excluded():
    con = duckdb.connect()
    try:
        _single_two_way_salary(con)
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2026-08-15', 'Signing', 'offseason-two-way', 820001, "
            "'mavericks', 1610612742, "
            "'Dallas Mavericks signed forward Offseason Two Way to a Two-Way Contract.', "
            "'2025-26')")
        total, roster, dead = _payroll("DAL", con, "2026-27")
        assert total == 10_000_000
        assert [row["player"] for row in roster] == ["Standard Mav"]
        assert dead == []
    finally:
        con.close()


def test_continuing_two_way_across_season_boundary_is_excluded():
    con = duckdb.connect()
    try:
        _single_two_way_salary(con, "Continuing Two Way")
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2025-08-15', 'Signing', 'continuing-two-way', 820001, "
            "'mavericks', 1610612742, "
            "'Dallas Mavericks signed forward Continuing Two Way to a Two-Way Contract.', "
            "'2024-25')")
        total, roster, dead = _payroll("DAL", con, "2026-27")
        assert total == 10_000_000
        assert [row["player"] for row in roster] == ["Standard Mav"]
        assert dead == []
    finally:
        con.close()


def test_preseason_conversion_overrides_stale_contracts_two_way_flag():
    con = duckdb.connect()
    try:
        _single_two_way_salary(con, "Converted Before Season", 2_000_000)
        con.execute(
            "CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, PLAYER_ID BIGINT, TEAM VARCHAR, "
            "SALARY BIGINT, TWO_WAY BOOLEAN, TERMINATED BOOLEAN, _season VARCHAR)")
        con.execute(
            "INSERT INTO silver_contracts VALUES "
            "('Converted Before Season', 820001, 'DAL', 2000000, TRUE, FALSE, '2026-27')")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-10", "Signing", "converted-before-season", 820001,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Converted Before Season to a Two-Way Contract.",
                 "2025-26"),
                ("2026-09-20", "ContractConverted", "converted-before-season", 820001,
                 "mavericks", 1610612742,
                 "Dallas Mavericks converted the contract of forward Converted Before Season to an NBA Contract.",
                 "2025-26"),
            ])
        total, roster, dead = _payroll("DAL", con, "2026-27")
        assert total == 12_000_000
        assert {row["player"] for row in roster} == {"Converted Before Season", "Standard Mav"}
        assert dead == []
    finally:
        con.close()


def test_two_way_then_waived_is_on_no_standard_roster_and_dead_money_survives():
    con = duckdb.connect()
    try:
        _clayton_warehouse(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2026-11-05', 'Waive', 'walter-clayton-jr', 1642383, "
            "'mavericks', 1610612742, "
            "'Dallas Mavericks waived guard Walter Clayton Jr..', '2026-27')")
        dal_total, dal_roster, dal_dead = _payroll("DAL", con, "2026-27")
        mem_total, mem_roster, mem_dead = _payroll("MEM", con, "2026-27")
        assert dal_total == 10_000_000
        assert [row["player"] for row in dal_roster] == ["Standard Mav"]
        assert dal_dead == []
        assert mem_total == 24_190_520
        assert [row["player"] for row in mem_roster] == ["Standard Grizzly"]
        assert len(mem_dead) == 1
        assert mem_dead[0]["player"] == "Walter Clayton"
        assert mem_dead[0]["salary"] == 4_190_520
        assert "Walter Clayton" not in {row["player"] for row in dal_roster + mem_roster}
    finally:
        con.close()


def test_two_way_then_converted_does_not_count_terminated_row_on_new_team():
    con = duckdb.connect()
    try:
        _clayton_warehouse(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2026-11-05', 'ContractConverted', 'walter-clayton-jr', 1642383, "
            "'mavericks', 1610612742, "
            "'Dallas Mavericks converted the contract of guard Walter Clayton Jr. to an NBA Contract.', "
            "'2026-27')")
        dal_total, dal_roster, dal_dead = _payroll("DAL", con, "2026-27")
        mem_total, mem_roster, mem_dead = _payroll("MEM", con, "2026-27")
        assert dal_total == 10_000_000
        assert [row["player"] for row in dal_roster] == ["Standard Mav"]
        assert dal_dead == []
        assert mem_total == 24_190_520
        assert [row["player"] for row in mem_roster] == ["Standard Grizzly"]
        assert len(mem_dead) == 1
        assert mem_dead[0]["salary"] == 4_190_520
    finally:
        con.close()


def test_same_date_ordering_is_deterministic_without_ordering_columns():
    def build(rows):
        con = duckdb.connect()
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Duane Washington Jr', 'NYK', 1630613, 1000000, 1000000, "
            "1000000, NULL, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany("INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)", rows)
        return con

    base_rows = [
        ("2026-10-17", "Signing", "duane-washington-jr", 1630613,
         "knicks", 1610612752,
         "New York Knicks signed guard Duane Washington Jr. to a Two-Way Contract.",
         "2026-27"),
        ("2026-10-17", "Waive", "duane-washington-jr", 1630613,
         "knicks", 1610612752,
         "New York Knicks waived guard Duane Washington Jr..", "2026-27"),
    ]
    outcomes = []
    for rows in (base_rows, list(reversed(base_rows))):
        con = build(rows)
        try:
            states = two_way_states(con, "2026-27", {"silver_transactions"})
            state = two_way_state_for_record(states, "Duane Washington Jr", 1630613)
            total, roster, _dead = _payroll("NYK", con, "2026-27")
            outcomes.append((state["active_team"], state["two_way_end"]["kind"], total,
                             tuple(row["player"] for row in roster)))
        finally:
            con.close()
    assert outcomes[0] == outcomes[1]
    assert outcomes[0][0] == ""
    assert outcomes[0][1] == "waive"


def test_group_sort_breaks_same_date_waive_and_sign_ties():
    def build(rows):
        con = duckdb.connect()
        _clayton_warehouse(con)
        con.execute("DROP TABLE silver_transactions")
        _transaction_table_with_ordering(con)
        _insert_ordered_transactions(con, rows)
        return con

    rows = [
        ("2026-10-19", "Waive", "walter-clayton-jr", 1642383,
         "grizzlies", 1610612763,
         "Memphis Grizzlies waived guard Walter Clayton Jr..", "2026-27",
         "Waive 1150001", 0.0),
        ("2026-10-19", "Signing", "walter-clayton-jr", 1642383,
         "mavericks", 1610612742,
         "Dallas Mavericks signed guard Walter Clayton Jr. to a Two-Way Contract.",
         "2026-27", "Signing 1150002", 0.0),
    ]
    outcomes = []
    for ordered in (rows, list(reversed(rows))):
        con = build(ordered)
        try:
            mem_total, mem_roster, mem_dead = _payroll("MEM", con, "2026-27")
            outcomes.append((mem_total, len(mem_dead)))
        finally:
            con.close()
    assert outcomes == [(24_190_520, 1), (24_190_520, 1)]


def test_additional_sort_breaks_ties_when_group_sort_is_missing():
    def build(rows):
        con = duckdb.connect()
        _clayton_warehouse(con)
        con.execute("DROP TABLE silver_transactions")
        _transaction_table_with_ordering(con)
        _insert_ordered_transactions(con, rows)
        return con

    def rows(waive_sort, signing_sort):
        return [
            ("2026-10-19", "Waive", "walter-clayton-jr", 1642383,
             "grizzlies", 1610612763,
             "Memphis Grizzlies waived guard Walter Clayton Jr..", "2026-27",
             None, waive_sort),
            ("2026-10-19", "Signing", "walter-clayton-jr", 1642383,
             "mavericks", 1610612742,
             "Dallas Mavericks signed guard Walter Clayton Jr. to a Two-Way Contract.",
             "2026-27", None, signing_sort),
        ]

    outcomes = []
    for ordered in (rows(1.0, 2.0), list(reversed(rows(1.0, 2.0)))):
        con = build(ordered)
        try:
            mem_total, _mem_roster, mem_dead = _payroll("MEM", con, "2026-27")
            outcomes.append((mem_total, len(mem_dead)))
        finally:
            con.close()
    assert outcomes == [(24_190_520, 1), (24_190_520, 1)]

    con = build(rows(2.0, 1.0))
    try:
        mem_total, _mem_roster, mem_dead = _payroll("MEM", con, "2026-27")
        assert (mem_total, len(mem_dead)) == (20_000_000, 0)
    finally:
        con.close()


def test_micic_same_date_trade_before_waive_terminates_mil_contract():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Vasilije Micic', 'MIL', 203995, 666667, 666667, "
            "1333334, 666667, '2026-27', NULL)")
        _transaction_table_with_ordering(con)
        _insert_ordered_transactions(con, [
            ("2023-07-17", "Signing", "vasilije-micic", 203995,
             "thunder", 1610612760,
             "Oklahoma City Thunder re-signed guard Vasilije Micic to a Contract.",
             "2023-24", "Signing 1104607", 0.0),
            ("2024-02-08", "Trade", "vasilije-micic", 203995,
             "hornets", 1610612766,
             "Charlotte Hornets received guard Vasilije Micic from Oklahoma City Thunder.",
             "2023-24", "Trade 2023046", 1610612760.0),
            ("2025-02-06", "Trade", "vasilije-micic", 203995,
             "suns", 1610612756,
             "Phoenix Suns received guard Vasilije Micic from Charlotte Hornets.",
             "2024-25", "Trade 2024035", 1610612766.0),
            ("2025-06-30", "Trade", "vasilije-micic", 203995,
             "hornets", 1610612766,
             "Charlotte Hornets received guard Vasilije Micic from Phoenix Suns.",
             "2024-25", "Trade 2024052", 1610612756.0),
            ("2025-07-06", "Trade", "vasilije-micic", 203995,
             "bucks", 1610612749,
             "Milwaukee Bucks received guard Vasilije Micic from Charlotte Hornets.",
             "2025-26", "Trade 2025001", 1610612766.0),
            ("2025-07-06", "Waive", "vasilije-micic", 203995,
             "bucks", 1610612749,
             "Milwaukee Bucks waived guard Vasilije Micic.",
             "2025-26", "Waive 1135661", 0.0),
        ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Vasilije Micic", 203995)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Vasilije Micic", "salary": 666_667,
             "SALARY": 666_667, "SALARY_2026_27": 666_667,
             "SALARY_2027_28": 666_667, "GUARANTEED": 1_333_334,
             "_season": "2026-27"},
            state, "MIL", "2026-27")
        total, roster, dead = _payroll("MIL", con, "2026-27")
    finally:
        con.close()
    waive = next(item for item in state["waives"] if item["team"] == "MIL")
    assert waive["contract_kind"] == "standard"
    assert waive["active_contract_elsewhere"] is False
    assert state["standard_team"] == ""
    assert state["terminations"] == [
        {"team": "MIL", "waive_date": "2025-07-06",
         "formation_team": "", "formation_date": ""}]
    assert status["counts_as_standard"] is False
    assert status["terminated_standard"] is True
    assert total == 0
    assert roster == []
    assert len(dead) == 1
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True


def test_konchar_same_date_trade_before_waive_terminates_min_contract():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('John Konchar', 'MIN', 1629723, 2055000, 2055000, "
            "6165000, 2055000, '2026-27', NULL)")
        _transaction_table_with_ordering(con)
        _insert_ordered_transactions(con, [
            ("2019-07-07", "Signing", "john-konchar", 1629723,
             "grizzlies", 1610612763,
             "Memphis Grizzlies signed guard John Konchar to a Two-Way Contract.",
             "2019-20", "Signing 1018949", 0.0),
            ("2020-11-22", "Signing", "john-konchar", 1629723,
             "grizzlies", 1610612763,
             "Memphis Grizzlies re-signed guard John Konchar to a Contract.",
             "2020-21", "Signing 1033179", 0.0),
            ("2022-07-07", "Signing", "john-konchar", 1629723,
             "grizzlies", 1610612763,
             "Memphis Grizzlies re-signed guard John Konchar to a Veteran Extension.",
             "2022-23", "Signing 1059414", 0.0),
            ("2026-02-03", "Trade", "john-konchar", 1629723,
             "jazz", 1610612762,
             "Utah Jazz received guard John Konchar from Memphis Grizzlies.",
             "2025-26", "Trade 2025022", 1610612763.0),
            ("2026-08-29", "Trade", "john-konchar", 1629723,
             "timberwolves", 1610612750,
             "Minnesota Timberwolves received guard John Konchar from Utah Jazz.",
             "2026-27", "Trade 2026013", 1610612762.0),
            ("2026-08-29", "Waive", "john-konchar", 1629723,
             "timberwolves", 1610612750,
             "Minnesota Timberwolves waived guard John Konchar.",
             "2026-27", "Waive 1153530", 0.0),
            ("2026-09-30", "Waive", "john-konchar", 1629723,
             "knicks", 1610612752,
             "New York Knicks waived guard John Konchar.",
             "2026-27", "Waive 1154570", 0.0),
        ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "John Konchar", 1629723)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "John Konchar", "salary": 2_055_000,
             "SALARY": 2_055_000, "SALARY_2026_27": 2_055_000,
             "SALARY_2027_28": 2_055_000, "GUARANTEED": 6_165_000,
             "_season": "2026-27"},
            state, "MIN", "2026-27")
        total, roster, dead = _payroll("MIN", con, "2026-27")
    finally:
        con.close()
    waive = next(item for item in state["waives"] if item["team"] == "MIN")
    assert waive["contract_kind"] == "standard"
    assert waive["active_contract_elsewhere"] is False
    assert state["standard_team"] == ""
    assert {"team": "MIN", "waive_date": "2026-08-29",
            "formation_team": "", "formation_date": ""} in state["terminations"]
    assert status["counts_as_standard"] is False
    assert status["terminated_standard"] is True
    assert total == 0
    assert roster == []
    assert len(dead) == 1
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True


def test_cap_sheet_projection_and_payroll_use_same_two_way_baseline():
    con = duckdb.connect()
    try:
        _clayton_warehouse(con)
        payroll_total, payroll_roster, payroll_dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
        base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
        assert payroll_total == 24_190_520
        assert [row["player"] for row in payroll_roster] == ["Standard Grizzly"]
        assert len(payroll_dead) == 1
        assert payroll_dead[0]["salary"] == 4_190_520
        totals = sheet["totals"]["2026-27"]
        assert totals["roster_payroll"] == 20_000_000
        assert totals["committed"] == 24_190_520
        assert totals["dead_money"] == 4_190_520
        assert totals["payroll"] == payroll_total
        assert [row["player"] for row in sheet["players"]] == ["Standard Grizzly"]
        assert base["roster_payroll"] == totals["roster_payroll"]
        assert base["dead_money"] == totals["dead_money"]
        assert base["pay_before"] == payroll_total
        assert [row["player"] for row in base["players"]] == ["Standard Grizzly"]
    finally:
        con.close()


def test_explicit_dead_money_row_is_not_roster_payroll_or_double_counted():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Dead Money Wing", "MEM", 840001, 4_000_000, 4_000_000,
                 4_000_000, None, "2026-27", "dead_money"),
                ("Standard Grizzly", "MEM", 840002, 20_000_000, 20_000_000,
                 20_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
        base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
        assert total == 24_000_000
        assert [row["player"] for row in roster] == ["Standard Grizzly"]
        assert len(dead) == 1
        assert dead[0]["salary"] == 4_000_000
        assert sheet["totals"]["2026-27"]["roster_payroll"] == 20_000_000
        assert sheet["totals"]["2026-27"]["committed"] == 24_000_000
        assert sheet["totals"]["2026-27"]["dead_money"] == 4_000_000
        assert base["roster_payroll"] == 20_000_000
        assert base["dead_money"] == 4_000_000
    finally:
        con.close()


def test_dead_money_only_salary_row_still_owns_team_payroll():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Dead Money Wing', 'MEM', 850001, 4000000, 4000000, "
            "4000000, NULL, '2026-27', 'dead_money')")
        con.execute("CREATE TABLE silver_cap_players (player VARCHAR, salary BIGINT, team VARCHAR)")
        con.execute("INSERT INTO silver_cap_players VALUES ('Fallback Wing', 7000000, 'MEM')")
        _transaction_table(con)
        total, roster, dead = _payroll("MEM", con, "2026-27")
        assert total == 4_000_000
        assert roster == []
        assert len(dead) == 1
        assert dead[0]["player"] == "Dead Money Wing"
    finally:
        con.close()


def test_team_absent_from_salary_rows_falls_back_to_cap_players():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Other Player', 'BOS', 830001, 5000000, 5000000, "
            "5000000, NULL, '2026-27', 'roster')")
        con.execute("CREATE TABLE silver_cap_players (player VARCHAR, salary BIGINT, team VARCHAR)")
        con.execute("INSERT INTO silver_cap_players VALUES ('Fallback Wing', 7000000, 'DAL')")
        total, roster, dead = _payroll("DAL", con, "2026-27")
        assert total == 7_000_000
        assert [row["player"] for row in roster] == ["Fallback Wing"]
        assert dead == []
    finally:
        con.close()


def test_explicit_roster_annotation_is_authoritative_after_two_way_termination():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Resigned Wing", "MEM", 910001, 5_000_000, 5_000_000,
                 5_000_000, None, "2026-27", "roster"),
                ("Standard Grizzly", "MEM", 910002, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-19", "Waive", "resigned-wing", 910001,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies waived forward Resigned Wing.", "2026-27"),
                ("2026-10-21", "Signing", "resigned-wing", 910001,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Resigned Wing to a Two-Way Contract.",
                 "2026-27"),
                ("2026-11-05", "Waive", "resigned-wing", 910001,
                 "mavericks", 1610612742,
                 "Dallas Mavericks waived forward Resigned Wing.", "2026-27"),
                ("2026-11-10", "Signing", "resigned-wing", 910001,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed forward Resigned Wing.", "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
        base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
        assert total == 15_000_000
        assert [row["player"] for row in roster] == ["Resigned Wing", "Standard Grizzly"]
        assert len(dead) == 1
        assert dead[0]["player"] == "Resigned Wing"
        assert dead[0]["salary"] is None
        assert dead[0]["amount_unknown"] is True
        assert sheet["totals"]["2026-27"]["roster_payroll"] == 15_000_000
        assert sheet["totals"]["2026-27"]["dead_money"] == 0
        assert sheet["totals"]["2026-27"]["dead_money_detail"] == dead
        assert base["roster_payroll"] == 15_000_000
        assert base["dead_money"] == 0
        assert base["dead_money_detail"] == dead
    finally:
        con.close()


@pytest.mark.parametrize("intermediate_two_way", [False, True])
def test_same_team_waive_then_standard_resign_counts_current_row_and_discloses_prior_obligation(intermediate_two_way):
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Resigned Wing", "MEM", 910010, 5_000_000, 5_000_000,
                 5_000_000, None, "2026-27", None),
                ("Standard Grizzly", "MEM", 910011, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        rows = [
            ("2026-07-01", "Signing", "resigned-wing", 910010,
             "grizzlies", 1610612763,
             "Memphis Grizzlies signed forward Resigned Wing.", "2026-27"),
            ("2026-10-01", "Waive", "resigned-wing", 910010,
             "grizzlies", 1610612763,
             "Memphis Grizzlies waived forward Resigned Wing.", "2026-27"),
        ]
        if intermediate_two_way:
            rows.append(
                ("2026-10-05", "Signing", "resigned-wing", 910010,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed forward Resigned Wing to a Two-Way Contract.",
                 "2026-27"))
        rows.append(
            ("2026-11-01", "Signing", "resigned-wing", 910010,
             "grizzlies", 1610612763,
             "Memphis Grizzlies signed forward Resigned Wing.", "2026-27"))
        con.executemany("INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)", rows)
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
    finally:
        con.close()
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert total == 15_000_000
    assert {row["player"] for row in roster} == {"Resigned Wing", "Standard Grizzly"}
    assert len(dead) == 1
    assert dead[0]["player"] == "Resigned Wing"
    assert dead[0]["team"] == "MEM"
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True
    assert dead[0]["basis"] == "waived_standard_contract_before_same_team_resign_protection_unknown"
    assert sheet["totals"]["2026-27"]["roster_payroll"] == 15_000_000
    assert sheet["totals"]["2026-27"]["dead_money"] == 0
    assert sheet["totals"]["2026-27"]["dead_money_detail"] == dead
    assert base["roster_payroll"] == 15_000_000
    assert base["dead_money_detail"] == dead


def _resurrected_salary_table(con):
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, SALARY BIGINT, "
        "SALARY_2026_27 BIGINT, GUARANTEED BIGINT, SALARY_2027_28 BIGINT, "
        "_season VARCHAR, ROW_KIND VARCHAR, RESURRECTED BOOLEAN)")


def test_explicit_roster_resurrected_annotation_counts_roster_and_discloses_prior_obligation():
    con = duckdb.connect()
    try:
        _resurrected_salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?,?)",
            [
                ("Resurrected Wing", "MEM", 910020, 5_000_000, 5_000_000,
                 5_000_000, None, "2026-27", "roster", True),
                ("Standard Grizzly", "MEM", 910021, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster", False),
            ])
        _transaction_table(con)
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
    finally:
        con.close()
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert total == 15_000_000
    assert {row["player"] for row in roster} == {"Resurrected Wing", "Standard Grizzly"}
    assert len(dead) == 1
    assert dead[0]["player"] == "Resurrected Wing"
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True
    assert sheet["totals"]["2026-27"]["dead_money_detail"] == dead
    assert base["dead_money_detail"] == dead


def test_explicit_dead_row_suppresses_resurrected_unknown_inference():
    con = duckdb.connect()
    try:
        _resurrected_salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?,?)",
            [
                ("Resurrected Wing", "MEM", 910030, 3_000_000, 3_000_000,
                 3_000_000, None, "2026-27", "dead_money", False),
                ("Resurrected Wing", "MEM", 910030, 5_000_000, 5_000_000,
                 5_000_000, None, "2026-27", "roster", True),
                ("Standard Grizzly", "MEM", 910031, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster", False),
            ])
        _transaction_table(con)
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
    finally:
        con.close()
    expected = [{"player": "Resurrected Wing", "salary": 3_000_000, "team": "MEM"}]
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert total == 18_000_000
    assert {row["player"] for row in roster} == {"Resurrected Wing", "Standard Grizzly"}
    assert dead == expected
    assert sheet["totals"]["2026-27"]["dead_money_detail"] == expected
    assert base["dead_money_detail"] == expected


def test_unknown_row_kind_never_counts_roster_and_discloses_unknown_amount():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Unknown Wing", "MEM", 910040, 5_000_000, 5_000_000,
                 5_000_000, None, "2026-27", "unknown"),
                ("Standard Grizzly", "MEM", 910041, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
    finally:
        con.close()
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert total == 10_000_000
    assert [row["player"] for row in roster] == ["Standard Grizzly"]
    assert len(dead) == 1
    assert dead[0]["player"] == "Unknown Wing"
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True
    assert dead[0]["basis"] == "row_kind_unknown_protection_unknown"
    assert [row["player"] for row in sheet["players"]] == ["Standard Grizzly"]
    assert sheet["totals"]["2026-27"]["dead_money"] == 0
    assert sheet["totals"]["2026-27"]["dead_money_detail"] == dead
    assert base["dead_money_detail"] == dead


def test_in_memory_salary_warehouse_recomputes_payroll_after_mutation():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Mutable Wing', 'MEM', 910060, 10000000, 10000000, "
            "10000000, NULL, '2026-27', 'roster')")
        _transaction_table(con)
        assert _payroll("MEM", con, "2026-27")[0] == 10_000_000
        con.execute(
            "UPDATE silver_salaries SET SALARY = 5000000, "
            "SALARY_2026_27 = 5000000, GUARANTEED = 5000000")
        assert _payroll("MEM", con, "2026-27")[0] == 5_000_000
    finally:
        con.close()


def test_unannotated_stale_salary_schema_still_reconstructs_resurrection():
    con = duckdb.connect()
    try:
        con.execute(
            "CREATE TABLE silver_salaries ("
            "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, SALARY BIGINT, "
            "SALARY_2026_27 BIGINT, GUARANTEED BIGINT, SALARY_2027_28 BIGINT, _season VARCHAR)")
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?)",
            [
                ("Resigned Wing", "MEM", 910050, 5_000_000, 5_000_000,
                 5_000_000, None, "2026-27"),
                ("Standard Grizzly", "MEM", 910051, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27"),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-01", "Signing", "resigned-wing", 910050,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed forward Resigned Wing.", "2026-27"),
                ("2026-10-01", "Waive", "resigned-wing", 910050,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies waived forward Resigned Wing.", "2026-27"),
                ("2026-11-01", "Signing", "resigned-wing", 910050,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed forward Resigned Wing.", "2026-27"),
                ("2026-07-02", "Signing", "standard-grizzly", 910051,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed forward Standard Grizzly.", "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con, "2026-27")
    finally:
        con.close()
    assert total == 15_000_000
    assert {row["player"] for row in roster} == {"Resigned Wing", "Standard Grizzly"}
    assert len(dead) == 1
    assert dead[0]["amount_unknown"] is True


def test_two_way_formed_two_seasons_before_target_does_not_exclude_standard_row():
    con = duckdb.connect()
    try:
        _single_two_way_salary(con, "Expired Two Way")
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2024-08-15', 'Signing', 'expired-two-way', 820001, "
            "'mavericks', 1610612742, "
            "'Dallas Mavericks signed forward Expired Two Way to a Two-Way Contract.', "
            "'2024-25')")
        total, roster, dead = _payroll("DAL", con, "2026-27")
        assert total == 10_678_882
        assert {row["player"] for row in roster} == {"Expired Two Way", "Standard Mav"}
        assert dead == []
    finally:
        con.close()


@pytest.mark.parametrize("guaranteed,future", [(3_000_000, None), (8_000_000, 5_000_000)])
def test_terminated_row_with_unallocated_protection_is_disclosed_unknown(guaranteed, future):
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Protection Unknown", "MEM", 930001, 5_000_000, 5_000_000,
                 guaranteed, future, "2026-27", None),
                ("Standard Grizzly", "MEM", 930002, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-19", "Waive", "protection-unknown", 930001,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies waived forward Protection Unknown.", "2026-27"),
                ("2026-10-21", "Signing", "protection-unknown", 930001,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Protection Unknown to a Two-Way Contract.",
                 "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
        base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
        expected = {"player": "Protection Unknown", "salary": None, "team": "MEM",
                    "row_kind": "dead_money",
                    "basis": "waived_standard_contract_before_two_way_protection_unknown",
                    "amount_unknown": True}
        assert total == 10_000_000
        assert [row["player"] for row in roster] == ["Standard Grizzly"]
        assert dead == [expected]
        assert sheet["totals"]["2026-27"]["dead_money_detail"] == [expected]
        assert sheet["totals"]["2026-27"]["component_availability"]["dead_money"] is False
        assert base["dead_money_detail"] == [expected]
        assert base["dead_money"] == 0
    finally:
        con.close()


def test_explicit_dead_row_suppresses_inference_for_player_team_regardless_of_amount():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Corrected Dead", "MEM", 940001, 3_000_000, 3_000_000,
                 3_000_000, None, "2026-27", "dead_money"),
                ("Corrected Dead", "MEM", 940001, 4_000_000, 4_000_000,
                 4_000_000, None, "2026-27", None),
                ("Standard Grizzly", "MEM", 940002, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-19", "Waive", "corrected-dead", 940001,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies waived forward Corrected Dead.", "2026-27"),
                ("2026-10-21", "Signing", "corrected-dead", 940001,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Corrected Dead to a Two-Way Contract.",
                 "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
        base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
        expected = [{"player": "Corrected Dead", "salary": 3_000_000, "team": "MEM"}]
        assert total == 13_000_000
        assert [row["player"] for row in roster] == ["Standard Grizzly"]
        assert dead == expected
        assert sheet["totals"]["2026-27"]["dead_money_detail"] == expected
        assert base["dead_money_detail"] == expected
    finally:
        con.close()


def _movement_state(rows, player, player_id):
    con = duckdb.connect()
    try:
        _transaction_table(con)
        con.executemany("INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)", rows)
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        return two_way_state_for_record(states, player, player_id)
    finally:
        con.close()


def test_trade_transfers_active_two_way_so_new_team_waive_ends_it():
    state = _movement_state([
        ("2026-10-01", "Signing", "traded-two-way", 950001,
         "mavericks", 1610612742,
         "Dallas Mavericks signed guard Traded Two Way to a Two-Way Contract.", "2026-27"),
        ("2026-11-01", "Trade", "traded-two-way", 950001,
         "celtics", 1610612738,
         "Boston Celtics received guard Traded Two Way from Dallas Mavericks.", "2026-27"),
        ("2026-11-05", "Waive", "traded-two-way", 950001,
         "celtics", 1610612738,
         "Boston Celtics waived guard Traded Two Way.", "2026-27"),
    ], "Traded Two Way", 950001)
    assert state["active_team"] == ""
    assert state["two_way_end"]["kind"] == "waive"
    assert state["two_way_end"]["team"] == "BOS"


def test_waiver_claim_transfers_active_two_way_to_claiming_team():
    state = _movement_state([
        ("2026-10-01", "Signing", "claimed-two-way", 950002,
         "mavericks", 1610612742,
         "Dallas Mavericks signed guard Claimed Two Way to a Two-Way Contract.", "2026-27"),
        ("2026-11-01", "Waive", "claimed-two-way", 950002,
         "mavericks", 1610612742,
         "Dallas Mavericks waived guard Claimed Two Way.", "2026-27"),
        ("2026-11-03", "AwardOnWaivers", "claimed-two-way", 950002,
         "celtics", 1610612738,
         "Boston Celtics claimed guard Claimed Two Way off waivers.", "2026-27"),
    ], "Claimed Two Way", 950002)
    assert state["active_team"] == "BOS"
    assert state["active_date"] == "2026-10-01"
    assert state["two_way_end"] is None
    assert state["waives"][0]["claimed"] is True


def test_standard_waiver_claim_transfers_standard_state_and_blocks_dead_evidence():
    state = _movement_state([
        ("2026-07-01", "Signing", "claimed-standard", 950003,
         "grizzlies", 1610612763,
         "Memphis Grizzlies signed forward Claimed Standard.", "2026-27"),
        ("2026-10-19", "Waive", "claimed-standard", 950003,
         "grizzlies", 1610612763,
         "Memphis Grizzlies waived forward Claimed Standard.", "2026-27"),
        ("2026-10-21", "AwardOnWaivers", "claimed-standard", 950003,
         "celtics", 1610612738,
         "Boston Celtics claimed forward Claimed Standard off waivers.", "2026-27"),
        ("2026-11-01", "Signing", "claimed-standard", 950003,
         "mavericks", 1610612742,
         "Dallas Mavericks signed forward Claimed Standard to a Two-Way Contract.", "2026-27"),
    ], "Claimed Standard", 950003)
    assert state["active_team"] == "DAL"
    assert state["standard_team"] == ""
    assert state["terminations"] == []
    assert state["waives"][0]["claimed"] is True


def test_same_date_claim_pairs_with_waive_regardless_of_scan_order():
    base_rows = [
        ("2026-07-01", "Signing", "same-date-claim", 950004,
         "grizzlies", 1610612763,
         "Memphis Grizzlies signed forward Same Date Claim.", "2026-27"),
        ("2026-10-19", "AwardOnWaivers", "same-date-claim", 950004,
         "celtics", 1610612738,
         "Boston Celtics claimed forward Same Date Claim off waivers.", "2026-27"),
        ("2026-10-19", "Waive", "same-date-claim", 950004,
         "grizzlies", 1610612763,
         "Memphis Grizzlies waived forward Same Date Claim.", "2026-27"),
    ]
    outcomes = []
    for rows in (base_rows, list(reversed(base_rows))):
        outcomes.append(_movement_state(rows, "Same Date Claim", 950004))
    for state in outcomes:
        assert state["standard_team"] == "BOS"
        assert state["waives"][0]["claimed"] is True
        assert state["terminations"] == []


def test_two_way_waiver_does_not_feed_standard_termination_inference():
    state = _movement_state([
        ("2026-10-01", "Signing", "two-way-waived", 950005,
         "mavericks", 1610612742,
         "Dallas Mavericks signed guard Two Way Waived to a Two-Way Contract.", "2026-27"),
        ("2026-11-01", "Waive", "two-way-waived", 950005,
         "mavericks", 1610612742,
         "Dallas Mavericks waived guard Two Way Waived.", "2026-27"),
        ("2026-11-05", "Signing", "two-way-waived", 950005,
         "celtics", 1610612738,
         "Boston Celtics signed guard Two Way Waived to a Two-Way Contract.", "2026-27"),
    ], "Two Way Waived", 950005)
    assert state["active_team"] == "BOS"
    assert state["terminations"] == []


def _claim_ownership_con(final_waive=False):
    con = duckdb.connect()
    _salary_table(con)
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
        [
            ("Claimed Ownership", "BOS", 950006, 10_000_000, 10_000_000,
             20_000_000, 10_000_000, "2026-27", "roster"),
            ("Claimed Ownership", "LAL", 950006, 10_000_000, 10_000_000,
             20_000_000, 10_000_000, "2026-27", "roster"),
        ])
    _transaction_table(con)
    rows = [
        ("2026-07-01", "Signing", "claimed-ownership", 950006,
         "celtics", 1610612738,
         "Boston Celtics signed forward Claimed Ownership.", "2026-27"),
        ("2026-10-19", "Waive", "claimed-ownership", 950006,
         "celtics", 1610612738,
         "Boston Celtics waived forward Claimed Ownership.", "2026-27"),
        ("2026-10-21", "AwardOnWaivers", "claimed-ownership", 950006,
         "lakers", 1610612747,
         "Los Angeles Lakers claimed forward Claimed Ownership off waivers.", "2026-27"),
    ]
    if final_waive:
        rows.append(
            ("2026-11-01", "Waive", "claimed-ownership", 950006,
             "lakers", 1610612747,
             "Los Angeles Lakers waived forward Claimed Ownership.", "2026-27"))
    con.executemany("INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)", rows)
    return con


def _claimed_status_row(team):
    return {"PLAYER_NAME": "Claimed Ownership", "TEAM": team, "PLAYER_ID": 950006,
            "salary": 10_000_000, "SALARY_2026_27": 10_000_000,
            "GUARANTEED": 20_000_000, "SALARY_2027_28": 10_000_000,
            "_season": "2026-27", "ROW_KIND": "roster"}


def test_standard_waiver_claim_explicit_roster_rows_follow_claiming_team_ownership():
    con = _claim_ownership_con()
    try:
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Claimed Ownership", 950006)
        stale_status = salary_row_cap_status(_claimed_status_row("BOS"), state, "BOS", "2026-27")
        live_status = salary_row_cap_status(_claimed_status_row("LAL"), state, "LAL", "2026-27")
        bos_total, bos_roster, bos_dead = _payroll("BOS", con, "2026-27")
        lal_total, lal_roster, lal_dead = _payroll("LAL", con, "2026-27")
    finally:
        con.close()
    assert state["standard_team"] == "LAL"
    assert state["owner_team"] == "LAL"
    assert stale_status["standard_team_mismatch"] is True
    assert stale_status["counts_as_standard"] is False
    assert stale_status["dead_entry"] is None
    assert live_status["standard_team_mismatch"] is False
    assert live_status["counts_as_standard"] is True
    assert bos_total == 0
    assert bos_roster == []
    assert bos_dead == []
    assert lal_total == 10_000_000
    assert [row["player"] for row in lal_roster] == ["Claimed Ownership"]
    assert lal_dead == []


def test_expired_short_contract_does_not_evict_new_team_roster_row():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            ("Expired Chain", "NYK", 950010, 2_449_421, 2_449_421,
             2_449_421, None, "2026-27", "roster"))
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2025-07-07", "Signing", "expired-chain", 950010,
                 "pacers", 1610612754,
                 "Indiana Pacers signed forward Expired Chain to a Contract.", "2024-25"),
                ("2025-10-28", "Waive", "expired-chain", 950010,
                 "pacers", 1610612754,
                 "Indiana Pacers waived forward Expired Chain.", "2025-26"),
                ("2025-12-20", "Signing", "expired-chain", 950010,
                 "pacers", 1610612754,
                 "Indiana Pacers signed forward Expired Chain to a 10-Day Contract.", "2025-26"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Expired Chain", 950010)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Expired Chain", "TEAM": "NYK", "PLAYER_ID": 950010,
             "salary": 2_449_421, "SALARY_2026_27": 2_449_421,
             "_season": "2026-27", "ROW_KIND": "roster"},
            state, "NYK", "2026-27")
        total, roster, dead = _payroll("NYK", con, "2026-27")
    finally:
        con.close()
    assert state["owner_team"] == "IND"
    assert state["standard_team"] == ""
    assert state["standard_expired"] == {
        "team": "IND", "date": "2025-12-30", "formation_date": "2025-12-20"}
    assert status["standard_team_mismatch"] is False
    assert status["counts_as_standard"] is True
    assert total == 2_449_421
    assert [row["player"] for row in roster] == ["Expired Chain"]
    assert dead == []


def test_expired_two_way_ownership_does_not_evict_new_team_roster_row():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            ("Expired Two Way Owner", "NYK", 950011, 1_000_000, 1_000_000,
             1_000_000, None, "2026-27", "roster"))
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            ("2024-08-15", "Signing", "expired-two-way-owner", 950011,
             "mavericks", 1610612742,
             "Dallas Mavericks signed forward Expired Two Way Owner to a Two-Way Contract.",
             "2024-25"))
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Expired Two Way Owner", 950011)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Expired Two Way Owner", "TEAM": "NYK", "PLAYER_ID": 950011,
             "salary": 1_000_000, "SALARY_2026_27": 1_000_000,
             "_season": "2026-27", "ROW_KIND": "roster"},
            state, "NYK", "2026-27")
        total, roster, dead = _payroll("NYK", con, "2026-27")
    finally:
        con.close()
    assert state["owner_team"] == "DAL"
    assert state["active_team"] == "DAL"
    assert status["standard_team_mismatch"] is False
    assert status["counts_as_standard"] is True
    assert total == 1_000_000
    assert [row["player"] for row in roster] == ["Expired Two Way Owner"]
    assert dead == []


def test_claimed_contract_later_waived_by_claiming_team_leaves_waiving_team_clean():
    con = _claim_ownership_con(final_waive=True)
    try:
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Claimed Ownership", 950006)
        bos_status = salary_row_cap_status(_claimed_status_row("BOS"), state, "BOS", "2026-27")
        bos_total, bos_roster, bos_dead = _payroll("BOS", con, "2026-27")
        lal_total, lal_roster, lal_dead = _payroll("LAL", con, "2026-27")
    finally:
        con.close()
    assert state["owner_team"] == "LAL"
    assert [(row["team"], row["waive_date"]) for row in state["terminations"]] == [
        ("LAL", "2026-11-01")]
    assert bos_status["standard_team_mismatch"] is False
    assert bos_status["no_standard_roster"] is True
    assert bos_status["counts_as_standard"] is False
    assert bos_total == 0
    assert bos_roster == []
    assert bos_dead == []
    assert lal_total == 0
    assert lal_roster == []
    assert len(lal_dead) == 1
    assert lal_dead[0]["team"] == "LAL"
    assert lal_dead[0]["salary"] is None
    assert lal_dead[0]["amount_unknown"] is True


@pytest.mark.parametrize(
    "future,guaranteed,expected_salary,expected_total",
    [(None, 2_000_000, 2_000_000, 2_000_000),
     (2_000_000, 4_000_000, None, 0)])
def test_post_conversion_two_way_waive_uses_standard_dead_money_rules(
        future, guaranteed, expected_salary, expected_total):
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            ("Converted Then Waived", "DAL", 950007, 2_000_000, 2_000_000,
             guaranteed, future, "2026-27", "roster"))
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-01", "Signing", "converted-then-waived", 950007,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Converted Then Waived to a Two-Way Contract.",
                 "2026-27"),
                ("2026-10-01", "ContractConverted", "converted-then-waived", 950007,
                 "mavericks", 1610612742,
                 "Dallas Mavericks converted the contract of forward Converted Then Waived to an NBA Contract.",
                 "2026-27"),
                ("2026-11-01", "Waive", "converted-then-waived", 950007,
                 "mavericks", 1610612742,
                 "Dallas Mavericks waived forward Converted Then Waived.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Converted Then Waived", 950007)
        total, roster, dead = _payroll("DAL", con, "2026-27")
    finally:
        con.close()
    assert state["waives"][0]["contract_kind"] == "standard"
    assert state["terminations"][0]["team"] == "DAL"
    assert total == expected_total
    assert roster == []
    assert len(dead) == 1
    assert dead[0]["team"] == "DAL"
    assert dead[0]["salary"] == expected_salary
    if expected_salary is None:
        assert dead[0]["amount_unknown"] is True
    else:
        assert "amount_unknown" not in dead[0]


def _claim_conversion_reconstruction_bytes():
    con = duckdb.connect()
    try:
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-01", "Signing", "claimed-ownership", 950006,
                 "celtics", 1610612738,
                 "Boston Celtics signed forward Claimed Ownership.", "2026-27"),
                ("2026-10-19", "Waive", "claimed-ownership", 950006,
                 "celtics", 1610612738,
                 "Boston Celtics waived forward Claimed Ownership.", "2026-27"),
                ("2026-10-21", "AwardOnWaivers", "claimed-ownership", 950006,
                 "lakers", 1610612747,
                 "Los Angeles Lakers claimed forward Claimed Ownership off waivers.", "2026-27"),
                ("2026-11-01", "Waive", "claimed-ownership", 950006,
                 "lakers", 1610612747,
                 "Los Angeles Lakers waived forward Claimed Ownership.", "2026-27"),
                ("2026-07-01", "Signing", "converted-then-waived", 950007,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Converted Then Waived to a Two-Way Contract.",
                 "2026-27"),
                ("2026-10-01", "ContractConverted", "converted-then-waived", 950007,
                 "mavericks", 1610612742,
                 "Dallas Mavericks converted the contract of forward Converted Then Waived to an NBA Contract.",
                 "2026-27"),
                ("2026-11-01", "Waive", "converted-then-waived", 950007,
                 "mavericks", 1610612742,
                 "Dallas Mavericks waived forward Converted Then Waived.", "2026-27"),
                ("2026-07-01", "Signing", "traded-chain", 950008,
                 "hawks", 1610612737,
                 "Atlanta Hawks signed forward Traded Chain.", "2026-27"),
                ("2026-09-01", "Trade", "traded-chain", 950008,
                 "celtics", 1610612738,
                 "Boston Celtics received forward Traded Chain.", "2026-27"),
                ("2026-11-01", "Waive", "traded-chain", 950008,
                 "celtics", 1610612738,
                 "Boston Celtics waived forward Traded Chain.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        entries = states.get(("meta", "states"), [])
        payload = {
            "coverage": states.get(("meta", "transaction_coverage")),
            "entries": [
                {"ids": sorted(entry["ids"]), "names": sorted(entry["names"]),
                 "state": entry["state"]}
                for entry in entries
            ],
        }
        return json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode()
    finally:
        con.close()


def test_transaction_reconstruction_is_byte_identical_under_reseed():
    first = _claim_conversion_reconstruction_bytes()
    second = _claim_conversion_reconstruction_bytes()
    assert first == second
    assert hashlib.sha256(first).hexdigest() == hashlib.sha256(second).hexdigest()


def _horizon_two_way_con():
    con = duckdb.connect()
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, SALARY BIGINT, "
        "GUARANTEED BIGINT, SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, "
        "SALARY_2028_29 BIGINT, _season VARCHAR, ROW_KIND VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?,?)",
        [
            ("Expiring Two Way", "DAL", 960001, 2_000_000, 6_000_000,
             2_000_000, 2_000_000, 2_000_000, "2026-27", None),
            ("Standard Mav", "DAL", 960002, 10_000_000, 30_000_000,
             10_000_000, 10_000_000, 10_000_000, "2026-27", "roster"),
        ])
    _transaction_table(con)
    con.execute(
        "INSERT INTO silver_transactions VALUES "
        "('2026-10-01', 'Signing', 'expiring-two-way', 960001, "
        "'mavericks', 1610612742, "
        "'Dallas Mavericks signed forward Expiring Two Way to a Two-Way Contract.', "
        "'2026-27')")
    return con


def test_horizon_classification_expires_two_way_exclusion_by_salary_season():
    con = _horizon_two_way_con()
    try:
        sheet = cap_sheet_rows(con, "DAL", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "DAL", "season": "2026-27", "moves": []})
    finally:
        con.close()
    assert sheet["totals"]["2026-27"]["roster_payroll"] == 10_000_000
    assert sheet["totals"]["2027-28"]["roster_payroll"] == 10_000_000
    assert sheet["totals"]["2028-29"]["roster_payroll"] == 12_000_000
    player = next(row for row in sheet["players"] if row["player"] == "Expiring Two Way")
    years = {row["season"]: row for row in player["years"]}
    assert years["2026-27"]["counts_as_standard"] is False
    assert years["2027-28"]["counts_as_standard"] is False
    assert years["2028-29"]["counts_as_standard"] is True
    assert years["2028-29"]["salary"] == 2_000_000
    assert sheet["meta"]["players_inventory"] == {
        "semantics": "rows counting as standard in at least one horizon season",
        "per_season_field": "years[].counts_as_standard"}
    first = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    expiry = next(row for row in projection["seasons"] if row["season"] == "2028-29")
    assert first["roster_payroll"] == 10_000_000
    assert "Expiring Two Way" not in {row["player"] for row in first["players"]}
    assert expiry["roster_payroll"] == 12_000_000
    assert "Expiring Two Way" in {row["player"] for row in expiry["players"]}


def test_static_two_way_fallback_is_unknown_after_its_evidence_season():
    con = duckdb.connect()
    try:
        con.execute(
            "CREATE TABLE silver_salaries ("
            "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, SALARY BIGINT, "
            "GUARANTEED BIGINT, SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, "
            "SALARY_2028_29 BIGINT, _season VARCHAR, ROW_KIND VARCHAR)")
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?,?)",
            [
                ("Static Two Way", "SAC", 960003, 1_000_000, 3_000_000,
                 1_000_000, 1_000_000, 1_000_000, "2026-27", None),
                ("Standard King", "SAC", 960004, 8_000_000, 24_000_000,
                 8_000_000, 8_000_000, 8_000_000, "2026-27", "roster"),
            ])
        con.execute(
            "CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, PLAYER_ID BIGINT, TEAM VARCHAR, "
            "SALARY BIGINT, TWO_WAY BOOLEAN, TERMINATED BOOLEAN, _season VARCHAR)")
        con.execute(
            "INSERT INTO silver_contracts VALUES "
            "('Static Two Way', 960003, 'SAC', 1000000, TRUE, FALSE, '2026-27')")
        sheet = cap_sheet_rows(con, "SAC", "2026-27")
    finally:
        con.close()
    assert sheet["totals"]["2026-27"]["roster_payroll"] == 8_000_000
    assert sheet["totals"]["2028-29"]["roster_payroll"] == 9_000_000
    unknown = sheet["meta"].get("two_way_classification_unknown")
    assert unknown == [{"player": "Static Two Way", "seasons": ["2027-28", "2028-29"]}]


def test_unknown_transaction_formation_date_counts_row_and_marks_classification_unknown():
    state = {"active_team": "DAL", "active_date": "not-a-date"}
    assert active_two_way_for_season(state, "2026-27") is None
    status = salary_row_cap_status(
        {"PLAYER_NAME": "Malformed Date", "salary": 1_000_000}, state, "DAL", "2026-27")
    assert status["active_two_way"] is False
    assert status["counts_as_standard"] is True
    assert status["two_way_classification_unknown"] is True


@pytest.mark.parametrize("bad_date", [None, "not-a-date"])
def test_malformed_transaction_formation_date_disclosed_end_to_end(bad_date):
    con = duckdb.connect()
    try:
        _single_two_way_salary(con, "Malformed Date")
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [bad_date, "Signing", "malformed-date", 820001,
             "mavericks", 1610612742,
             "Dallas Mavericks signed forward Malformed Date to a Two-Way Contract.",
             "2026-27"])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Malformed Date", 820001)
        total, roster, _dead = _payroll("DAL", con, "2026-27")
        sheet = cap_sheet_rows(con, "DAL", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "DAL", "season": "2026-27", "moves": []})
    finally:
        con.close()
    assert state is not None
    assert state["active_team"] == "DAL"
    assert total == 10_678_882
    assert {row["player"] for row in roster} == {"Malformed Date", "Standard Mav"}
    assert sheet["totals"]["2026-27"]["roster_payroll"] == 10_678_882
    unknown = sheet["meta"].get("two_way_classification_unknown")
    assert unknown == [{"player": "Malformed Date", "seasons": ["2026-27", "2027-28"]}]
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert base["roster_payroll"] == 10_678_882
    assert any("two-way formation date is unknown for Malformed Date" in item
               for item in projection["disclosures"])


def test_contracts_fallback_does_not_rewrite_existing_transaction_chronology():
    con = duckdb.connect()
    try:
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2026-10-19', 'Waive', 'static-rewrite', 960005, "
            "'kings', 1610612758, 'Sacramento Kings waived guard Static Rewrite.', "
            "'2026-27')")
        con.execute(
            "CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, PLAYER_ID BIGINT, TEAM VARCHAR, "
            "SALARY BIGINT, TWO_WAY BOOLEAN, TERMINATED BOOLEAN, _season VARCHAR)")
        con.execute(
            "INSERT INTO silver_contracts VALUES "
            "('Static Rewrite', 960005, 'SAC', 1000000, TRUE, FALSE, '2026-27')")
        states = two_way_states(con, "2026-27", {"silver_transactions", "silver_contracts"})
        state = two_way_state_for_record(states, "Static Rewrite", 960005)
    finally:
        con.close()
    assert state["active_team"] == ""
    assert state["two_way_end"] is None
    assert state["waives"][0]["contract_kind"] == ""


@pytest.mark.parametrize("explicit_salary", [0, None])
def test_explicit_zero_or_null_dead_row_suppresses_inference_everywhere(explicit_salary):
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Corrected Zero", "MEM", 970001, explicit_salary, explicit_salary,
                 explicit_salary, None, "2026-27", "dead_money"),
                ("Corrected Zero", "MEM", 970001, 4_000_000, 4_000_000,
                 4_000_000, None, "2026-27", None),
                ("Standard Grizzly", "MEM", 970002, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-19", "Waive", "corrected-zero", 970001,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies waived forward Corrected Zero.", "2026-27"),
                ("2026-10-21", "Signing", "corrected-zero", 970001,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed forward Corrected Zero to a Two-Way Contract.",
                 "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
    finally:
        con.close()
    expected = {"player": "Corrected Zero", "salary": explicit_salary, "team": "MEM"}
    if explicit_salary is None:
        expected["amount_unknown"] = True
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert total == 10_000_000
    assert [row["player"] for row in roster] == ["Standard Grizzly"]
    assert dead == [expected]
    assert sheet["totals"]["2026-27"]["dead_money_detail"] == [expected]
    assert base["dead_money_detail"] == [expected]
    assert base["dead_money"] == 0


def test_dead_identity_uses_player_id_before_normalized_name_collision():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Gary Payton II", "MEM", 970102, 1_000_000, 1_000_000,
                 1_000_000, None, "2026-27", "dead_money"),
                ("Gary Payton", "MEM", 970101, 4_000_000, 4_000_000,
                 4_000_000, None, "2026-27", None),
                ("Standard Grizzly", "MEM", 970103, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-19", "Waive", "gary-payton", 970101,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies waived guard Gary Payton.", "2026-27"),
                ("2026-10-21", "Signing", "gary-payton", 970101,
                 "mavericks", 1610612742,
                 "Dallas Mavericks signed guard Gary Payton to a Two-Way Contract.",
                 "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con, "2026-27")
    finally:
        con.close()
    assert total == 15_000_000
    assert [row["player"] for row in roster] == ["Standard Grizzly"]
    assert {(row["player"], row["salary"]) for row in dead} == {
        ("Gary Payton II", 1_000_000), ("Gary Payton", 4_000_000)}


def test_transaction_state_identity_prefers_player_id_over_suffixless_name_collision():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Gary Payton II", "MEM", 2002, 2_000_000, 2_000_000,
                 2_000_000, None, "2026-27", None),
                ("Standard Grizzly", "MEM", 2003, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-01", "Signing", "gary-payton", 2001,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed guard Gary Payton to a Two-Way Contract.",
                 "2026-27"),
                ("2026-07-01", "Signing", "gary-payton-ii", 2002,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed guard Gary Payton II.", "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
    finally:
        con.close()
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert total == 12_000_000
    assert {row["player"] for row in roster} == {"Gary Payton II", "Standard Grizzly"}
    assert dead == []
    assert sheet["totals"]["2026-27"]["roster_payroll"] == 12_000_000
    assert base["roster_payroll"] == 12_000_000


def test_whitespace_padded_dead_money_kind_is_one_dead_component_everywhere():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Whitespace Dead", "MEM", 980001, 2_000_000, 2_000_000,
                 2_000_000, None, "2026-27", "\tdead-money\n"),
                ("Standard Grizzly", "MEM", 980002, 10_000_000, 10_000_000,
                 10_000_000, None, "2026-27", "roster"),
            ])
        _transaction_table(con)
        total, roster, dead = _payroll("MEM", con, "2026-27")
        sheet = cap_sheet_rows(con, "MEM", "2026-27")
        projection = project_cap_scenario(
            con, {"team": "MEM", "season": "2026-27", "moves": []})
    finally:
        con.close()
    expected = [{"player": "Whitespace Dead", "salary": 2_000_000, "team": "MEM"}]
    base = next(row for row in projection["seasons"] if row["season"] == "2026-27")
    assert total == 12_000_000
    assert [row["player"] for row in roster] == ["Standard Grizzly"]
    assert dead == expected
    assert [row["player"] for row in sheet["players"]] == ["Standard Grizzly"]
    assert sheet["totals"]["2026-27"]["roster_payroll"] == 10_000_000
    assert sheet["totals"]["2026-27"]["dead_money_detail"] == expected
    assert base["roster_payroll"] == 10_000_000
    assert base["dead_money_detail"] == expected


def test_standard_waive_without_later_two_way_creates_termination_and_unknown_dead_entry():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Rob Dillingham', 'CHA', 990001, 6000000, 6000000, "
            "3000000, NULL, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-01", "Signing", "rob-dillingham", 990001,
                 "hawks", 1610612737,
                 "Atlanta Hawks signed guard Rob Dillingham.", "2026-27"),
                ("2026-09-15", "Trade", "rob-dillingham", 990001,
                 "celtics", 1610612738,
                 "Boston Celtics received guard Rob Dillingham.", "2026-27"),
                ("2026-10-15", "Trade", "rob-dillingham", 990001,
                 "hornets", 1610612766,
                 "Charlotte Hornets received guard Rob Dillingham.", "2026-27"),
                ("2026-11-20", "Waive", "rob-dillingham", 990001,
                 "hornets", 1610612766,
                 "Charlotte Hornets waived guard Rob Dillingham.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Rob Dillingham", 990001)
        total, roster, dead = _payroll("CHA", con, "2026-27")
    finally:
        con.close()
    assert state["waives"][0]["contract_kind"] == "standard"
    assert [(row["team"], row["waive_date"]) for row in state["terminations"]] == [
        ("CHA", "2026-11-20")]
    assert state["standard_end"]["team"] == "CHA"
    assert total == 0
    assert roster == []
    assert len(dead) == 1
    assert dead[0]["player"] == "Rob Dillingham"
    assert dead[0]["team"] == "CHA"
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True


def test_inferred_dead_amount_uses_classified_season_salary_not_stale_base_salary():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Season Amount Wing', 'MEM', 990002, 6000000, 4000000, "
            "4000000, NULL, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-01", "Signing", "season-amount-wing", 990002,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies signed forward Season Amount Wing.", "2026-27"),
                ("2026-10-01", "Waive", "season-amount-wing", 990002,
                 "grizzlies", 1610612763,
                 "Memphis Grizzlies waived forward Season Amount Wing.", "2026-27"),
            ])
        total, roster, dead = _payroll("MEM", con)
    finally:
        con.close()
    assert total == 4_000_000
    assert roster == []
    assert len(dead) == 1
    assert dead[0]["salary"] == 4_000_000
    assert "amount_unknown" not in dead[0]


def test_pre_window_standard_waive_then_cross_team_signing_does_not_resurrect():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Damian Lillard", "MIL", 990011, 8_000_000, 8_000_000,
                 0, None, "2026-27", None),
                ("Damian Lillard", "POR", 990011, 12_000_000, 12_000_000,
                 12_000_000, None, "2026-27", None),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-10-01", "Waive", "damian-lillard", 990011,
                 "bucks", 1610612749,
                 "Milwaukee Bucks waived guard Damian Lillard.", "2026-27"),
                ("2026-10-05", "Signing", "damian-lillard", 990011,
                 "blazers", 1610612757,
                 "Portland Trail Blazers signed guard Damian Lillard.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Damian Lillard", 990011)
        mil_total, mil_roster, mil_dead = _payroll("MIL", con, "2026-27")
        por_total, por_roster, por_dead = _payroll("POR", con, "2026-27")
    finally:
        con.close()
    assert state["waives"][0]["contract_kind"] == ""
    assert [(row["team"], row["waive_date"]) for row in state["terminations"]] == [
        ("MIL", "2026-10-01")]
    assert state["resurrections"] == []
    assert mil_total == 0
    assert mil_roster == []
    assert len(mil_dead) == 1
    assert mil_dead[0]["team"] == "MIL"
    assert mil_dead[0]["salary"] is None
    assert mil_dead[0]["amount_unknown"] is True
    assert por_total == 12_000_000
    assert [row["player"] for row in por_roster] == ["Damian Lillard"]
    assert por_dead == []


def test_stale_transferred_duplicate_row_is_excluded_without_dead_money():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.executemany(
            "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
            [
                ("Transfer Wing", "ATL", 990021, None, None,
                 None, None, "2026-27", None),
                ("Transfer Wing", "BOS", 990021, 9_000_000, 9_000_000,
                 9_000_000, None, "2026-27", None),
            ])
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-01", "Signing", "transfer-wing", 990021,
                 "hawks", 1610612737,
                 "Atlanta Hawks signed forward Transfer Wing.", "2026-27"),
                ("2026-09-15", "Trade", "transfer-wing", 990021,
                 "celtics", 1610612738,
                 "Boston Celtics received forward Transfer Wing.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Transfer Wing", 990021)
        stale_status = salary_row_cap_status(
            {"PLAYER_NAME": "Transfer Wing", "salary": None}, state, "ATL", "2026-27")
        atl_total, atl_roster, atl_dead = _payroll("ATL", con, "2026-27")
        bos_total, bos_roster, bos_dead = _payroll("BOS", con, "2026-27")
        atl_sheet = cap_sheet_rows(con, "ATL", "2026-27")
    finally:
        con.close()
    assert state["standard_team"] == "BOS"
    assert stale_status["standard_team_mismatch"] is True
    assert stale_status["counts_as_standard"] is False
    assert atl_total == 0
    assert atl_roster == []
    assert atl_dead == []
    assert atl_sheet["players"] == []
    assert bos_total == 9_000_000
    assert [row["player"] for row in bos_roster] == ["Transfer Wing"]
    assert bos_dead == []


def test_pre_window_signing_with_positive_current_salary_and_no_negative_events_stays_roster():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Current Guard', 'CLE', 990031, 10000000, 10000000, "
            "10000000, 10000000, '2026-27', NULL)")
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2022-07-01', 'Signing', 'current-guard', 990031, "
            "'cavaliers', 1610612739, "
            "'Cleveland Cavaliers signed guard Current Guard.', '2022-23')")
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Current Guard", 990031)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Current Guard", "salary": 10_000_000}, state, "CLE", "2026-27")
        total, roster, dead = _payroll("CLE", con, "2026-27")
    finally:
        con.close()
    assert state is not None
    assert state["standard_team"] == "CLE"
    assert status["counts_as_standard"] is True
    assert status["standard_contract_classification_unknown"] is False
    assert total == 10_000_000
    assert [row["player"] for row in roster] == ["Current Guard"]
    assert dead == []


def test_carried_row_with_stale_base_salary_and_no_current_season_salary_is_unknown_excluded():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Legacy Positive Wing', 'CLE', 990032, 5000000, NULL, "
            "5000000, NULL, '2026-27', NULL)")
        row = {"PLAYER_NAME": "Legacy Positive Wing", "salary": 5_000_000,
               "SALARY": 5_000_000, "SALARY_2026_27": None,
               "_season": "2026-27"}
        status = salary_row_cap_status(row, None, "CLE", "2026-27")
        total, roster, dead = _payroll("CLE", con)
    finally:
        con.close()
    assert status["counts_as_standard"] is False
    assert status["standard_contract_classification_unknown"] is True
    assert total == 0
    assert roster == []
    assert dead == []


def test_flat_rate_row_without_contract_evidence_is_unknown_not_roster():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Current Guard', 'CLE', 990033, 10000000, 10000000, "
            "10000000, 10000000, '2026-27', NULL)")
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2026-07-01', 'Signing', 'covered-player', 990099, "
            "'cavaliers', 1610612739, "
            "'Cleveland Cavaliers signed guard Covered Player.', '2026-27')")
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Current Guard", "salary": 10_000_000,
             "SALARY": 10_000_000, "SALARY_2026_27": 10_000_000,
             "_season": "2026-27"},
            {"transaction_coverage_present": True}, "CLE", "2026-27")
        total, roster, dead = _payroll("CLE", con)
    finally:
        con.close()
    assert status["counts_as_standard"] is False
    assert status["standard_contract_classification_unknown"] is True
    assert total == 0
    assert roster == []
    assert dead == []


def test_empty_transaction_table_does_not_create_contract_coverage():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Contracted Player', 'BOS', 990042, 40000000, 40000000, "
            "40000000, 40000000, '2026-27', NULL)")
        _transaction_table(con)
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Contracted Player", 990042)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Contracted Player", "salary": 40_000_000,
             "SALARY": 40_000_000, "SALARY_2026_27": 40_000_000,
             "_season": "2026-27"},
            state, "BOS", "2026-27")
        total, roster, dead = _payroll("BOS", con, "2026-27")
    finally:
        con.close()
    assert state is None
    assert status["counts_as_standard"] is True
    assert status["standard_contract_classification_unknown"] is False
    assert total == 40_000_000
    assert [row["player"] for row in roster] == ["Contracted Player"]
    assert dead == []


def test_out_of_window_transactions_do_not_create_contract_coverage():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Contracted Player', 'BOS', 990043, 40000000, 40000000, "
            "40000000, 40000000, '2026-27', NULL)")
        _transaction_table(con)
        con.execute(
            "INSERT INTO silver_transactions VALUES "
            "('2017-07-01', 'Signing', 'old-covered-player', 990044, "
            "'celtics', 1610612738, "
            "'Boston Celtics signed guard Old Covered Player.', '2017-18')")
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Contracted Player", 990043)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Contracted Player", "salary": 40_000_000,
             "SALARY": 40_000_000, "SALARY_2026_27": 40_000_000,
             "_season": "2026-27"},
            state, "BOS", "2026-27")
        total, roster, dead = _payroll("BOS", con, "2026-27")
    finally:
        con.close()
    assert state is None
    assert status["counts_as_standard"] is True
    assert status["standard_contract_classification_unknown"] is False
    assert total == 40_000_000
    assert [row["player"] for row in roster] == ["Contracted Player"]
    assert dead == []


def test_no_state_without_positive_row_evidence_is_unknown_excluded_not_roster():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Legacy Wing', 'CLE', 990041, NULL, NULL, "
            "NULL, NULL, '2026-27', NULL)")
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Legacy Wing", "salary": None}, None, "CLE", "2026-27")
        total, roster, dead = _payroll("CLE", con, "2026-27")
    finally:
        con.close()
    assert status["counts_as_standard"] is False
    assert status["standard_contract_classification_unknown"] is True
    assert total == 0
    assert roster == []
    assert dead == []


def test_resurrecting_contract_waive_supersedes_resurrection():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Orlando Robinson', 'SAC', 990051, 4000000, 4000000, "
            "1000000, NULL, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-07-01", "Signing", "orlando-robinson", 990051,
                 "kings", 1610612758,
                 "Sacramento Kings signed center Orlando Robinson.", "2026-27"),
                ("2026-09-01", "Waive", "orlando-robinson", 990051,
                 "kings", 1610612758,
                 "Sacramento Kings waived center Orlando Robinson.", "2026-27"),
                ("2026-09-10", "Signing", "orlando-robinson", 990051,
                 "kings", 1610612758,
                 "Sacramento Kings signed center Orlando Robinson.", "2026-27"),
                ("2026-11-23", "Waive", "orlando-robinson", 990051,
                 "kings", 1610612758,
                 "Sacramento Kings waived center Orlando Robinson.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Orlando Robinson", 990051)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Orlando Robinson", "salary": 4_000_000,
             "GUARANTEED": 1_000_000}, state, "SAC", "2026-27")
        total, roster, dead = _payroll("SAC", con, "2026-27")
    finally:
        con.close()
    assert len(state["resurrections"]) == 1
    assert {row["waive_date"] for row in state["terminations"]} == {
        "2026-09-01", "2026-11-23"}
    assert status["counts_as_standard"] is False
    assert status["terminated_standard"] is True
    assert status["resurrected_standard"] is False
    assert total == 0
    assert roster == []
    assert len(dead) == 1
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True


def test_jordan_miller_same_team_conversion_resurrection_stays_roster_with_prior_unknown():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Jordan Miller', 'LAC', 990061, 5100000, 5100000, "
            "5100000, 5100000, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2025-03-01", "Signing", "jordan-miller", 990061,
                 "clippers", 1610612746,
                 "LA Clippers signed guard Jordan Miller.", "2024-25"),
                ("2025-07-08", "Waive", "jordan-miller", 990061,
                 "clippers", 1610612746,
                 "LA Clippers waived guard Jordan Miller.", "2025-26"),
                ("2025-07-28", "Signing", "jordan-miller", 990061,
                 "clippers", 1610612746,
                 "LA Clippers signed guard Jordan Miller to a Two-Way Contract.", "2025-26"),
                ("2026-02-18", "ContractConverted", "jordan-miller", 990061,
                 "clippers", 1610612746,
                 "LA Clippers converted the contract of guard Jordan Miller to an NBA Contract.", "2025-26"),
                ("2026-07-09", "Signing", "jordan-miller", 990061,
                 "clippers", 1610612746,
                 "LA Clippers signed guard Jordan Miller.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Jordan Miller", 990061)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Jordan Miller", "salary": 5_100_000,
             "GUARANTEED": 5_100_000, "SALARY_2027_28": 5_100_000},
            state, "LAC", "2026-27")
        total, roster, dead = _payroll("LAC", con, "2026-27")
    finally:
        con.close()
    assert len(state["resurrections"]) == 1
    assert status["counts_as_standard"] is True
    assert status["resurrected_standard"] is True
    assert total == 5_100_000
    assert [row["player"] for row in roster] == ["Jordan Miller"]
    assert len(dead) == 1
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True


def test_standard_evidence_window_covers_multiyear_contract_termination():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Ricky Rubio', 'CLE', 201937, 424672, 424672, "
            "424672, NULL, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2022-07-07", "Signing", "ricky-rubio", 201937,
                 "cavaliers", 1610612739,
                 "Cleveland Cavaliers signed guard Ricky Rubio to a Contract.", "2022-23"),
                ("2024-01-04", "Waive", "ricky-rubio", 201937,
                 "cavaliers", 1610612739,
                 "Cleveland Cavaliers waived guard Ricky Rubio.", "2023-24"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Ricky Rubio", 201937)
        total, roster, dead = _payroll("CLE", con, "2026-27")
    finally:
        con.close()
    assert state["terminations"] == [
        {"team": "CLE", "waive_date": "2024-01-04",
         "formation_team": "", "formation_date": ""}]
    assert total == 424672
    assert roster == []
    assert len(dead) == 1
    assert dead[0]["salary"] == 424672


def test_prewindow_live_standard_signing_counts_even_when_row_amount_is_missing():
    state = _movement_state([
        ("2022-10-16", "Signing", "brandon-clarke", 1629634,
         "grizzlies", 1610612763,
         "Memphis Grizzlies re-signed forward Brandon Clarke to a Rookie Scale Extension.",
         "2022-23"),
    ], "Brandon Clarke", 1629634)
    status = salary_row_cap_status(
        {"PLAYER_NAME": "Brandon Clarke", "salary": None,
         "SALARY": None, "SALARY_2026_27": None, "GUARANTEED": 12_500_000,
         "_season": "2026-27"},
        state, "MEM", "2026-27")
    assert state["standard_team"] == "MEM"
    assert status["counts_as_standard"] is True
    assert status["standard_contract_classification_unknown"] is False
    assert status["terminated_standard"] is False


def test_bamba_sequential_utah_stints_do_not_consume_noncausal_waives():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Mo Bamba', 'UTA', 1628964, 3286399, 3286399, "
            "6968390, 3681991, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2024-07-03", "Signing", "mo-bamba", 1628964,
                 "clippers", 1610612746,
                 "LA Clippers signed center Mo Bamba to a Contract.", "2024-25"),
                ("2025-02-01", "Trade", "mo-bamba", 1628964,
                 "jazz", 1610612762,
                 "Utah Jazz received center Mo Bamba from LA Clippers.", "2024-25"),
                ("2025-02-02", "Waive", "mo-bamba", 1628964,
                 "jazz", 1610612762,
                 "Utah Jazz waived center Mo Bamba.", "2024-25"),
                ("2025-03-10", "Signing", "mo-bamba", 1628964,
                 "pelicans", 1610612740,
                 "New Orleans Pelicans signed center Mo Bamba to a 10-Day Contract.", "2024-25"),
                ("2025-10-17", "Waive", "mo-bamba", 1628964,
                 "jazz", 1610612762,
                 "Utah Jazz waived center Mo Bamba.", "2025-26"),
                ("2025-12-29", "Signing", "mo-bamba", 1628964,
                 "raptors", 1610612761,
                 "Toronto Raptors signed center Mo Bamba to a Rest-of-Season Contract.", "2025-26"),
                ("2026-01-05", "Waive", "mo-bamba", 1628964,
                 "raptors", 1610612761,
                 "Toronto Raptors waived center Mo Bamba.", "2025-26"),
                ("2026-02-26", "Signing", "mo-bamba", 1628964,
                 "jazz", 1610612762,
                 "Utah Jazz signed center Mo Bamba to a 10-Day Contract.", "2025-26"),
                ("2026-03-08", "Signing", "mo-bamba", 1628964,
                 "jazz", 1610612762,
                 "Utah Jazz signed center Mo Bamba to a 10-Day Contract.", "2025-26"),
                ("2026-07-10", "Signing", "mo-bamba", 1628964,
                 "jazz", 1610612762,
                 "Utah Jazz signed center Mo Bamba to a Contract.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Mo Bamba", 1628964)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Mo Bamba", "salary": 3_286_399,
             "GUARANTEED": 6_968_390, "SALARY_2027_28": 3_681_991},
            state, "UTA", "2026-27")
        total, roster, dead = _payroll("UTA", con, "2026-27")
    finally:
        con.close()
    assert state["resurrections"] == []
    assert [(row["team"], row["waive_date"]) for row in state["terminations"]] == [
        ("UTA", "2025-02-02"), ("UTA", "2025-10-17"), ("TOR", "2026-01-05")]
    assert status["counts_as_standard"] is True
    assert status["terminated_standard"] is False
    assert status["resurrected_standard"] is False
    assert total == 3_286_399
    assert [row["player"] for row in roster] == ["Mo Bamba"]
    assert len(dead) == 1
    assert dead[0]["salary"] is None
    assert dead[0]["amount_unknown"] is True
    assert dead[0]["basis"] == "waived_standard_contract_before_later_same_team_contract_protection_unknown"


def test_active_two_way_state_is_bound_to_salary_row_team():
    con = duckdb.connect()
    try:
        _salary_table(con)
        con.execute(
            "INSERT INTO silver_salaries VALUES "
            "('Dillon Jones', 'PHI', 1641794, NULL, NULL, "
            "2449421, NULL, '2026-27', NULL)")
        _transaction_table(con)
        con.executemany(
            "INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)",
            [
                ("2026-01-20", "Signing", "dillon-jones", 1641794,
                 "knicks", 1610612752,
                 "New York Knicks signed forward Dillon Jones to a Two-Way Contract.", "2025-26"),
                ("2026-10-16", "Waive", "dillon-jones", 1641794,
                 "sixers", 1610612755,
                 "Philadelphia 76ers waived forward Dillon Jones.", "2026-27"),
            ])
        states = two_way_states(con, "2026-27", {"silver_transactions"})
        state = two_way_state_for_record(states, "Dillon Jones", 1641794)
        status = salary_row_cap_status(
            {"PLAYER_NAME": "Dillon Jones", "salary": None,
             "SALARY": None, "SALARY_2026_27": None, "_season": "2026-27"},
            state, "PHI", "2026-27")
        live_status = salary_row_cap_status(
            {"PLAYER_NAME": "Dillon Jones", "salary": 1_000_000,
             "SALARY": 1_000_000, "SALARY_2026_27": 1_000_000, "_season": "2026-27"},
            state, "NYK", "2026-27")
    finally:
        con.close()
    assert state["active_team"] == "NYK"
    assert status["active_two_way"] is False
    assert status["two_way_team_mismatch"] is True
    assert status["counts_as_standard"] is False
    assert live_status["active_two_way"] is True
    assert live_status["two_way_team_mismatch"] is False
    assert live_status["counts_as_standard"] is False


def test_prior_season_rest_of_season_standard_contract_expires_before_target_season():
    state = _movement_state([
        ("2026-02-08", "Signing", "moussa-diabate", 1631217,
         "hornets", 1610612766,
         "Charlotte Hornets re-signed forward Moussa Diabate to a Rest-of-Season Contract.",
         "2025-26"),
    ], "Moussa Diabate", 1631217)
    status = salary_row_cap_status(
        {"PLAYER_NAME": "Moussa Diabate", "salary": 2_461_462,
         "SALARY": 2_461_462, "SALARY_2026_27": 2_461_462,
         "_season": "2026-27"},
        state, "CHA", "2026-27")
    assert state["standard_team"] == ""
    assert state["standard_expired"] == {
        "team": "CHA", "date": "2026-06-30", "formation_date": "2026-02-08"}
    assert status["expired_standard_contract"] is True
    assert status["counts_as_standard"] is False
    assert status["terminated_standard"] is False
    assert status["dead_entry"] is None
