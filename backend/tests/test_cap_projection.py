import pytest


def memory_con(rows=None):
    import duckdb
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GUARANTEED BIGINT, "
        "SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, "
        "SALARY_2029_30 BIGINT, "
        "OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, OPTION_2028_29 VARCHAR, OPTION_2029_30 VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        rows if rows is not None else [
            ("Alpha", "TST", 1, 60_000_000,
             20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
            ("Bravo", "TST", 2, 30_000_000,
             10_000_000, 10_000_000, 10_000_000, None, None, None, None, None),
            ("Charlie", "OTH", 3, 48_000_000,
             12_000_000, 12_000_000, 12_000_000, 12_000_000, None, None, None, None),
        ])
    return con


def memory_extension_timeline_con():
    import duckdb
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GUARANTEED BIGINT, "
        "SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, SALARY_2029_30 BIGINT, "
        "SALARY_2030_31 BIGINT, OPTION_2027_28 VARCHAR, OPTION_2028_29 VARCHAR, "
        "OPTION_2029_30 VARCHAR, OPTION_2030_31 VARCHAR)")
    con.execute(
        "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ["Expiring", "TST", 1, 10_000_000,
         10_000_000, None, None, None, None, None, None, None])
    return con


def salary_row(player, team, player_id, guaranteed, salaries, row_kind="roster"):
    padded = list(salaries) + [None] * (4 - len(salaries))
    return (player, team, player_id, guaranteed, *padded,
            None, None, None, None, row_kind, "2026-27")


def memory_dead_con(rows, column_name="ROW_KIND"):
    import duckdb
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GUARANTEED BIGINT, "
        "SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, "
        "SALARY_2029_30 BIGINT, "
        "OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, OPTION_2028_29 VARCHAR, OPTION_2029_30 VARCHAR, "
        f"{column_name} VARCHAR, _season VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        rows)
    return con


def add_cap_lines(con, rows):
    con.execute(
        "CREATE TABLE silver_cap_room (TEAM VARCHAR, CAP_SEASON VARCHAR, "
        "PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, PROJECTED_APRON1 BIGINT, "
        "PROJECTED_APRON2 BIGINT)")
    con.executemany("INSERT INTO silver_cap_room VALUES (?, ?, ?, ?, ?, ?)", rows)


def project(con, moves, season="2026-27", team="TST"):
    from shared.tools.league.cap_projection import project_cap_scenario
    return project_cap_scenario(con, {"team": team, "season": season, "moves": moves})


def block(out, season):
    return next(s for s in out["seasons"] if s["season"] == season)


def test_baseline_no_moves_projects_warehouse_schedule_per_season():
    con = memory_con()
    try:
        out = project(con, [])
    finally:
        con.close()
    assert out["ok"] is True
    assert [s["season"] for s in out["seasons"]] == ["2026-27", "2027-28", "2028-29", "2029-30"]
    assert block(out, "2026-27")["pay_before"] == 30_000_000
    assert block(out, "2027-28")["pay_before"] == 30_000_000
    assert block(out, "2028-29")["pay_before"] == 30_000_000
    assert block(out, "2029-30")["pay_before"] == 0
    assert all(s["pay_after"] == s["pay_before"] for s in out["seasons"])


def test_projection_emits_cap_line_provenance_per_season_and_meta():
    con = memory_con()
    try:
        out = project(con, [])
    finally:
        con.close()
    first = block(out, "2026-27")
    future = block(out, "2027-28")
    assert first["cap_lines_exact"] is True
    assert first["cap_lines_source"]
    assert future["cap_lines_exact"] is False
    assert future["cap_lines_source"] == "growth_extrapolation"
    assert "not an official league figure" in future["cap_lines_approximation_basis"]
    meta = out["meta"]["cap_lines_by_season"]
    assert meta["2026-27"]["cap_lines_exact"] is True
    assert meta["2027-28"]["cap_lines_source"] == "growth_extrapolation"
    assert meta["2027-28"]["cap_lines_approximation_basis"] == future["cap_lines_approximation_basis"]


def test_projection_marks_warehouse_coverage_truncation_machine_readably():
    con = memory_con()
    try:
        con.execute("ALTER TABLE silver_salaries DROP COLUMN SALARY_2028_29")
        con.execute("ALTER TABLE silver_salaries DROP COLUMN SALARY_2029_30")
        out = project(con, [])
    finally:
        con.close()
    assert out["ok"] is True
    assert [s["season"] for s in out["seasons"]] == ["2026-27", "2027-28"]
    assert out["meta"]["requested_seasons"] == ["2026-27", "2027-28", "2028-29", "2029-30"]
    assert out["meta"]["coverage"] == ["2026-27", "2027-28"]
    assert out["meta"]["truncated_seasons"] == ["2028-29", "2029-30"]
    assert any("2028-29, 2029-30" in disclosure for disclosure in out["disclosures"])


def test_one_year_signing_reenters_free_agency_after_its_term():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 5_000_000, "season": "2027-28"}])
    finally:
        con.close()
    assert block(out, "2026-27")["pay_after"] == 30_000_000
    assert block(out, "2027-28")["pay_after"] == 35_000_000
    assert block(out, "2028-29")["pay_after"] == 35_000_000
    assert block(out, "2028-29")["cap_holds_after"] == 5_000_000
    assert block(out, "2028-29")["cap_hold_lifecycle_events"][0]["kind"] == "re_free_agency"
    assert any("one-year" in d for d in out["disclosures"])


def test_multi_year_signing_carries_salary_across_the_term():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 12_000_000, "years": 2,
                             "exception": "mle", "season": "2026-27"}])
    finally:
        con.close()
    assert block(out, "2026-27")["pay_after"] == 30_000_000 + 12_000_000
    assert block(out, "2027-28")["pay_after"] == 30_000_000 + 12_000_000
    assert block(out, "2028-29")["pay_after"] == 30_000_000 + 12_000_000
    assert block(out, "2028-29")["cap_holds_after"] == 12_000_000
    first_year = block(out, "2026-27")
    second_year = block(out, "2027-28")
    mle_first = next(e for e in first_year["exceptions"] if e["exception"] == "ntmle")
    assert mle_first["used"] == 12_000_000
    assert second_year["coverage_status"] == "beyond_coverage"
    assert second_year["exceptions"] == []
    assert first_year["roster_after"] == first_year["roster_before"] + 1
    assert second_year["roster_after"] == second_year["roster_before"] + 1
    assert block(out, "2028-29")["roster_after"] == block(out, "2028-29")["roster_before"]
    assert any("flat" in d for d in out["disclosures"])


def test_multi_year_signing_beyond_horizon_discloses_truncation():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 5_000_000, "years": 5,
                             "season": "2028-29"}])
    finally:
        con.close()
    assert block(out, "2028-29")["pay_after"] == 30_000_000 + 5_000_000
    assert block(out, "2029-30")["pay_after"] == 5_000_000
    assert any("horizon" in w for w in out["warnings"])


def rows_of(out, season):
    return {r["player"]: r for r in block(out, season)["players"]}


def test_trade_out_row_leaves_all_forward_seasons():
    con = memory_con()
    try:
        out = project(con, [{"kind": "trade_out", "player": "Alpha", "season": "2026-27"}])
    finally:
        con.close()
    for season in ("2026-27", "2027-28", "2028-29"):
        assert "Alpha" not in rows_of(out, season), f"Alpha row still present in {season}"
        assert "Bravo" in rows_of(out, season)


def test_trade_in_row_arrives_with_exact_salary_schedule():
    con = memory_con()
    try:
        out = project(con, [{"kind": "trade_in", "player": "Charlie", "season": "2026-27"}])
    finally:
        con.close()
    for season in ("2026-27", "2027-28", "2028-29", "2029-30"):
        row = rows_of(out, season).get("Charlie")
        assert row is not None, f"Charlie missing in {season}"
        assert row["salary"] == 12_000_000


def test_signing_row_carries_full_shape_across_the_term():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "label": "Demo Wing", "amount": 12_000_000,
                             "years": 2, "season": "2026-27"}])
    finally:
        con.close()
    row1 = rows_of(out, "2026-27").get("Demo Wing")
    row2 = rows_of(out, "2027-28").get("Demo Wing")
    assert row1 and row1["salary"] == 12_000_000
    assert row2 and row2["salary"] == 12_000_000
    assert "Demo Wing" not in rows_of(out, "2028-29")


def test_waive_removes_row_and_dead_money_never_appears_as_row():
    con = memory_con()
    try:
        out = project(con, [{"kind": "waive", "player": "Alpha", "season": "2026-27"}])
    finally:
        con.close()
    for season in ("2026-27", "2027-28", "2028-29"):
        rows = rows_of(out, season)
        assert "Alpha" not in rows, f"waived Alpha row present in {season}"
        assert all("dead" not in name.lower() for name in rows)


def test_declined_option_removes_row_from_that_season_forward():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, "player", None, None),
        ("Bravo", "TST", 2, 30_000_000,
         10_000_000, 10_000_000, 10_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": "Alpha", "exercise": False,
                             "season": "2027-28"}])
    finally:
        con.close()
    assert "Alpha" in rows_of(out, "2026-27")
    assert "Alpha" not in rows_of(out, "2027-28")
    assert "Alpha" not in rows_of(out, "2028-29")


def test_trade_out_removes_player_in_trade_season_and_forward():
    con = memory_con()
    try:
        out = project(con, [{"kind": "trade_out", "player": "Alpha", "season": "2026-27"}])
    finally:
        con.close()
    assert block(out, "2026-27")["pay_after"] == 10_000_000
    assert block(out, "2027-28")["pay_after"] == 10_000_000
    assert block(out, "2028-29")["pay_after"] == 10_000_000
    assert out["errors"] == []


def test_trade_in_adds_contract_schedule_in_trade_season_and_forward():
    con = memory_con()
    try:
        out = project(con, [{"kind": "trade_in", "player": "Charlie", "season": "2026-27"}])
    finally:
        con.close()
    assert block(out, "2026-27")["pay_after"] == 42_000_000
    assert block(out, "2027-28")["pay_after"] == 42_000_000
    assert block(out, "2028-29")["pay_after"] == 42_000_000
    assert block(out, "2029-30")["pay_after"] == 12_000_000


def test_acquired_contract_trade_out_composes_across_seasons():
    con = memory_con()
    try:
        out = project(con, [
            {"kind": "trade_in", "player": "Charlie", "season": "2026-27"},
            {"kind": "trade_out", "player": "Charlie", "season": "2027-28"},
        ])
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2026-27")["pay_after"] == 42_000_000
    assert block(out, "2027-28")["pay_after"] == 30_000_000
    assert block(out, "2028-29")["pay_after"] == 30_000_000
    assert block(out, "2029-30")["pay_after"] == 0
    assert "Charlie" in rows_of(out, "2026-27")
    for season in ("2027-28", "2028-29", "2029-30"):
        assert "Charlie" not in rows_of(out, season)


def test_scenario_signing_then_waive_produces_exact_dead_money():
    con = memory_con()
    try:
        out = project(con, [
            {"kind": "signing", "player": "Demo Wing", "amount": 12_000_000,
             "years": 2, "season": "2026-27"},
            {"kind": "waive", "player": "Demo Wing", "season": "2027-28"},
        ])
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2026-27")["pay_after"] == 42_000_000
    assert block(out, "2027-28")["pay_after"] == 42_000_000
    assert block(out, "2028-29")["pay_after"] == 30_000_000
    assert "Demo Wing" in rows_of(out, "2026-27")
    assert "Demo Wing" not in rows_of(out, "2027-28")
    waive = [effect for effect in block(out, "2027-28")["effects"]
             if effect["kind"] == "waive" and effect["delta"] > 0]
    assert waive and waive[0]["delta"] == 12_000_000
    assert waive[0]["exactness"] == "exact"


def test_scenario_signing_then_trade_out_removes_the_contract():
    con = memory_con()
    try:
        out = project(con, [
            {"kind": "signing", "player": "Demo Wing", "amount": 12_000_000,
             "years": 2, "season": "2026-27"},
            {"kind": "trade_out", "player": "Demo Wing", "season": "2027-28"},
        ])
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2026-27")["pay_after"] == 42_000_000
    assert block(out, "2027-28")["pay_after"] == 30_000_000
    assert block(out, "2028-29")["pay_after"] == 30_000_000
    assert "Demo Wing" in rows_of(out, "2026-27")
    for season in ("2027-28", "2028-29"):
        assert "Demo Wing" not in rows_of(out, season)


def test_acquired_contract_then_waive_composes_dead_money():
    con = memory_con()
    try:
        out = project(con, [
            {"kind": "trade_in", "player": "Charlie", "season": "2026-27"},
            {"kind": "waive", "player": "Charlie", "season": "2027-28"},
        ])
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2026-27")["pay_after"] == 42_000_000
    assert block(out, "2027-28")["pay_after"] == 42_000_000
    assert block(out, "2028-29")["pay_after"] == 42_000_000
    assert block(out, "2029-30")["pay_after"] == 12_000_000
    assert "Charlie" in rows_of(out, "2026-27")
    for season in ("2027-28", "2028-29", "2029-30"):
        assert "Charlie" not in rows_of(out, season)


def test_future_extension_is_terminated_with_an_outgoing_trade():
    con = memory_con()
    try:
        out = project(con, [
            {"kind": "extend", "player": "Alpha", "years": 2,
             "first_year_amount": 25_000_000, "season": "2026-27"},
            {"kind": "trade_out", "player": "Alpha", "season": "2027-28"},
        ])
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2027-28")["pay_after"] == 10_000_000
    assert block(out, "2028-29")["pay_after"] == 10_000_000
    assert block(out, "2029-30")["pay_after"] == 0
    assert "Alpha" not in rows_of(out, "2029-30")


def test_outgoing_resolution_uses_unique_prefix_only_in_scenario_team_context():
    rows = [
        ("Alpha Prime", "TST", 1, 10_000_000,
         10_000_000, None, None, None, None, None, None, None),
        ("Alpha Power", "OTH", 2, 20_000_000,
         20_000_000, None, None, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "trade_out", "player": "Alpha P", "season": "2026-27"}])
        non_prefix = project(con, [{"kind": "trade_out", "player": "Prime", "season": "2026-27"}])
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2026-27")["pay_after"] == 0
    assert non_prefix["errors"]
    assert "could not match Prime on TST" in non_prefix["errors"][0]["error"]


def test_outgoing_resolution_fails_closed_on_ambiguous_prefix():
    rows = [
        ("Alpha Prime", "TST", 1, 10_000_000,
         10_000_000, None, None, None, None, None, None, None),
        ("Alpha Power", "TST", 2, 10_000_000,
         10_000_000, None, None, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "trade_out", "player": "Alpha P", "season": "2026-27"}])
    finally:
        con.close()
    assert out["errors"]
    assert "ambiguous on TST" in out["errors"][0]["error"]
    assert block(out, "2026-27")["pay_after"] == 20_000_000
    assert "Alpha Prime" in rows_of(out, "2026-27")
    assert "Alpha Power" in rows_of(out, "2026-27")


def test_future_trade_applies_only_from_its_season():
    con = memory_con()
    try:
        out = project(con, [{"kind": "trade_out", "player": "Alpha", "season": "2027-28"}])
    finally:
        con.close()
    assert block(out, "2026-27")["pay_after"] == 30_000_000
    assert block(out, "2027-28")["pay_after"] == 10_000_000
    assert block(out, "2028-29")["pay_after"] == 10_000_000


def test_non_stretch_waive_leaves_dead_money_across_remaining_years():
    con = memory_con()
    try:
        out = project(con, [{"kind": "waive", "player": "Alpha", "season": "2026-27"}])
    finally:
        con.close()
    y1 = block(out, "2026-27")
    assert y1["pay_after"] == 10_000_000 + 20_000_000
    y2 = block(out, "2027-28")
    assert y2["pay_after"] == 10_000_000 + 20_000_000
    dead = [e for e in y2["effects"] if e["kind"] == "waive_dead"]
    assert dead and dead[0]["exactness"] == "exact"
    assert "fully protected salary schedule" in dead[0]["disclosure"]


def test_stretch_waive_spreads_installments_forward():
    con = memory_con()
    try:
        out = project(con, [{"kind": "waive", "player": "Bravo", "stretch": True, "season": "2026-27"}])
    finally:
        con.close()
    y1 = block(out, "2026-27")
    installments = [e for s in out["seasons"] for e in s["effects"] if e["kind"] == "waive_stretch"]
    assert installments, "stretch installments must project forward"
    assert all(e["delta"] == installments[0]["delta"] for e in installments)
    assert y1["pay_after"] < 30_000_000


def test_preexisting_dead_money_enters_baseline_with_exact_fixture_figures():
    rows = [
        salary_row("Roster Wing", "DAL", 1, 10_000_000, [10_000_000]),
        salary_row("Klay Thompson", "DAL", 2, 7_660_317, [7_660_317], "dead_money"),
        salary_row("Olivier-Maxence Prosper", "DAL", 3, 1_002_360, [1_002_360], "dead_money"),
    ]
    con = memory_dead_con(rows)
    try:
        out = project(con, [], team="DAL")
    finally:
        con.close()
    base = block(out, "2026-27")
    assert base["roster_payroll"] == 10_000_000
    assert base["dead_money"] == 8_662_677
    assert base["pay_before"] == 18_662_677
    assert base["pay_after"] == 18_662_677
    assert base["cap_room"] == base["lines"]["cap"] - 18_662_677
    assert base["state"]["room_apron2"] == base["lines"]["apron2"] - 18_662_677
    detail = {row["player"]: row["salary"] for row in base["dead_money_detail"]}
    assert detail == {"Klay Thompson": 7_660_317,
                      "Olivier-Maxence Prosper": 1_002_360}
    alias = {row["player"]: row["salary"] for row in base["dead_money_players"]}
    assert alias == detail
    assert [row["player"] for row in base["players"]] == ["Roster Wing"]
    assert base["roster_before"] == 1


@pytest.mark.parametrize("column_name,dead_kind", [
    ("ROW_KIND", "dead_money"),
    ("row_kind", "dead_money"),
    ("ROW_KIND", "DEAD_MONEY"),
])
def test_preexisting_dead_money_normalizes_row_kind_degradation(column_name, dead_kind):
    rows = [
        salary_row("Roster Player", "TST", 1, 10_000_000, [10_000_000]),
        salary_row("Dead Player", "TST", 2, 2_000_000, [2_000_000], dead_kind),
    ]
    con = memory_dead_con(rows, column_name)
    try:
        out = project(con, [])
    finally:
        con.close()
    base = block(out, "2026-27")
    assert base["roster_payroll"] == 10_000_000
    assert base["dead_money"] == 2_000_000
    assert base["pay_before"] == 12_000_000
    assert base["pay_after"] == 12_000_000
    assert base["dead_money_detail"] == [
        {"player": "Dead Player", "salary": 2_000_000, "team": "TST"},
    ]
    assert [row["player"] for row in base["players"]] == ["Roster Player"]


def test_dead_money_rows_follow_their_own_schedule_length():
    rows = [
        salary_row("Roster Wing", "DAL", 1, 30_000_000,
                   [10_000_000, 10_000_000, 10_000_000]),
        salary_row("Klay Thompson", "DAL", 2, 10_660_317,
                   [7_660_317, 3_000_000], "dead_money"),
        salary_row("Olivier-Maxence Prosper", "DAL", 3, 1_002_360,
                   [1_002_360], "dead_money"),
    ]
    con = memory_dead_con(rows)
    try:
        out = project(con, [], team="DAL")
    finally:
        con.close()
    assert block(out, "2026-27")["dead_money"] == 8_662_677
    assert block(out, "2026-27")["pay_before"] == 18_662_677
    assert block(out, "2027-28")["dead_money"] == 3_000_000
    assert block(out, "2027-28")["pay_before"] == 13_000_000
    assert block(out, "2028-29")["dead_money"] == 0
    assert block(out, "2028-29")["dead_money_detail"] == []
    assert block(out, "2028-29")["pay_before"] == 10_000_000


def test_dead_money_uses_only_the_latest_salary_snapshot():
    current = salary_row("Klay Thompson", "DAL", 2, 7_660_317, [7_660_317], "dead_money")
    stale = tuple(list(current[:-1]) + ["2025-26"])
    rows = [
        salary_row("Roster Wing", "DAL", 1, 10_000_000, [10_000_000]),
        current,
        stale,
    ]
    con = memory_dead_con(rows)
    try:
        out = project(con, [], team="DAL")
    finally:
        con.close()
    base = block(out, "2026-27")
    assert base["dead_money"] == 7_660_317
    assert base["pay_before"] == 17_660_317
    assert len(base["dead_money_detail"]) == 1


def test_dead_money_rows_do_not_count_as_roster_players():
    rows = [salary_row(f"Roster {i}", "DAL", i, 1_000_000, [1_000_000])
            for i in range(1, 15)]
    rows.extend([
        salary_row("Klay Thompson", "DAL", 20, 7_660_317, [7_660_317], "dead_money"),
        salary_row("Olivier-Maxence Prosper", "DAL", 21, 1_002_360, [1_002_360], "dead_money"),
    ])
    con = memory_dead_con(rows)
    try:
        out = project(con, [], team="DAL")
    finally:
        con.close()
    base = block(out, "2026-27")
    assert base["roster_before"] == 14
    assert base["roster_after"] == 14
    assert len(base["players"]) == 14
    assert base["roster_issues"] == []


def test_hypothetical_waive_dead_money_stacks_with_preexisting_dead_money_once():
    rows = [
        salary_row("Alpha", "TST", 1, 15_000_000, [10_000_000, 10_000_000]),
        salary_row("Klay Thompson", "TST", 2, 10_660_317,
                   [7_660_317, 3_000_000], "dead_money"),
    ]
    con = memory_dead_con(rows)
    try:
        out = project(con, [{"kind": "waive", "player": "Alpha", "season": "2026-27"}])
    finally:
        con.close()
    first = block(out, "2026-27")
    second = block(out, "2027-28")
    assert first["pay_before"] == 17_660_317
    assert first["pay_after"] == 17_660_317
    assert first["roster_after"] == 0
    assert second["dead_money"] == 3_000_000
    assert second["pay_before"] == 13_000_000
    assert second["pay_after"] == 8_000_000
    hypo = [e for e in second["effects"] if e["kind"] == "waive_dead"]
    assert len(hypo) == 1
    assert hypo[0]["delta"] == 5_000_000


def test_signing_beyond_cap_room_is_flagged_order_dependent():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Maxed", "TST", 2, 500_000_000,
         160_000_000, 160_000_000, 160_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "signing", "amount": 30_000_000, "season": "2026-27"}])
    finally:
        con.close()
    notes = block(out, "2026-27")["ordering_notes"]
    assert notes and "order-dependent" in notes[0]


def test_cross_season_continuation_counts_before_same_season_signing_in_either_input_order():
    rows = [
        ("Empty", "TST", 1, 0,
         None, None, None, None, None, None, None, None),
    ]
    con = memory_con(rows)
    add_cap_lines(con, [("TST", "2027-28", 160_000_000, 190_000_000,
                         200_000_000, 210_000_000)])
    one_year = {"kind": "signing", "player": "One Year Signing", "amount": 120_000_000,
                "years": 1, "season": "2027-28"}
    carryover = {"kind": "signing", "player": "Carryover Signing", "amount": 50_000_000,
                 "years": 3, "season": "2026-27"}
    try:
        forward = project(con, [one_year, carryover])
        reverse = project(con, [carryover, one_year])
    finally:
        con.close()
    for out, signing_move in ((forward, 0), (reverse, 1)):
        assert out["ok"] is True
        assert out["errors"] == []
        row = block(out, "2027-28")
        assert row["pay_after"] == 170_000_000
        assert row["cap_room"] == -10_000_000
        assert len(row["ordering_notes"]) == 1
        assert row["ordering_notes"][0].startswith(f"move {signing_move}:")
        assert "$120.0M" in row["ordering_notes"][0]
        assert "$110.0M" in row["ordering_notes"][0]


def test_cross_season_extension_counts_before_same_season_signing_in_either_input_order():
    rows = [
        ("Expiring", "TST", 1, 50_000_000,
         50_000_000, None, None, None, None, None, None, None),
    ]
    con = memory_con(rows)
    add_cap_lines(con, [("TST", "2027-28", 140_000_000, 170_000_000,
                         180_000_000, 190_000_000)])
    one_year = {"kind": "signing", "player": "One Year Signing", "amount": 120_000_000,
                "years": 1, "season": "2027-28"}
    extension = {"kind": "extend", "player": "Expiring", "years": 2,
                 "first_year_amount": 50_000_000, "season": "2026-27"}
    try:
        forward = project(con, [one_year, extension])
        reverse = project(con, [extension, one_year])
    finally:
        con.close()
    for out, signing_move in ((forward, 0), (reverse, 1)):
        assert out["ok"] is True
        assert out["errors"] == []
        row = block(out, "2027-28")
        assert row["pay_after"] == 170_000_000
        assert row["cap_room"] == -30_000_000
        assert len(row["ordering_notes"]) == 1
        assert row["ordering_notes"][0].startswith(f"move {signing_move}:")
        assert "$120.0M" in row["ordering_notes"][0]
        assert "$90.0M" in row["ordering_notes"][0]
        assert all("_origin_season" not in effect for effect in row["effects"])


def test_cross_season_trade_in_counts_before_same_season_signing_in_either_input_order():
    rows = [
        ("Empty", "TST", 1, 0,
         None, None, None, None, None, None, None, None),
        ("Incoming", "OTH", 2, 150_000_000,
         50_000_000, 50_000_000, 50_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    add_cap_lines(con, [("TST", "2027-28", 140_000_000, 170_000_000,
                         180_000_000, 190_000_000)])
    one_year = {"kind": "signing", "player": "One Year Signing", "amount": 120_000_000,
                "years": 1, "season": "2027-28"}
    trade = {"kind": "trade_in", "player": "Incoming", "season": "2026-27"}
    try:
        forward = project(con, [one_year, trade])
        reverse = project(con, [trade, one_year])
    finally:
        con.close()
    for out, signing_move in ((forward, 0), (reverse, 1)):
        assert out["ok"] is True
        assert out["errors"] == []
        row = block(out, "2027-28")
        assert row["pay_after"] == 170_000_000
        assert row["cap_room"] == -30_000_000
        assert len(row["ordering_notes"]) == 1
        assert row["ordering_notes"][0].startswith(f"move {signing_move}:")
        assert "$120.0M" in row["ordering_notes"][0]
        assert "$90.0M" in row["ordering_notes"][0]


def test_terminated_continuation_nets_to_zero_before_same_season_signing_room():
    rows = [
        ("Empty", "TST", 1, 0,
         None, None, None, None, None, None, None, None),
    ]
    con = memory_con(rows)
    add_cap_lines(con, [("TST", "2027-28", 140_000_000, 170_000_000,
                         180_000_000, 190_000_000)])
    moves = [
        {"kind": "signing", "player": "One Year Signing", "amount": 120_000_000,
         "years": 1, "season": "2027-28"},
        {"kind": "signing", "player": "Terminated Carryover", "amount": 50_000_000,
         "years": 2, "season": "2026-27"},
        {"kind": "trade_out", "player": "Terminated Carryover", "season": "2026-27"},
    ]
    try:
        out = project(con, moves)
    finally:
        con.close()
    assert out["ok"] is True
    assert out["errors"] == []
    row = block(out, "2027-28")
    assert row["pay_after"] == 120_000_000
    assert row["cap_room"] == 20_000_000
    assert row["ordering_notes"] == []


def test_partially_protected_waive_nets_start_of_season_state_in_either_input_order():
    rows = [
        ("Empty", "TST", 1, 0,
         None, None, None, None, None, None, None, None),
    ]
    con = memory_con(rows)
    add_cap_lines(con, [("TST", "2027-28", 140_000_000, 170_000_000,
                         180_000_000, 190_000_000)])
    one_year = {"kind": "signing", "player": "One Year Signing", "amount": 125_000_000,
                "years": 1, "season": "2027-28"}
    partial = {"kind": "signing", "player": "Partially Protected", "amount": 50_000_000,
               "years": 2, "season": "2026-27",
               "protection_schedule": {"2026-27": {"amount": 50_000_000},
                                       "2027-28": {"amount": 10_000_000}}}
    waive = {"kind": "waive", "player": "Partially Protected", "season": "2026-27"}
    try:
        forward = project(con, [one_year, partial, waive])
        reverse = project(con, [partial, waive, one_year])
    finally:
        con.close()
    for out in (forward, reverse):
        assert out["ok"] is True
        assert out["errors"] == []
        row = block(out, "2027-28")
        assert row["pay_after"] == 135_000_000
        assert row["cap_room"] == 5_000_000
        assert row["ordering_notes"] == []


def test_option_decline_nets_start_of_next_season_state_in_either_input_order():
    rows = [
        ("Opt", "TST", 1, 110_000_000,
         10_000_000, 50_000_000, 50_000_000, None, None, "player", None, None),
        ("Other", "TST", 2, 200_000_000,
         100_000_000, 100_000_000, 100_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    add_cap_lines(con, [("TST", "2027-28", 140_000_000, 170_000_000,
                         180_000_000, 190_000_000),
                        ("TST", "2028-29", 140_000_000, 170_000_000,
                         180_000_000, 190_000_000)])
    one_year = {"kind": "signing", "player": "One Year Signing", "amount": 35_000_000,
                "years": 1, "season": "2028-29"}
    decline = {"kind": "option_decision", "player": "Opt", "exercise": False,
               "season": "2027-28"}
    try:
        forward = project(con, [one_year, decline])
        reverse = project(con, [decline, one_year])
    finally:
        con.close()
    for out in (forward, reverse):
        assert out["ok"] is True
        assert out["errors"] == []
        row = block(out, "2028-29")
        assert row["pay_after"] == 135_000_000
        assert row["cap_room"] == 5_000_000
        assert row["ordering_notes"] == []


def test_trade_out_before_sign_opens_room_sign_before_trade_is_flagged():
    rows = [
        ("Alpha", "TST", 1, 30_000_000,
         30_000_000, 30_000_000, None, None, None, None, None, None),
        ("Maxed", "TST", 2, 500_000_000,
         140_000_000, 140_000_000, 140_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        trade_first = project(con, [
            {"kind": "trade_out", "player": "Alpha", "season": "2026-27"},
            {"kind": "signing", "amount": 20_000_000, "season": "2026-27"},
        ])
        sign_first = project(con, [
            {"kind": "signing", "amount": 20_000_000, "season": "2026-27"},
            {"kind": "trade_out", "player": "Alpha", "season": "2026-27"},
        ])
    finally:
        con.close()
    trade_notes = block(trade_first, "2026-27")["ordering_notes"]
    sign_notes = block(sign_first, "2026-27")["ordering_notes"]
    assert len(sign_notes) > len(trade_notes), (
        "signing before the salary-clearing trade must raise the ordering flag that trading first avoids")


def test_option_decline_removes_only_the_declined_season():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Opt", "TST", 2, 10_000_000,
         None, 10_000_000, None, None, None, "team", None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": "Opt", "exercise": False, "season": "2027-28"}])
    finally:
        con.close()
    assert block(out, "2026-27")["pay_after"] == 20_000_000
    assert block(out, "2027-28")["pay_after"] == 20_000_000
    assert block(out, "2028-29")["pay_after"] == 20_000_000


def test_moves_outside_horizon_error_honestly():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 1, "season": "2031-32"}])
    finally:
        con.close()
    assert out["errors"] and "outside the projection horizon" in out["errors"][0]["error"]


def test_exactness_labels_present_on_effects():
    con = memory_con()
    try:
        out = project(con, [
            {"kind": "trade_out", "player": "Alpha"},
            {"kind": "signing", "amount": 2_000_000},
        ])
    finally:
        con.close()
    for season in out["seasons"]:
        for effect in season["effects"]:
            assert effect["exactness"] in ("exact", "derived", "proxy", "unresolved")


def test_extend_stacks_after_contract_end_with_unvalidated_label():
    con = memory_con()
    try:
        out = project(con, [{"kind": "extend", "player": "Alpha", "years": 2,
                             "first_year_amount": 25_000_000, "season": "2026-27"}])
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2028-29")["pay_after"] == 30_000_000
    y4 = block(out, "2029-30")
    assert y4["pay_after"] == 25_000_000
    ext = [e for e in y4["effects"] if e["kind"] == "extend"]
    assert ext and ext[0]["exactness"] in ("exact", "derived")
    assert "first-year maximum validated" in ext[0]["disclosure"]


def test_extend_rejects_players_not_on_team():
    con = memory_con()
    try:
        out = project(con, [{"kind": "extend", "player": "Charlie", "years": 2,
                             "first_year_amount": 25_000_000}])
    finally:
        con.close()
    assert out["errors"] and "could not match" in out["errors"][0]["error"]


def test_extension_uses_scenario_contract_end_without_double_booking():
    con = memory_extension_timeline_con()
    try:
        out = project(con, [
            {"kind": "signing", "player": "Expiring", "label": "Expiring",
             "amount": 12_000_000, "years": 2, "season": "2028-29"},
            {"kind": "extend", "player": "Expiring", "years": 1,
             "first_year_amount": 20_000_000, "season": "2028-29"},
        ], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2028-29")["pay_after"] == 12_000_000
    signing_tail = block(out, "2029-30")
    assert signing_tail["pay_after"] == 12_000_000
    assert [row["player"] for row in signing_tail["players"]].count("Expiring") == 1
    assert rows_of(out, "2029-30")["Expiring"]["salary"] == 12_000_000
    assert not any(effect["kind"] == "extend" for effect in signing_tail["effects"])
    extension_year = block(out, "2030-31")
    assert extension_year["pay_after"] == 20_000_000
    assert [row["player"] for row in extension_year["players"]].count("Expiring") == 1
    assert rows_of(out, "2030-31")["Expiring"]["salary"] == 20_000_000
    assert_hold_lifecycle_reconciles(out)


def test_extension_of_expired_contract_is_rejected_as_incoherent():
    con = memory_extension_timeline_con()
    try:
        out = project(con, [{"kind": "extend", "player": "Expiring", "years": 1,
                             "first_year_amount": 20_000_000, "season": "2028-29"}],
                      season="2027-28")
    finally:
        con.close()
    assert any("cannot create a contract" in error["error"] for error in out["errors"])
    assert not any(effect["kind"] == "extend"
                   for season in out["seasons"] for effect in season["effects"])


def test_mle_signing_skips_room_check_and_triggers_hard_cap_state():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Maxed", "TST", 2, 500_000_000,
         160_000_000, 160_000_000, 160_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "signing", "amount": 13_000_000,
                             "exception": "mle", "season": "2026-27"}])
    finally:
        con.close()
    y1 = block(out, "2026-27")
    assert y1["ordering_notes"] == [], "exception signings are not room-checked"
    assert y1["hard_cap"] == "ntmle apron"
    assert y1["exception_usage"] == ["ntmle"]
    assert y1["hard_cap_violation"] == "" or "hard-capped" in y1["hard_cap_violation"]


def test_cap_room_signing_still_room_checked_by_default():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Maxed", "TST", 2, 500_000_000,
         160_000_000, 160_000_000, 160_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "signing", "amount": 13_000_000, "season": "2026-27"}])
    finally:
        con.close()
    assert block(out, "2026-27")["ordering_notes"], "default cap-room signings stay room-checked"


def test_unknown_exception_errors_honestly():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 1_000_000, "exception": "tpje"}])
    finally:
        con.close()
    assert out["errors"] and "unknown exception" in out["errors"][0]["error"]


def test_hard_cap_violation_fires_over_first_apron():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Maxed", "TST", 2, 800_000_000,
         200_000_000, 200_000_000, 200_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "signing", "amount": 13_000_000,
                             "exception": "mle", "season": "2026-27"}])
    finally:
        con.close()
    y1 = block(out, "2026-27")
    assert y1["pay_after"] == 233_000_000
    assert "hard-capped at the first apron" in y1["hard_cap_violation"]


def memory_con_with_holds(fa_rows):
    con = memory_con()
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    con.executemany("INSERT INTO silver_free_agents VALUES (?, ?, ?, ?, ?, ?, ?)", fa_rows)
    return con


def test_unresolved_cap_holds_persist_across_league_years():
    con = memory_con_with_holds([("Departed", "TST", "depart01", 2026, "ufa", 15_000_000, 20_000_000)])
    try:
        out = project(con, [])
    finally:
        con.close()
    assert out["ok"] is True
    base = block(out, "2026-27")
    assert base["pay_before"] == 50_000_000
    assert base["cap_holds"] == 20_000_000
    assert base["cap_hold_details"][0]["player"] == "Departed"
    assert base["cap_hold_details"][0]["amount"] == 20_000_000
    assert block(out, "2027-28")["pay_before"] == 50_000_000
    assert block(out, "2027-28")["cap_holds"] == 20_000_000
    assert block(out, "2028-29")["cap_holds"] == 20_000_000
    assert any("forward lifecycle ledger" in d for d in out["disclosures"])


def test_renounce_releases_hold_and_ordering_is_sensitive():
    con = memory_con_with_holds([("Departed", "TST", "depart01", 2026, "ufa", 15_000_000, 20_000_000)])
    try:
        room_before = 164_961_000 - 50_000_000
        signing = room_before + 10_000_000
        out = project(con, [
            {"kind": "renounce", "player": "Departed"},
            {"kind": "signing", "amount": signing},
        ])
        out_reversed = project(con, [
            {"kind": "signing", "amount": signing},
            {"kind": "renounce", "player": "Departed"},
        ])
    finally:
        con.close()
    base = block(out, "2026-27")
    renounce_effect = next(e for e in base["effects"] if e["kind"] == "renounce")
    assert renounce_effect["delta"] == -20_000_000
    assert base["ordering_notes"] == []
    reversed_base = block(out_reversed, "2026-27")
    assert len(reversed_base["ordering_notes"]) == 1
    assert "order-dependent" in reversed_base["ordering_notes"][0]


def test_renounce_without_hold_errors_honestly():
    con = memory_con()
    try:
        out = project(con, [{"kind": "renounce", "player": "Alpha"}])
    finally:
        con.close()
    assert any("no active cap hold" in e["error"] for e in out["errors"])


def test_renounce_in_forward_season_applies_where_the_hold_lives():
    con = memory_con_with_holds([("Departing", "TST", "depart02", 2027, "ufa", 15_000_000, 18_000_000)])
    try:
        out = project(con, [{"kind": "renounce", "player": "Departing", "season": "2027-28"}])
    finally:
        con.close()
    forward = block(out, "2027-28")
    assert forward["pay_before"] == 48_000_000
    assert forward["cap_holds"] == 18_000_000
    renounce_effect = next(e for e in forward["effects"] if e["kind"] == "renounce")
    assert renounce_effect["delta"] == -18_000_000
    assert forward["pay_after"] == 30_000_000
    assert out["errors"] == []


def test_renounce_in_forward_season_releases_the_persisted_hold():
    con = memory_con_with_holds([("Departed", "TST", "depart01", 2026, "ufa", 15_000_000, 20_000_000)])
    try:
        out = project(con, [{"kind": "renounce", "player": "Departed", "season": "2027-28"}])
    finally:
        con.close()
    assert out["errors"] == []
    forward = block(out, "2027-28")
    assert forward["cap_holds"] == 20_000_000
    assert forward["cap_holds_after"] == 0
    assert forward["pay_after"] == 30_000_000
    assert block(out, "2028-29").get("cap_holds", 0) == 0


def test_double_renounce_errors():
    con = memory_con_with_holds([("Departed", "TST", "depart01", 2026, "ufa", 15_000_000, 20_000_000)])
    try:
        out = project(con, [
            {"kind": "renounce", "player": "Departed"},
            {"kind": "renounce", "player": "Departed"},
        ])
    finally:
        con.close()
    assert any("already renounced" in e["error"] for e in out["errors"])


def test_exceptions_block_tracks_usage_and_remaining():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 10_000_000, "exception": "mle"}])
    finally:
        con.close()
    rows = {r["exception"]: r for r in block(out, "2026-27")["exceptions"]}
    assert rows["ntmle"]["amount"] == 15_044_000
    assert rows["ntmle"]["used"] == 10_000_000
    assert rows["ntmle"]["remaining"] == 5_044_000
    assert rows["ntmle"]["hard_caps"] is True
    assert rows["bae"]["used"] == 0
    assert rows["bae"]["hard_caps"] is False
    assert any("scenario moves only" in d for d in out["disclosures"])


def test_signing_above_exception_amount_is_flagged_not_spilled():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 20_000_000, "exception": "mle"}])
    finally:
        con.close()
    rows = {r["exception"]: r for r in block(out, "2026-27")["exceptions"]}
    assert rows["ntmle"]["exceeds"] == 20_000_000
    assert rows["ntmle"]["remaining"] == 0


def test_exceptions_suppressed_beyond_line_coverage():
    con = memory_con()
    try:
        out = project(con, [])
    finally:
        con.close()
    in_coverage = block(out, "2026-27")
    assert in_coverage["coverage_status"] == "lines_official"
    assert {r["exception"] for r in in_coverage["exceptions"]}
    for season in ("2027-28", "2028-29", "2029-30"):
        beyond = block(out, season)
        assert beyond["coverage_status"] == "beyond_coverage"
        assert beyond["lines"] is None
        assert beyond["cap_room"] is None
        assert beyond["state"] is None
        assert beyond["exceptions"] == []
        assert beyond["coverage_disclosure"]
        assert "projection of a projection" in beyond["coverage_disclosure"]
        assert beyond["pay_after"] is not None


def test_over_apron_marks_ntmle_unavailable():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 220_000_000, "exception": "bird"}])
    finally:
        con.close()
    rows = {r["exception"]: r for r in block(out, "2026-27")["exceptions"]}
    assert rows["ntmle"]["unavailable"] is True
    assert rows["bae"]["unavailable"] is True
    assert rows["room_exception"]["unavailable"] is False

def test_ntmle_signing_accepted_and_tracked_canonically():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 10_000_000, "exception": "ntmle"}])
    finally:
        con.close()
    assert out["errors"] == []
    rows = {r["exception"]: r for r in block(out, "2026-27")["exceptions"]}
    assert rows["ntmle"]["used"] == 10_000_000
    assert rows["ntmle"]["remaining"] == 15_044_000 - 10_000_000
    assert block(out, "2026-27")["exception_usage"] == ["ntmle"]


def test_legacy_mle_alias_normalizes_to_ntmle():
    con = memory_con()
    try:
        out = project(con, [{"kind": "signing", "amount": 10_000_000, "exception": "mle"}])
    finally:
        con.close()
    assert out["errors"] == []
    rows = {r["exception"]: r for r in block(out, "2026-27")["exceptions"]}
    assert rows["ntmle"]["used"] == 10_000_000
    assert block(out, "2026-27")["exception_usage"] == ["ntmle"]


def test_tmle_signing_tracked_and_hard_caps_at_second_apron_only():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         195_000_000, 195_000_000, 195_000_000, None, None, None, None, None),
        ("Maxed", "TST", 2, 500_000_000,
         15_000_000, 15_000_000, 15_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "signing", "amount": 5_000_000,
                             "exception": "tmle", "season": "2026-27"}])
    finally:
        con.close()
    y1 = block(out, "2026-27")
    assert y1["pay_after"] == 215_000_000
    exc = {r["exception"]: r for r in y1["exceptions"]}
    assert exc["tmle"]["used"] == 5_000_000
    assert exc["tmle"]["unavailable"] is False, "tmle survives between the aprons"
    assert exc["ntmle"]["unavailable"] is True, "ntmle dies above the first apron"
    assert y1["hard_cap_violation"] == "", "no violation while below the second apron"


def test_tmle_violation_fires_over_second_apron():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         210_000_000, 210_000_000, 210_000_000, None, None, None, None, None),
        ("Maxed", "TST", 2, 500_000_000,
         10_000_000, 10_000_000, 10_000_000, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "signing", "amount": 5_000_000,
                             "exception": "tmle", "season": "2026-27"}])
    finally:
        con.close()
    y1 = block(out, "2026-27")
    assert y1["pay_after"] == 225_000_000
    assert "hard-capped at the second apron" in y1["hard_cap_violation"]
    exc = {r["exception"]: r for r in y1["exceptions"]}
    assert exc["tmle"]["unavailable"] is True


def test_exception_amounts_carry_scaling_basis():
    con = memory_con()
    try:
        out = project(con, [])
    finally:
        con.close()
    rows = {r["exception"]: r for r in block(out, "2026-27")["exceptions"]}
    assert rows["ntmle"]["amount_basis"]
    assert rows["ntmle"]["amount"] == 15_044_000
    assert rows["tmle"]["amount"] == 6_064_000
    assert rows["room_exception"]["amount"] == 9_366_000


def test_trade_exceptions_disclosed_per_season_with_no_payroll_effect():
    con = memory_con()
    try:
        from shared.tools.league.cap_projection import project_cap_scenario
        tpes = [
            {"team": "TST", "amount": 10_534_956, "kind": "ordinary",
             "origin_year": 2026, "exactness": "scenario_derived"},
            {"team": "TST", "amount": 5_000_000, "kind": "ordinary",
             "origin_year": 2024, "exactness": "user_declared"},
            {"team": "OTH", "amount": 9_000_000, "kind": "ordinary",
             "origin_year": 2026, "exactness": "user_declared"},
        ]
        out = project_cap_scenario(con, {"team": "TST", "season": "2026-27", "moves": [], "tpes": tpes})
        first = block(out, "2026-27")
        disclosed = first.get("trade_exceptions") or []
        assert len(disclosed) == 2
        amounts = sorted(row["amount"] for row in disclosed)
        assert amounts == [5_000_000, 10_534_956]
        active = next(row for row in disclosed if row["amount"] == 10_534_956)
        assert active["status"] == "active"
        assert active["exactness"] == "scenario_derived"
        assert "no payroll effect" in active["note"]
        expired = next(row for row in disclosed if row["amount"] == 5_000_000)
        assert expired["status"] == "expired"
        plain = project(con, [])
        assert first["pay_after"] == block(plain, "2026-27")["pay_after"]
        later = block(out, "2028-29")
        later_amounts = sorted(row["amount"] for row in (later.get("trade_exceptions") or []))
        assert later_amounts == sorted(row["amount"] for row in disclosed)
    finally:
        con.close()


def memory_probe_hold_con(team="TST"):
    import duckdb
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, BREF_SLUG VARCHAR, "
        "GUARANTEED BIGINT, SALARY_2027_28 BIGINT, OPTION_2027_28 VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?)",
        [("Contracted Player", team, 1, "contr01", 40_000_000, 40_000_000, None),
         ("Veteran FA", team, 2, "vetfa01", 20_000_000, None, None),
         ("Max FA", team, 3, "maxfa01", 59_033_114, None, None),
         ("Option Player", team, 4, "optpl01", 42_000_000, 22_000_000, "player")])
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    con.executemany(
        "INSERT INTO silver_free_agents VALUES (?,?,?,?,?,?,?)",
        [("Veteran FA", team, "vetfa01", 2027, "ufa", 20_000_000, 30_000_000),
         ("Max FA", team, "maxfa01", 2027, "ufa", 59_033_114, 63_509_985),
         ("Option Player", team, "optpl01", 2027, "player_option", 20_000_000, 30_000_000)])
    con.execute(
        "CREATE TABLE silver_cap_room ("
        "TEAM VARCHAR, CAP_SEASON VARCHAR, PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, "
        "PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT, PLAYERS_UNDER_CONTRACT BIGINT, "
        "ROSTER_CHARGE_MINIMUM BIGINT)")
    con.execute(
        "INSERT INTO silver_cap_room VALUES (?,?,?,?,?,?,?,?)",
        [team, "2027-28", 181_457_100, 220_470_800, 229_916_500, 243_854_600, 8, 1_493_539])
    con.execute(
        "CREATE TABLE silver_hist_player_seasons ("
        "player_id BIGINT, player_name VARCHAR, team_abbreviation VARCHAR, season INTEGER)")
    service_rows = []
    for year in range(2023, 2028):
        service_rows.append((2, "Veteran FA", team, year))
        service_rows.append((4, "Option Player", team, year))
    for year in range(2018, 2028):
        service_rows.append((3, "Max FA", team, year))
    con.executemany("INSERT INTO silver_hist_player_seasons VALUES (?,?,?,?)", service_rows)
    return con


def add_probe_eto(con, team="TST"):
    con.execute(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?)",
        ["ETO Player", team, 5, "etopl01", 42_000_000, 22_000_000, "early-termination"])
    con.execute(
        "INSERT INTO silver_free_agents VALUES (?,?,?,?,?,?,?)",
        ["ETO Player", team, "etopl01", 2027, "early_termination", 20_000_000, 30_000_000])
    con.executemany(
        "INSERT INTO silver_hist_player_seasons VALUES (?,?,?,?)",
        [(5, "ETO Player", team, year) for year in range(2023, 2028)])


def memory_extension_hold_con():
    import duckdb
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, BREF_SLUG VARCHAR, "
        "GUARANTEED BIGINT, SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, "
        "OPTION_2027_28 VARCHAR, OPTION_2028_29 VARCHAR)")
    con.execute(
        "INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?)",
        ["Extend Me", "TST", 1, "extme01", 10_000_000, 10_000_000, None, None, None])
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    con.execute(
        "INSERT INTO silver_free_agents VALUES (?,?,?,?,?,?,?)",
        ["Extend Me", "TST", "extme01", 2028, "ufa", 10_000_000, 15_000_000])
    con.execute(
        "CREATE TABLE silver_cap_room ("
        "TEAM VARCHAR, CAP_SEASON VARCHAR, PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, "
        "PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT, PLAYERS_UNDER_CONTRACT BIGINT, "
        "ROSTER_CHARGE_MINIMUM BIGINT)")
    con.executemany(
        "INSERT INTO silver_cap_room VALUES (?,?,?,?,?,?,?,?)",
        [("TST", "2027-28", 181_457_100, 220_470_800, 229_916_500, 243_854_600, 8, 1_493_539),
         ("TST", "2028-29", 199_602_810, 242_517_880, 252_908_150, 268_240_060, 8, 1_642_893)])
    con.execute(
        "CREATE TABLE silver_hist_player_seasons ("
        "player_id BIGINT, player_name VARCHAR, team_abbreviation VARCHAR, season INTEGER)")
    con.executemany(
        "INSERT INTO silver_hist_player_seasons VALUES (?,?,?,?)",
        [(1, "Extend Me", "TST", year) for year in range(2024, 2029)])
    return con


def test_probe_baseline_uses_exact_active_hold_total_without_roster_charges():
    con = memory_probe_hold_con()
    try:
        out = project(con, [], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert len(out["seasons"]) == 1
    assert base["roster_payroll"] == 62_000_000
    assert base["cap_holds"] == 93_509_985
    assert base["pay_before"] == 155_509_985
    assert base["pay_after"] == 155_509_985


def test_probe_resigning_active_free_agent_extinguishes_matching_hold():
    con = memory_probe_hold_con()
    try:
        out = project(con, [{"kind": "signing", "player": "Veteran FA",
                             "label": "Veteran FA", "amount": 12_000_000}],
                      season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_before"] == 155_509_985
    assert base["pay_after"] == 137_509_985


def test_probe_resigning_cap_room_accounts_for_simultaneous_hold_extinction():
    con = memory_probe_hold_con()
    try:
        out = project(con, [{"kind": "signing", "player": "Veteran FA",
                             "label": "Veteran FA", "amount": 40_000_000}],
                      season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_after"] == 165_509_985
    assert base["ordering_notes"] == []


def test_probe_option_decline_activates_option_dependent_hold():
    con = memory_probe_hold_con()
    try:
        out = project(con, [{"kind": "option_decision", "player": "Option Player",
                             "exercise": False}], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_before"] == 155_509_985
    assert base["pay_after"] == 163_509_985


def test_probe_option_player_renounce_is_rejected_before_decline():
    con = memory_probe_hold_con()
    try:
        out = project(con, [{"kind": "renounce", "player": "Option Player"}],
                      season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert base["pay_before"] == 155_509_985
    assert base["pay_after"] == 155_509_985
    assert any("prior option decision decline" in e["error"] for e in out["errors"])
    assert not any(e["kind"] == "renounce" for e in base["effects"])


def test_season_holds_use_scenario_dependency_key_contract():
    from shared.tools.league.cap_hold_derivation import derive_cap_holds, hold_amount
    from shared.tools.league.cap_projection import _season_holds
    con = memory_probe_hold_con()
    try:
        payload = derive_cap_holds(con, 2027, "TST")
        holds = _season_holds(con, "TST", "2027-28")
    finally:
        con.close()
    assert payload["rows"]
    assert all("scenario_dependency" in row for row in payload["rows"])
    assert not any("dependency" in row for row in payload["rows"])
    assert {row["player"] for row in holds["rows"]} == {"Veteran FA", "Max FA"}
    assert sum(hold_amount(row) for row in holds["rows"]) == 93_509_985
    assert holds["total"] == 93_509_985


def test_single_season_projection_discloses_missing_incomplete_roster_charges():
    con = memory_probe_hold_con()
    try:
        out = project(con, [], season="2027-28")
    finally:
        con.close()
    assert len(out["seasons"]) == 1
    assert any("incomplete-roster minimum charges are not yet projected" in d
               for d in out["disclosures"])


def test_probe_early_termination_uses_pending_option_semantics():
    from shared.tools.league.cap_hold_derivation import derive_cap_holds
    con = memory_probe_hold_con()
    try:
        add_probe_eto(con)
        derived = derive_cap_holds(con, 2027, "TST")
        decline = project(con, [{"kind": "option_decision", "player": "ETO Player",
                                 "exercise": False}], season="2027-28")
        sign = project(con, [{"kind": "signing", "player": "ETO Player",
                              "label": "ETO Player", "amount": 12_000_000}],
                       season="2027-28")
    finally:
        con.close()
    row = next(row for row in derived["rows"] if row["player"] == "ETO Player")
    assert row["scenario_dependency"] == "option_decision_required"
    assert row["active_in_baseline"] is False
    declined = block(decline, "2027-28")
    assert decline["errors"] == []
    assert declined["pay_before"] == 177_509_985
    assert declined["pay_after"] == 185_509_985
    assert declined["pay_after"] - declined["pay_before"] == 8_000_000
    assert any(effect["kind"] == "option_cap_hold" and effect["delta"] == 30_000_000
               for effect in declined["effects"])
    unsigned = block(sign, "2027-28")
    assert unsigned["pay_after"] == unsigned["pay_before"]
    assert any("prior option decision decline" in error["error"]
               for error in sign["errors"])


def test_probe_ambiguous_short_name_signing_extinguishes_no_hold():
    con = memory_probe_hold_con()
    try:
        out = project(con, [{"kind": "signing", "player": "FA",
                             "label": "FA", "amount": 1_000_000}],
                      season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_after"] == 156_509_985
    assert not any(effect["kind"] == "cap_hold_extinguished"
                   for effect in base["effects"])


def test_probe_duplicate_option_decline_is_rejected_without_double_subtraction():
    con = memory_probe_hold_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Option Player", "exercise": False},
            {"kind": "option_decision", "player": "Option Player", "exercise": False},
        ], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert base["pay_after"] == 163_509_985
    assert sum(1 for effect in base["effects"] if effect["kind"] == "option_decision") == 1
    assert sum(1 for effect in base["effects"] if effect["kind"] == "option_cap_hold") == 1
    assert any("already declined" in error["error"] for error in out["errors"])


def test_option_decline_removes_forward_contract_salary_with_the_player_row():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Opt", "TST", 2, 30_000_000,
         None, 10_000_000, 10_000_000, None, None, "team", None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": "Opt",
                             "exercise": False, "season": "2027-28"}])
    finally:
        con.close()
    assert block(out, "2027-28")["pay_after"] == 20_000_000
    forward = block(out, "2028-29")
    assert forward["pay_after"] == 20_000_000
    assert [row["player"] for row in forward["players"]] == ["Alpha"]


def test_extension_extinguishes_the_matching_future_active_hold_once():
    con = memory_extension_hold_con()
    try:
        out = project(con, [{"kind": "extend", "player": "Extend Me", "years": 1,
                             "first_year_amount": 20_000_000, "season": "2027-28"}],
                      season="2027-28")
    finally:
        con.close()
    future = block(out, "2028-29")
    assert out["errors"] == []
    assert future["cap_holds"] == 19_000_000
    extinctions = [effect for effect in future["effects"]
                   if effect["kind"] == "cap_hold_extinguished"]
    assert len(extinctions) == 1
    assert extinctions[0]["delta"] == -19_000_000
    assert future["pay_after"] == 20_000_000


def test_signing_player_already_under_contract_is_rejected_as_incoherent():
    con = memory_probe_hold_con()
    try:
        out = project(con, [{"kind": "signing", "player": "Contracted Player",
                             "label": "Contracted Player", "amount": 5_000_000}],
                      season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert base["pay_after"] == base["pay_before"]
    assert [row["player"] for row in base["players"]].count("Contracted Player") == 1
    assert any("incoherent move" in error["error"]
               and "already under contract" in error["error"]
               for error in out["errors"])


def test_probe_decline_then_resign_extinguishes_option_hold_exactly_once():
    con = memory_probe_hold_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Option Player", "exercise": False},
            {"kind": "signing", "player": "Option Player",
             "label": "Option Player", "amount": 12_000_000},
        ], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_after"] == 145_509_985
    activated = [effect for effect in base["effects"] if effect["kind"] == "option_cap_hold"]
    extinguished = [effect for effect in base["effects"]
                    if effect["kind"] == "cap_hold_extinguished"]
    assert [effect["delta"] for effect in activated] == [30_000_000]
    assert [effect["delta"] for effect in extinguished] == [-30_000_000]


def test_probe_renounce_then_resign_does_not_release_the_hold_twice():
    con = memory_probe_hold_con()
    try:
        out = project(con, [
            {"kind": "renounce", "player": "Veteran FA"},
            {"kind": "signing", "player": "Veteran FA",
             "label": "Veteran FA", "amount": 12_000_000},
        ], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_after"] == 137_509_985
    assert [effect["kind"] for effect in base["effects"]] == ["renounce", "signing"]


def memory_forward_option_con():
    rows = [
        ("Contracted", "TST", 1, 120_000_000,
         None, 40_000_000, 40_000_000, 40_000_000, None, None, None, None),
        ("Depth", "TST", 2, 60_000_000,
         None, 20_000_000, 20_000_000, 20_000_000, None, None, None, None),
        ("Forward Opt", "TST", 3, 66_000_000,
         None, 22_000_000, 22_000_000, 22_000_000, None, "player", "player", None),
    ]
    return memory_con(rows)


def test_probe_decline_then_renounce_releases_only_the_activated_option_hold():
    con = memory_probe_hold_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Option Player", "exercise": False},
            {"kind": "renounce", "player": "Option Player"},
        ], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_after"] == 133_509_985
    assert [effect["kind"] for effect in base["effects"]] == [
        "option_decision", "option_cap_hold", "renounce"]


def test_probe_decline_early_termination_then_resign_preserves_exact_hold_math():
    con = memory_probe_hold_con()
    try:
        add_probe_eto(con)
        out = project(con, [
            {"kind": "option_decision", "player": "ETO Player", "exercise": False},
            {"kind": "signing", "player": "ETO Player", "label": "ETO Player",
             "amount": 12_000_000},
        ], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_before"] == 177_509_985
    assert base["pay_after"] == 167_509_985


def test_probe_exact_name_signings_extinguish_only_their_matching_holds():
    con = memory_probe_hold_con()
    try:
        out = project(con, [
            {"kind": "signing", "player": "Veteran FA", "label": "Veteran FA",
             "amount": 12_000_000},
            {"kind": "signing", "player": "Max FA", "label": "Max FA",
             "amount": 30_000_000},
        ], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert out["errors"] == []
    assert base["pay_after"] == 104_000_000
    extinguished = [effect for effect in base["effects"]
                    if effect["kind"] == "cap_hold_extinguished"]
    assert len(extinguished) == 2


def test_forward_duplicate_option_decline_is_rejected_with_single_effect_payroll():
    con = memory_forward_option_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Forward Opt",
             "exercise": False, "season": "2027-28"},
            {"kind": "option_decision", "player": "Forward Opt",
             "exercise": False, "season": "2028-29"},
        ], season="2027-28")
    finally:
        con.close()
    assert any("already declined" in error["error"] for error in out["errors"])
    for season in ("2027-28", "2028-29", "2029-30"):
        assert block(out, season)["pay_after"] == 60_000_000
        assert len(block(out, season)["players"]) == 2


def test_forward_decline_permits_later_resigning_with_coherent_payroll():
    con = memory_forward_option_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Forward Opt",
             "exercise": False, "season": "2027-28"},
            {"kind": "signing", "player": "Forward Opt", "label": "Forward Opt",
             "amount": 12_000_000, "season": "2028-29"},
        ], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2027-28")["pay_after"] == 60_000_000
    assert block(out, "2028-29")["pay_after"] == 72_000_000
    assert block(out, "2029-30")["pay_after"] == 72_000_000
    assert block(out, "2029-30")["cap_holds_after"] == 12_000_000
    assert rows_of(out, "2028-29")["Forward Opt"]["salary"] == 12_000_000
    assert "Forward Opt" not in rows_of(out, "2029-30")


def test_option_decline_requires_a_pending_option_year():
    con = memory_probe_hold_con()
    try:
        out = project(con, [{"kind": "option_decision", "player": "Contracted Player",
                             "exercise": False}], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert base["pay_after"] == 155_509_985
    assert not any(effect["kind"] == "option_decision" for effect in base["effects"])
    assert any("no player, team, or early-termination option" in error["error"]
               for error in out["errors"])


def test_projection_repeat_signing_same_player_is_rejected():
    con = memory_probe_hold_con()
    try:
        out = project(con, [
            {"kind": "signing", "player": "Veteran FA", "label": "Veteran FA",
             "amount": 12_000_000},
            {"kind": "signing", "player": "Veteran FA", "label": "Veteran FA",
             "amount": 5_000_000},
        ], season="2027-28")
    finally:
        con.close()
    base = block(out, "2027-28")
    assert base["pay_after"] == 137_509_985
    assert sum(effect["kind"] == "signing" for effect in base["effects"]) == 1
    assert [row["player"] for row in base["players"]].count("Veteran FA") == 1
    assert any("already under contract" in error["error"] for error in out["errors"])


def test_extension_created_contract_rejects_overlapping_later_signing():
    rows = [
        ("Expiring", "TST", 1, 10_000_000,
         None, 10_000_000, None, None, None, None, None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [
            {"kind": "extend", "player": "Expiring", "years": 2,
             "first_year_amount": 20_000_000, "season": "2027-28"},
            {"kind": "signing", "player": "Expiring", "label": "Expiring",
             "amount": 5_000_000, "years": 2, "season": "2028-29"},
        ], season="2027-28")
    finally:
        con.close()
    assert block(out, "2027-28")["pay_after"] == 10_000_000
    assert block(out, "2028-29")["pay_after"] == 20_000_000
    assert block(out, "2029-30")["pay_after"] == 20_000_000
    assert not any(effect["kind"] == "signing"
                   for season in out["seasons"] for effect in season["effects"])
    assert any("already under contract" in error["error"] for error in out["errors"])


def test_roster_after_counts_emitted_rows_throughout_a_mixed_chain():
    con = memory_con()
    try:
        out = project(con, [
            {"kind": "trade_out", "player": "Alpha", "season": "2026-27"},
            {"kind": "signing", "label": "Demo Wing", "amount": 4_000_000,
             "years": 2, "season": "2027-28"},
            {"kind": "waive", "player": "Bravo", "season": "2028-29"},
        ])
    finally:
        con.close()
    expected = {"2026-27": 1, "2027-28": 2, "2028-29": 1, "2029-30": 0}
    for season in out["seasons"]:
        assert season["roster_after"] == len(season["players"])
        assert season["roster_after"] == expected[season["season"]]


def memory_forward_option_hold_con():
    con = memory_forward_option_con()
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    con.execute(
        "INSERT INTO silver_free_agents VALUES (?,?,?,?,?,?,?)",
        ["Forward Opt", "TST", "fopt01", 2027, "player_option", 22_000_000, 30_000_000])
    return con


def memory_forward_active_hold_con():
    rows = [
        ("Anchor", "TST", 1, 160_000_000,
         40_000_000, 40_000_000, 40_000_000, 40_000_000, None, None, None, None),
        ("Depth", "TST", 2, 80_000_000,
         20_000_000, 20_000_000, 20_000_000, 20_000_000, None, None, None, None),
    ]
    con = memory_con(rows)
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    con.execute(
        "INSERT INTO silver_free_agents VALUES (?,?,?,?,?,?,?)",
        ["Expire C", "TST", "expc01", 2027, "ufa", 15_000_000, 20_000_000])
    return con


def player_rows_total(season_block):
    return sum(int(row.get("salary") or 0) for row in season_block["players"])


def assert_hold_lifecycle_reconciles(out):
    for season in out["seasons"]:
        assert season["pay_after"] == player_rows_total(season) + int(season.get("cap_holds_after") or 0)


def test_unresolved_forward_option_hold_persists_through_the_horizon():
    con = memory_forward_option_hold_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Forward Opt",
             "exercise": False, "season": "2027-28"},
        ], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2027-28")["cap_holds_after"] == 30_000_000
    for season in ("2027-28", "2028-29", "2029-30"):
        assert block(out, season)["pay_after"] == 90_000_000
        assert block(out, season)["cap_holds_after"] == 30_000_000
    assert block(out, "2028-29")["cap_holds"] == 30_000_000
    assert block(out, "2029-30")["cap_holds"] == 30_000_000
    assert_hold_lifecycle_reconciles(out)


def test_forward_decline_then_later_renounce_releases_the_persisted_hold():
    con = memory_forward_option_hold_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Forward Opt",
             "exercise": False, "season": "2027-28"},
            {"kind": "renounce", "player": "Forward Opt", "season": "2028-29"},
        ], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2028-29")["pay_after"] == 60_000_000
    assert block(out, "2028-29")["cap_holds_after"] == 0
    assert block(out, "2029-30").get("cap_holds", 0) == 0
    assert block(out, "2029-30")["pay_after"] == 60_000_000
    assert_hold_lifecycle_reconciles(out)


def test_forward_decline_then_sign_extinguishes_the_persisted_hold_once():
    con = memory_forward_option_hold_con()
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Forward Opt",
             "exercise": False, "season": "2027-28"},
            {"kind": "signing", "player": "Forward Opt", "label": "Forward Opt",
             "amount": 12_000_000, "season": "2028-29"},
        ], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == []
    extinctions = [effect for season in out["seasons"] for effect in season["effects"]
                   if effect["kind"] == "cap_hold_extinguished"]
    assert len(extinctions) == 1
    assert extinctions[0]["delta"] == -30_000_000
    assert block(out, "2028-29")["pay_after"] == 72_000_000
    assert block(out, "2029-30")["cap_hold_lifecycle_events"][0]["kind"] == "re_free_agency"
    assert_hold_lifecycle_reconciles(out)


def test_signing_active_hold_suppresses_static_rows_for_the_contract_term():
    con = memory_forward_active_hold_con()
    try:
        out = project(con, [
            {"kind": "signing", "player": "Expire C", "label": "Expire C",
             "amount": 7_000_000, "years": 2, "season": "2027-28"},
        ], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2027-28")["pay_after"] == 67_000_000
    assert block(out, "2028-29")["pay_after"] == 67_000_000
    assert block(out, "2028-29").get("cap_holds_after", 0) == 0
    detail = block(out, "2029-30")["cap_hold_details_after"][0]
    assert detail["amount"] == 7_000_000
    assert detail["re_free_agency"] is True
    assert_hold_lifecycle_reconciles(out)


def test_renounce_then_resign_adds_salary_without_a_spurious_extinction():
    con = memory_forward_active_hold_con()
    try:
        out = project(con, [
            {"kind": "renounce", "player": "Expire C", "season": "2027-28"},
            {"kind": "signing", "player": "Expire C", "label": "Expire C",
             "amount": 7_000_000, "season": "2028-29"},
        ], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == []
    assert block(out, "2027-28")["pay_after"] == 60_000_000
    assert block(out, "2028-29")["pay_after"] == 67_000_000
    assert not any(effect["kind"] == "cap_hold_extinguished"
                   for effect in block(out, "2028-29")["effects"])
    assert_hold_lifecycle_reconciles(out)


def _waiver_dead_deltas(season_block):
    return sum(int(effect["delta"]) for effect in season_block["effects"]
               if effect["kind"] in ("waive", "waive_dead", "waive_stretch")
               and int(effect["delta"]) > 0)


def test_declared_partial_protection_schedule_allocates_exactly_across_seasons():
    rows = [("Protected", "TST", 1, 30_000_000,
             12_000_000, 14_000_000, 16_000_000, None,
             None, None, None, None)]
    con = memory_con(rows)
    try:
        move = {"kind": "waive", "player": "Protected", "season": "2026-27",
                "protection_schedule": {"2026-27": 8_000_000,
                                        "2027-28": 10_000_000,
                                        "2028-29": 12_000_000}}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    assert _waiver_dead_deltas(block(out, "2026-27")) == 8_000_000
    assert _waiver_dead_deltas(block(out, "2027-28")) == 10_000_000
    assert _waiver_dead_deltas(block(out, "2028-29")) == 12_000_000
    for season in ("2026-27", "2027-28", "2028-29"):
        dead_effects = [effect for effect in block(out, season)["effects"]
                        if effect["kind"] in ("waive", "waive_dead") and effect["delta"] > 0]
        assert dead_effects and all(effect["exactness"] == "exact" for effect in dead_effects)


def test_setoff_uses_termination_minimum_offset_and_reduces_each_dead_year():
    rows = [("Setoff", "TST", 1, 20_000_000,
             10_000_000, 10_000_000, None, None,
             None, None, None, None)]
    con = memory_con(rows)
    try:
        move = {"kind": "waive", "player": "Setoff", "season": "2026-27",
                "subsequent_compensation": 4_185_116,
                "years_of_service_at_termination": 3}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    for season in ("2026-27", "2027-28"):
        reductions = [effect for effect in block(out, season)["effects"]
                      if effect["kind"] == "setoff"]
        assert [effect["delta"] for effect in reductions] == [-1_000_000]
        assert reductions[0]["exactness"] == "exact"
        assert "$2,185,116" in reductions[0]["disclosure"]
        assert block(out, season)["pay_after"] == 9_000_000


def test_later_setoff_move_applies_only_from_its_season_forward():
    rows = [("Setoff", "TST", 1, 20_000_000,
             10_000_000, 10_000_000, None, None,
             None, None, None, None)]
    con = memory_con(rows)
    try:
        moves = [{"kind": "waive", "player": "Setoff", "season": "2026-27"},
                 {"kind": "setoff", "player": "Setoff", "season": "2027-28",
                  "subsequent_compensation": 4_185_116,
                  "years_of_service_at_termination": 3}]
        out = project(con, moves)
    finally:
        con.close()
    assert out["errors"] == []
    assert not any(effect["kind"] == "setoff" for effect in block(out, "2026-27")["effects"])
    reductions = [effect for effect in block(out, "2027-28")["effects"]
                  if effect["kind"] == "setoff"]
    assert [effect["delta"] for effect in reductions] == [-1_000_000]
    assert block(out, "2027-28")["pay_after"] == 9_000_000


def test_setoff_applies_to_preexisting_known_dead_money_rows():
    rows = [salary_row("Dead Wing", "TST", 1, 20_000_000,
                       [10_000_000, 10_000_000], "dead_money")]
    con = memory_dead_con(rows)
    try:
        move = {"kind": "setoff", "player": "Dead Wing", "season": "2026-27",
                "subsequent_compensation": 4_185_116,
                "years_of_service_at_termination": 3,
                "termination_season": "2026-27"}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    for season in ("2026-27", "2027-28"):
        reductions = [effect for effect in block(out, season)["effects"]
                      if effect["kind"] == "setoff"]
        assert [effect["delta"] for effect in reductions] == [-1_000_000]
        assert block(out, season)["pay_after"] == 9_000_000


def _setoff_reductions(season_block):
    return sum(-int(effect["delta"]) for effect in season_block["effects"]
               if effect["kind"] == "setoff")


def test_stretched_setoff_is_calculated_before_stretch_then_distributed_evenly():
    rows = [("Setoff", "TST", 1, 20_000_000,
             10_000_000, 10_000_000, None, None,
             None, None, None, None)]
    con = memory_con(rows)
    try:
        move = {"kind": "waive", "player": "Setoff", "season": "2026-27",
                "stretch": True, "subsequent_compensation": 4_185_116,
                "subsequent_contract_years": 2,
                "years_of_service_at_termination": 3}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    assert [_setoff_reductions(block(out, season)) for season in
            ("2026-27", "2027-28", "2028-29", "2029-30")] == [
                400_000, 400_000, 400_000, 400_000]


def test_stretched_setoff_ignores_compensation_after_original_contract_term():
    rows = [("Setoff", "TST", 1, 20_000_000,
             10_000_000, 10_000_000, None, None,
             None, None, None, None)]
    con = memory_con(rows)
    try:
        move = {"kind": "waive", "player": "Setoff", "season": "2026-27",
                "stretch": True,
                "subsequent_compensation_by_season": {
                    "2026-27": 4_185_116, "2027-28": 4_185_116,
                    "2028-29": 4_185_116, "2029-30": 4_185_116},
                "years_of_service_at_termination": 3}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    assert [_setoff_reductions(block(out, season)) for season in
            ("2026-27", "2027-28", "2028-29", "2029-30")] == [
                400_000, 400_000, 400_000, 400_000]


def test_stretched_setoff_uses_pre_stretch_protection_shape():
    rows = [("Shaped", "TST", 1, 20_000_000,
             12_000_000, 14_000_000, None, None,
             None, None, None, None)]
    con = memory_con(rows)
    try:
        move = {"kind": "waive", "player": "Shaped", "season": "2026-27",
                "stretch": True,
                "protection_schedule": {"2026-27": 6_000_000, "2027-28": 14_000_000},
                "subsequent_compensation_by_season": {
                    "2026-27": 2_185_116, "2027-28": 4_185_116},
                "years_of_service_at_termination": 3}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    assert [_setoff_reductions(block(out, season)) for season in
            ("2026-27", "2027-28", "2028-29", "2029-30")] == [
                200_000, 200_000, 200_000, 200_000]


def test_stretched_setoff_uses_full_installment_count_beyond_visible_horizon():
    rows = [("LongStretch", "TST", 1, 30_000_000,
             10_000_000, 10_000_000, 10_000_000, None,
             None, None, None, None)]
    con = memory_con(rows)
    try:
        move = {"kind": "waive", "player": "LongStretch", "season": "2026-27",
                "stretch": True, "subsequent_compensation": 4_185_116,
                "subsequent_contract_years": 3,
                "years_of_service_at_termination": 3}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    assert [_setoff_reductions(block(out, season)) for season in
            ("2026-27", "2027-28", "2028-29", "2029-30")] == [
                428_571, 428_571, 428_571, 428_571]
    assert [_waiver_dead_deltas(block(out, season)) for season in
            ("2026-27", "2027-28", "2028-29", "2029-30")] == [
                4_285_714, 4_285_714, 4_285_714, 4_285_714]
    assert any("beyond the projection horizon" in warning for warning in out["warnings"])


def test_installment_shares_conserve_exact_reduction_across_full_series():
    from shared.tools.league.cap_projection_moves import _installment_shares
    shares = _installment_shares(3_000_000, 7)
    assert shares == [428_571, 428_571, 428_571, 428_571,
                      428_572, 428_572, 428_572]
    assert sum(shares) == 3_000_000


def test_successive_termination_setoff_excess_passes_in_order():
    rows = [
        salary_row("Successive", "TST", 60, 1_000_000,
                   [None, 500_000, 500_000], "dead_money"),
        salary_row("Successive", "TST", 61, 10_000_000,
                   [None, 10_000_000], "roster"),
    ]
    con = memory_dead_con(rows)
    try:
        moves = [
            {"kind": "waive", "player": "Successive", "season": "2027-28",
             "protection_schedule": {"2027-28": 10_000_000}},
            {"kind": "setoff", "player": "Successive", "season": "2027-28",
             "subsequent_compensation_by_season": {"2027-28": 4_185_116},
             "years_of_service_at_termination": 3},
        ]
        out = project(con, moves)
    finally:
        con.close()
    assert out["errors"] == []
    reductions = [effect for effect in block(out, "2027-28")["effects"]
                  if effect["kind"] == "setoff"]
    assert [effect["delta"] for effect in reductions] == [-500_000, -500_000]
    assert _setoff_reductions(block(out, "2027-28")) == 1_000_000
    assert _setoff_reductions(block(out, "2028-29")) == 0


def _manual_setoff_application(specs, credit, season="2029-30"):
    from shared.tools.league.cap_projection_moves import ProjectionMoveProcessor
    con = memory_con()
    try:
        processor = ProjectionMoveProcessor(con, "TST", ["2026-27", "2027-28", "2028-29", "2029-30"],
                                            {}, None, None, [])
        for termination, allocation in specs:
            processor.register_waiver_record("manual", {
                "player": "Manual", "termination_season": termination,
                "allocation": dict(allocation), "original_allocation": dict(allocation),
                "original_end": max(allocation), "stretched": False})
        raw = {"kind": "setoff", "player": "Manual", "season": season,
               "subsequent_compensation_by_season": {season: 2_185_116 + 2 * credit},
               "years_of_service_at_termination": 3}
        processor._apply_setoff(raw, 0, "manual", season)
        return ([dict(effect) for effect in processor.carried[season]],
                dict(processor.setoff_applied))
    finally:
        con.close()


def test_successive_exact_fit_credit_passes_zero_excess():
    effects, applied = _manual_setoff_application([
        ("2026-27", {"2029-30": 1_000_000}),
        ("2027-28", {"2029-30": 10_000_000}),
    ], 1_000_000)
    assert [effect["delta"] for effect in effects] == [-1_000_000]
    assert applied == {(1, "2029-30"): 1_000_000}


def test_successive_credit_cascades_through_multiple_open_terminations():
    effects, applied = _manual_setoff_application([
        ("2026-27", {"2029-30": 500_000}),
        ("2027-28", {"2029-30": 400_000}),
        ("2028-29", {"2029-30": 300_000}),
    ], 1_200_000)
    assert [effect["delta"] for effect in effects] == [-500_000, -400_000, -300_000]
    assert applied == {(1, "2029-30"): 500_000,
                       (2, "2029-30"): 400_000,
                       (3, "2029-30"): 300_000}


def test_credit_exceeding_all_open_terminations_is_not_overapplied():
    effects, applied = _manual_setoff_application([
        ("2026-27", {"2029-30": 500_000}),
        ("2027-28", {"2029-30": 400_000}),
    ], 1_200_000)
    assert [effect["delta"] for effect in effects] == [-500_000, -400_000]
    assert sum(applied.values()) == 900_000


def test_zero_valued_dead_money_row_is_not_complete_when_marked_unknown():
    rows = [
        salary_row("Known Positive", "TST", 1, 5_000_000, [5_000_000], "dead_money"),
        salary_row("Known Negative", "TST", 2, -5_000_000, [-5_000_000], "dead_money"),
        salary_row("Unknown Zero", "TST", 3, 0, [0], "dead_money"),
    ]
    con = memory_dead_con(rows)
    try:
        out = project(con, [])
    finally:
        con.close()
    first = block(out, "2026-27")
    assert first["dead_money"] == 0
    assert first["component_availability"]["dead_money"] is False


def test_guarantee_trigger_is_unvested_on_june_30_and_vested_on_july_1():
    rows = [("Trigger", "TST", 1, 30_000_000,
             8_000_000, 10_000_000, 12_000_000, None,
             None, None, None, None)]
    schedule = {"2026-27": 8_000_000,
                "2027-28": {"amount": 10_000_000, "vesting_date": "2027-07-01"},
                "2028-29": 12_000_000}
    outcomes = {}
    for target, waiver_date in (("2026-27", "2027-06-30"),
                                ("2027-28", "2027-07-01")):
        con = memory_con(rows)
        try:
            move = {"kind": "waive", "player": "Trigger", "season": target,
                    "waiver_date": waiver_date, "protection_schedule": schedule}
            outcomes[waiver_date] = project(con, [move])
        finally:
            con.close()
    before = outcomes["2027-06-30"]
    after = outcomes["2027-07-01"]
    assert before["errors"] == [] and after["errors"] == []
    assert _waiver_dead_deltas(block(before, "2027-28")) == 0
    assert _waiver_dead_deltas(block(after, "2027-28")) == 10_000_000
    assert _waiver_dead_deltas(block(before, "2028-29")) == 12_000_000
    assert _waiver_dead_deltas(block(after, "2028-29")) == 12_000_000


def test_mixed_known_unknown_dead_money_exposes_cap_sheet_component_availability():
    rows = [
        salary_row("Known Dead", "TST", 1, 5_000_000, [5_000_000], "dead_money"),
        salary_row("Unknown Dead", "TST", 2, 0, [None], "dead_money"),
    ]
    con = memory_dead_con(rows)
    try:
        out = project(con, [])
    finally:
        con.close()
    first = block(out, "2026-27")
    assert first["dead_money"] == 5_000_000
    assert any(row["player"] == "Unknown Dead" and row["amount_unknown"] is True
               for row in first["dead_money_detail"])
    assert first["component_availability"]["dead_money"] is False
    assert first["component_availability"]["roster_payroll"] is True
    assert set(first["component_availability"]) == {
        "committed", "roster_payroll", "pending_option", "dead_money",
        "cap_holds", "incomplete_roster_charges"}


def _seed_projection_cap_room(con):
    con.execute(
        "CREATE TABLE silver_cap_room (TEAM VARCHAR, CAP_SEASON VARCHAR, "
        "PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, PROJECTED_APRON1 BIGINT, "
        "PROJECTED_APRON2 BIGINT, NTMLE_EST BIGINT, BAE_EST BIGINT, ROOM_EST BIGINT, TMLE_EST BIGINT)")
    con.executemany(
        "INSERT INTO silver_cap_room VALUES (?,?,?,?,?,?,?,?,?,?)",
        [("TST", "2027-28", 176_508_270, 214_457_960, 223_646_050, 237_204_020,
          16_097_080, 5_860_390, 10_021_620, 6_488_480),
         ("TST", "2028-29", 188_863_850, 229_470_017, 239_301_274, 253_808_301,
          17_223_875, 6_270_617, 10_723_133, 6_942_673),
         ("TST", "2029-30", 202_084_318, 245_532_918, 256_052_363, 271_574_882,
          20_000_000, 7_000_000, 11_000_000, 8_000_000)])


def test_rookie_extension_rejects_exact_thirty_percent_boundary_excess():
    rows = [("Rookie", "TST", 1, 20_000_000,
             10_000_000, 10_000_000, None, None,
             None, None, None, None)]
    con = memory_con(rows)
    _seed_projection_cap_room(con)
    move = {"kind": "extend", "player": "Rookie", "years": 4,
            "first_year_amount": 60_000_000, "season": "2026-27",
            "extension_type": "rookie_scale", "higher_max_criteria_met": True}
    try:
        rejected = project(con, [move])
        accepted = project(con, [dict(move, first_year_amount=56_659_155)])
    finally:
        con.close()
    assert rejected["errors"] == [{
        "move": "0",
        "error": ("Rookie rookie-scale extension first-year salary $60,000,000 exceeds "
                  "the maximum $56,659,155 for 2028-29 by $3,340,845")}]
    assert accepted["errors"] == []
    assert block(accepted, "2028-29")["pay_after"] == 56_659_155


def test_veteran_extension_articleII_service_tier_boundaries():
    cases = [
        (6, 40_000_000, 50_521_080),
        (8, 50_000_000, 60_625_295),
        (10, 51_000_000, 70_729_511),
    ]
    for yos, final_salary, maximum in cases:
        rows = [("VeteranTier", "TST", 1, 100_000_000,
                 None, 40_000_000, final_salary, None,
                 None, None, None, None)]
        con = memory_con(rows)
        _seed_projection_cap_room(con)
        move = {"kind": "extend", "player": "VeteranTier", "years": 2,
                "first_year_amount": maximum, "season": "2027-28",
                "extension_type": "veteran", "years_of_service": yos}
        try:
            accepted = project(con, [move], season="2027-28")
            rejected = project(con, [dict(move, first_year_amount=maximum + 1)], season="2027-28")
        finally:
            con.close()
        assert accepted["errors"] == []
        assert rejected["errors"] == [{
            "move": "0",
            "error": (f"VeteranTier veteran extension first-year salary ${maximum + 1:,} exceeds "
                      f"the maximum ${maximum:,} for 2029-30 by $1")}]


def test_veteran_extension_articleII_rejects_amount_above_highest_possible_tier():
    rows = [("VeteranCeiling", "TST", 1, 120_000_000,
             None, 50_000_000, 60_000_000, None,
             None, None, None, None)]
    con = memory_con(rows)
    _seed_projection_cap_room(con)
    move = {"kind": "extend", "player": "VeteranCeiling", "years": 2,
            "first_year_amount": 80_000_000, "season": "2027-28",
            "extension_type": "veteran"}
    try:
        out = project(con, [move], season="2027-28")
    finally:
        con.close()
    assert out["errors"] == [{
        "move": "0",
        "error": ("VeteranCeiling veteran extension first-year salary $80,000,000 exceeds "
                  "the maximum $70,729,511 for 2029-30 by $9,270,489")}]


def test_veteran_extension_rejects_exact_140_percent_boundary_excess():
    rows = [("Veteran", "TST", 1, 10_000_000,
             10_000_000, None, None, None,
             None, None, None, None)]
    con = memory_con(rows)
    move = {"kind": "extend", "player": "Veteran", "years": 2,
            "first_year_amount": 25_000_000, "season": "2026-27",
            "extension_type": "veteran"}
    try:
        rejected = project(con, [move])
        accepted = project(con, [dict(move, first_year_amount=21_228_200)])
    finally:
        con.close()
    assert rejected["errors"] == [{
        "move": "0",
        "error": ("Veteran veteran extension first-year salary $25,000,000 exceeds "
                  "the maximum $21,228,200 for 2027-28 by $3,771,800")}]
    assert accepted["errors"] == []
    assert block(accepted, "2027-28")["pay_after"] == 21_228_200


def test_exception_vocabulary_aliases_and_warehouse_season_amounts_are_canonical():
    con = memory_con()
    _seed_projection_cap_room(con)
    try:
        move = {"kind": "signing", "label": "Exception Wing", "amount": 1_000_000,
                "exception": "Non-Taxpayer MLE", "season": "2029-30"}
        out = project(con, [move])
    finally:
        con.close()
    assert out["errors"] == []
    target = block(out, "2029-30")
    signing = next(effect for effect in target["effects"] if effect["kind"] == "signing")
    assert signing["exception"] == "ntmle"
    ntmle = next(row for row in target["exceptions"] if row["exception"] == "ntmle")
    assert ntmle["amount"] == 20_000_000
    assert ntmle["amount_basis"] == "warehouse silver_cap_room 2029-30 exception estimates"
    assert target["exception_usage"] == ["ntmle"]


def test_option_exercise_team_confirms_committed_salary_with_explicit_effect():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Opt", "TST", 2, 10_000_000,
         None, 10_000_000, None, None, None, "team", None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": "Opt", "exercise": True, "season": "2027-28"}])
    finally:
        con.close()
    assert not out["errors"], out["errors"]
    assert block(out, "2027-28")["pay_after"] == 30_000_000
    effects = block(out, "2027-28")["effects"]
    exercised = [e for e in effects if e["kind"] == "option_exercised"]
    assert len(exercised) == 1
    assert exercised[0]["delta"] == 0
    assert exercised[0]["exactness"] == "exact"
    assert "10,000,000" in exercised[0]["detail"]


def test_option_exercise_early_termination_removes_player_forward():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Eto", "TST", 2, 30_000_000,
         10_000_000, 10_000_000, 10_000_000, None, None, "early-termination", None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": "Eto", "exercise": True, "season": "2027-28"}])
    finally:
        con.close()
    assert not out["errors"], out["errors"]
    assert block(out, "2026-27")["pay_after"] == 30_000_000
    assert block(out, "2027-28")["pay_after"] == 20_000_000, (
        "exercising an early-termination option terminates the contract — the salary must come off the books")
    assert block(out, "2028-29")["pay_after"] == 20_000_000
    kinds = [e["kind"] for e in block(out, "2027-28")["effects"]]
    assert "option_exercised" not in kinds


def test_option_exercise_then_decline_errors():
    rows = [
        ("Opt", "TST", 2, 10_000_000,
         None, 10_000_000, None, None, None, "team", None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Opt", "exercise": True, "season": "2027-28"},
            {"kind": "option_decision", "player": "Opt", "exercise": False, "season": "2027-28"},
        ])
    finally:
        con.close()
    assert out["errors"] and "already exercised" in out["errors"][0]["error"]


def test_option_double_exercise_errors():
    rows = [
        ("Opt", "TST", 2, 10_000_000,
         None, 10_000_000, None, None, None, "team", None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [
            {"kind": "option_decision", "player": "Opt", "exercise": True, "season": "2027-28"},
            {"kind": "option_decision", "player": "Opt", "exercise": True, "season": "2027-28"},
        ])
    finally:
        con.close()
    assert out["errors"] and "already exercised" in out["errors"][0]["error"]


def test_option_exercise_player_option_same_confirmation():
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Opt", "TST", 2, 10_000_000,
         None, 10_000_000, None, None, None, "player", None, None),
    ]
    con = memory_con(rows)
    try:
        out = project(con, [{"kind": "option_decision", "player": "Opt", "exercise": True, "season": "2027-28"}])
    finally:
        con.close()
    assert not out["errors"], out["errors"]
    assert block(out, "2027-28")["pay_after"] == 30_000_000
    assert any(e["kind"] == "option_exercised" for e in block(out, "2027-28")["effects"])
