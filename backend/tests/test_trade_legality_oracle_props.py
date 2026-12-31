import json

import duckdb
import pytest

CAP_2026 = 164_961_000
APRON1_2026 = 209_015_000
APRON2_2026 = 221_686_000
CASH_LIMIT_2026 = 8_495_000


def _write_vintaged_picks(con, picks):
    con.execute(
        "CREATE TABLE silver_future_picks (DRAFT_YEAR INTEGER, "
        "ROUND INTEGER, ORIG_TEAM VARCHAR, STATUS VARCHAR, "
        "HELD_BY VARCHAR, PROTECTION VARCHAR, POOLED BOOLEAN, "
        "CONDITIONAL BOOLEAN, SUMMARY VARCHAR, LAST_EDITED VARCHAR, "
        "_source VARCHAR, _season VARCHAR, _fetched_at VARCHAR, "
        "_entity VARCHAR)")
    for year, round_number, original_team, status, held_by in picks:
        con.execute(
            "INSERT INTO silver_future_picks VALUES (?, ?, ?, ?, ?, "
            "'', false, false, '', '', 'thedraftday:picks', '2026-27', "
            "'2026-10-01T00:00:00+00:00', '')",
            [year, round_number, original_team, status, held_by])


def _seed(monkeypatch, tmp_path, salaries, picks=None):
    from shared import store

    path = tmp_path / "trade_oracle.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
            "SALARY_2026_27 INTEGER, _season VARCHAR, _fetched_at VARCHAR)")
        for name, team, salary in salaries:
            con.execute(
                "INSERT INTO silver_salaries VALUES (?, ?, ?, '2026-27', "
                "'2026-10-01')", [name, team, salary])
        con.execute(
            "CREATE TABLE silver_cap_room (CAP_SEASON VARCHAR, "
            "PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, "
            "PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT)")
        con.execute(
            "INSERT INTO silver_cap_room VALUES "
            "('2026-27', 164961000, 200428000, 209015000, 221686000)")
        if picks is not None:
            _write_vintaged_picks(con, picks)
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _roster(team, payroll, stars):
    rows = [(name, team, salary) for name, salary in stars]
    filler = payroll - sum(salary for _, salary in stars)
    assert filler >= 0
    base = filler // 10
    rows += [(f"{team} Filler {index}", team, base) for index in range(9)]
    rows.append((f"{team} Filler 9", team, filler - base * 9))
    return rows


def _all_firsts(team):
    return [(year, 1, team, "own", team) for year in range(2027, 2034)]


def _leg(source, destination, players="", picks=None):
    row = {"from": source, "to": destination, "players": players}
    if picks is not None:
        row["picks"] = picks
    return row


def _invoke(legs, **kwargs):
    from shared.tools import get_trade_legality

    args = {"legs": json.dumps(legs), "season": "2026-27"}
    args.update(kwargs)
    return get_trade_legality.invoke(args)


def _rows(out):
    return {row["team"]: row for row in out["rows"]}


@pytest.mark.parametrize(
    ("outgoing", "allowance"),
    [
        (7_000_000, 14_250_000),
        (10_000_000, 19_096_000),
        (40_000_000, 50_250_000),
    ])
@pytest.mark.parametrize(("delta", "expected_legal"), [(0, True), (1, False)])
def test_public_expanded_matching_band_exact_boundaries(
        monkeypatch, tmp_path, outgoing, allowance, delta, expected_legal):
    incoming = allowance + delta
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 160_000_000, [("Alpha One", outgoing)])
          + _roster("MIA", 180_000_000, [("Beta Two", incoming)]))
    out = _invoke([
        _leg("BOS", "MIA", "Alpha One"),
        _leg("MIA", "BOS", "Beta Two"),
    ])
    assert out["ok"] is True
    assert out["legal"] is expected_legal
    row = _rows(out)["BOS"]
    case = f"outgoing={outgoing} incoming={incoming} row={row!r} issues={out['issues']!r}"
    assert row["incoming"] == incoming, case
    assert row["allowed_incoming"] == allowance, case
    assert row["matching_ok"] is expected_legal, case
    assert row["matching_structure"] == "expanded", case
    assert row["expanded_required"] is True, case
    assert row["hard_cap"] == "first apron", case
    assert row["hard_cap_violations"] == [], case
    assert (any("takes back too much" in issue for issue in out["issues"])
            is not expected_legal), case


@pytest.mark.parametrize(
    ("incoming", "expected_legal"),
    [(3_000_000, True), (3_250_000, True), (3_250_001, False)])
def test_public_zero_outgoing_cap_room_absorption_exact_boundary(
        monkeypatch, tmp_path, incoming, expected_legal):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", CAP_2026 - 3_000_000, [])
          + _roster("MIA", 180_000_000, [("Beta Two", incoming)]))
    out = _invoke([
        _leg("MIA", "BOS", "Beta Two"),
        _leg("BOS", "MIA", "", [{"year": 2028, "round": 2}]),
    ])
    assert out["ok"] is True
    assert out["legal"] is expected_legal
    row = _rows(out)["BOS"]
    case = f"incoming={incoming} row={row!r} issues={out['issues']!r}"
    assert row["outgoing"] == 0, case
    assert row["incoming"] == incoming, case
    assert row["allowed_incoming"] == 3_250_000, case
    assert row["matching_ok"] is expected_legal, case
    if expected_legal:
        assert row["matching_structure"] == "cap_room", case
        assert row["expanded_required"] is False, case
        assert row["hard_cap"] == "", case
    else:
        assert row["matching_structure"] == "no_available_structure", case
        assert any(" vs $3,250,000 allowed under " in issue
                   for issue in out["issues"]), case


@pytest.mark.parametrize(
    ("incoming", "expected_legal"),
    [(11_250_000, True), (11_250_001, False)])
def test_public_declared_tpe_absorption_exact_capacity_boundary(
        monkeypatch, tmp_path, incoming, expected_legal):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 170_000_000, [])
          + _roster("MIA", 180_000_000, [("Beta Two", incoming)]))
    out = _invoke(
        [_leg("MIA", "BOS", "Beta Two")],
        tpe=json.dumps([{"team": "BOS", "amount": 11_000_000,
                         "kind": "ordinary", "origin_season": "2026-27"}]))
    assert out["ok"] is True
    assert out["legal"] is expected_legal
    row = _rows(out)["BOS"]
    case = f"incoming={incoming} row={row!r} issues={out['issues']!r}"
    assert row["outgoing"] == 0, case
    assert row["incoming"] == incoming, case
    assert row["matching_ok"] is expected_legal, case
    if expected_legal:
        assert row["matching_structure"] == "declared_tpe", case
        assert row["tpe_used"] == 11_000_000, case
        assert row["hard_cap"] == "", case
    else:
        assert any("traded player exceptions cannot be combined" in issue
                   for issue in out["issues"]), case


def test_second_apron_composition_preserves_expanded_hard_cap_and_strict_match(
        monkeypatch, tmp_path):
    _seed(monkeypatch, tmp_path,
          _roster("ORL", 220_500_000,
                  [("Alpha One", 30_000_000), ("Beta Two", 20_500_000)])
          + _roster("MIA", 150_000_000, [("Gamma Three", 58_500_000)]))
    out = _invoke([
        _leg("ORL", "MIA", "Alpha One, Beta Two"),
        _leg("MIA", "ORL", "Gamma Three"),
    ])
    assert out["ok"] is True
    assert out["legal"] is False
    row = _rows(out)["ORL"]
    assert row["payroll_before"] == 220_500_000
    assert row["payroll_after"] == 228_500_000
    assert row["over_apron2"] is True
    assert row["expanded_required"] is True
    assert row["allowed_incoming"] == 50_500_000
    assert row["match_rule"] == "100% (above the first apron)"
    assert row["matching_ok"] is False
    assert row["hard_cap"] == "first apron"
    assert row["hard_cap_violations"] == ["first apron"]
    assert any("Expanded Traded Player Exception" in issue
               and "transaction is prohibited" in issue
               for issue in out["issues"])
    assert any("ORL takes back too much salary" in issue
               and "$8,000,000 over the limit" in issue
               and "$58,500,000 incoming" in issue
               and "$50,500,000 allowed" in issue
               for issue in out["issues"])


@pytest.mark.parametrize(
    ("target_after", "expected_legal", "violations"),
    [(APRON2_2026, True, []), (APRON2_2026 + 1, False, ["second apron"])])
def test_public_aggregated_standard_second_apron_boundary_is_strict(
        monkeypatch, tmp_path, target_after, expected_legal, violations):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", target_after + 100_000,
                  [("Alpha One", 8_000_000), ("Beta Two", 8_000_000)])
          + _roster("MIA", 150_000_000, [("Gamma Three", 15_900_000)]))
    out = _invoke([
        _leg("BOS", "MIA", "Alpha One, Beta Two"),
        _leg("MIA", "BOS", "Gamma Three"),
    ])
    assert out["ok"] is True
    assert out["legal"] is expected_legal
    row = _rows(out)["BOS"]
    case = f"target_after={target_after} row={row!r} issues={out['issues']!r}"
    assert row["payroll_after"] == target_after, case
    assert row["aggregates"] is True, case
    assert row["matching_ok"] is True, case
    assert row["matching_structure"] == "aggregated_standard", case
    assert row["hard_cap"] == "second apron", case
    assert row["hard_cap_violations"] == violations, case
    assert (any("cannot aggregate outgoing salaries above the second apron"
                in issue for issue in out["issues"])
            is not expected_legal), case


@pytest.mark.parametrize(
    ("receiver_payroll", "violations"),
    [(APRON1_2026 - 20_000_000, []),
     (APRON1_2026 - 20_000_000 + 1, ["first apron"])])
def test_snt_receiver_zero_outgoing_needs_matching_and_hard_cap_is_exact(
        monkeypatch, tmp_path, receiver_payroll, violations):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 170_000_000, [("Alpha One", 10_000_000)])
          + _roster("MIA", receiver_payroll, []))
    out = _invoke(
        [_leg("BOS", "MIA", "Alpha One")],
        sign_and_trade=json.dumps({"player": "Alpha One",
                                   "new_salary": 20_000_000,
                                   "years": 3}))
    assert out["ok"] is True
    assert out["legal"] is False
    row = _rows(out)["MIA"]
    case = f"receiver_payroll={receiver_payroll} row={row!r} issues={out['issues']!r}"
    assert row["outgoing"] == 0, case
    assert row["incoming"] == 20_000_000, case
    assert row["payroll_after"] == receiver_payroll + 20_000_000, case
    assert row["matching_ok"] is False, case
    assert row["hard_cap"] == "first apron", case
    assert row["hard_cap_violations"] == violations, case
    assert any("takes back too much" in issue for issue in out["issues"]), case
    if violations:
        assert any("cannot use a sign-and-trade acquisition" in issue
                   and "transaction is prohibited" in issue
                   for issue in out["issues"]), case


@pytest.mark.parametrize(
    ("target_after", "expected_legal", "violations"),
    [(APRON1_2026, True, []), (APRON1_2026 + 1, False, ["first apron"])])
def test_public_snt_first_apron_hard_cap_exact_boundary_is_strict(
        monkeypatch, tmp_path, target_after, expected_legal, violations):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 150_000_000, [("Alpha One", 10_000_000)])
          + _roster("MIA", target_after, [("Beta Two", 20_000_000)]))
    out = _invoke(
        [_leg("BOS", "MIA", "Alpha One"),
         _leg("MIA", "BOS", "Beta Two")],
        sign_and_trade=json.dumps({"player": "Alpha One",
                                   "new_salary": 20_000_000,
                                   "years": 3}))
    assert out["ok"] is True
    assert out["legal"] is expected_legal
    rows = _rows(out)
    row = rows["MIA"]
    case = f"target_after={target_after} rows={rows!r} issues={out['issues']!r}"
    assert row["outgoing"] == 20_000_000, case
    assert row["incoming"] == 20_000_000, case
    assert row["payroll_after"] == target_after, case
    assert row["matching_ok"] is True, case
    assert row["matching_structure"] == "standard_simultaneous", case
    assert row["hard_cap"] == "first apron", case
    assert row["hard_cap_causes"] == {"first apron": ["the sign-and-trade"]}, case
    assert row["hard_cap_violations"] == violations, case
    assert rows["BOS"]["players_out"] == ["Alpha One"], case
    assert rows["BOS"]["outgoing_player_rows"] == [{"player": "Alpha One", "salary": 10_000_000}], case
    assert row["players_in"] == ["Alpha One"], case
    assert row["incoming_player_rows"] == [{"player": "Alpha One", "salary": 20_000_000}], case
    assert rows["BOS"]["matching_ok"] is True, case
    assert rows["BOS"]["hard_cap"] == "", case
    assert rows["BOS"]["hard_cap_violations"] == [], case
    if expected_legal:
        assert out["issues"] == [], case
    else:
        assert any("cannot use a sign-and-trade acquisition" in issue
                   and "transaction is prohibited" in issue
                   for issue in out["issues"]), case


@pytest.mark.parametrize(
    ("cash_amount", "expected_legal"),
    [(1_100_000, True), (CASH_LIMIT_2026, True), (CASH_LIMIT_2026 + 1, False)])
def test_public_cash_hard_cap_trigger_and_exact_annual_limit(
        monkeypatch, tmp_path, cash_amount, expected_legal):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 150_000_000, [("Alpha One", 30_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 30_000_000)]))
    out = _invoke(
        [_leg("BOS", "MIA", "Alpha One"),
         _leg("MIA", "BOS", "Beta Two")],
        cash=json.dumps([{"from": "BOS", "to": "MIA", "amount": cash_amount}]))
    assert out["ok"] is True
    assert out["legal"] is expected_legal
    rows = _rows(out)
    case = f"cash_amount={cash_amount} rows={rows!r} issues={out['issues']!r}"
    assert rows["BOS"]["cash_out"] == cash_amount, case
    assert rows["MIA"]["cash_in"] == cash_amount, case
    assert rows["BOS"]["hard_cap"] == "second apron", case
    assert rows["BOS"]["hard_cap_violations"] == [], case
    assert rows["MIA"]["hard_cap"] == "", case
    assert (any("trade cash limit" in issue for issue in out["issues"])
            is not expected_legal), case


@pytest.mark.parametrize("sender", ["MIA", "BOS"])
def test_public_cash_annual_limit_applies_in_both_directions(
        monkeypatch, tmp_path, sender):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 150_000_000, [("Alpha One", 30_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 30_000_000)]))
    receiver = "BOS" if sender == "MIA" else "MIA"
    out = _invoke(
        [_leg("BOS", "MIA", "Alpha One"),
         _leg("MIA", "BOS", "Beta Two")],
        cash=json.dumps([{"from": sender, "to": receiver,
                          "amount": CASH_LIMIT_2026 + 1}]))
    assert out["ok"] is True
    assert out["legal"] is False
    assert any(sender in issue and "trade cash limit" in issue
               for issue in out["issues"])


def test_three_way_expanded_matching_evaluates_each_side_independently(
        monkeypatch, tmp_path):
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 170_000_000, [("Alpha One", 20_000_000)])
          + _roster("MIA", 170_000_000, [("Beta Two", 38_000_000)])
          + _roster("DEN", 170_000_000, [("Gamma Three", 29_000_000)]))
    out = _invoke([
        _leg("BOS", "MIA", "Alpha One"),
        _leg("MIA", "DEN", "Beta Two"),
        _leg("DEN", "BOS", "Gamma Three"),
    ])
    assert out["ok"] is True
    assert out["legal"] is True, out["issues"]
    rows = _rows(out)
    assert rows["BOS"]["incoming"] == 29_000_000
    assert rows["BOS"]["outgoing"] == 20_000_000
    assert rows["BOS"]["matching_structure"] == "expanded"
    assert rows["BOS"]["expanded_required"] is True
    assert rows["BOS"]["hard_cap"] == "first apron"
    assert rows["MIA"]["incoming"] == 20_000_000
    assert rows["MIA"]["outgoing"] == 38_000_000
    assert rows["MIA"]["matching_structure"] == "standard_simultaneous"
    assert rows["MIA"]["expanded_required"] is False
    assert rows["MIA"]["hard_cap"] == ""
    assert rows["DEN"]["incoming"] == 38_000_000
    assert rows["DEN"]["outgoing"] == 29_000_000
    assert rows["DEN"]["matching_structure"] == "expanded"
    assert rows["DEN"]["expanded_required"] is True
    assert rows["DEN"]["hard_cap"] == "first apron"


@pytest.mark.parametrize(
    ("pick_year", "expected_legal"), [(2033, True), (2034, False)])
def test_public_seeded_pick_horizon_exact_boundary(
        monkeypatch, tmp_path, pick_year, expected_legal):
    picks = _all_firsts("BOS") + _all_firsts("MIA")
    if pick_year == 2034:
        picks.append((2034, 1, "BOS", "own", "BOS"))
    _seed(monkeypatch, tmp_path,
          _roster("BOS", 150_000_000, [("Alpha One", 30_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 30_000_000)]),
          picks=picks)
    out = _invoke([
        _leg("BOS", "MIA", "Alpha One",
             [{"year": pick_year, "round": 1}]),
        _leg("MIA", "BOS", "Beta Two"),
    ])
    assert out["ok"] is True
    assert out["legal"] is expected_legal
    rows = _rows(out)
    case = f"pick_year={pick_year} rows={rows!r} issues={out['issues']!r}"
    assert rows["BOS"]["picks_out"][0]["year"] == pick_year, case
    pick_check = next(row for row in out["checks"]
                      if row["rule"] == "pick ownership")
    stepien_check = next(
        row for row in out["checks"]
        if row["rule"] == "Stepien consecutive firsts + 7-year limit")
    assert pick_check["checked"] is True, case
    assert stepien_check["checked"] is True, case
    assert out["meta"]["pick_vintage_basis"] == "warehouse_vintage", case
    assert out["meta"]["pick_vintage_season"] == "2026-27", case
    horizon_issues = [issue for issue in out["issues"]
                      if "more than 7 drafts out" in issue]
    if expected_legal:
        assert out["issues"] == [], case
    else:
        assert len(horizon_issues) == 1, case
        assert str(pick_year) in horizon_issues[0], case


def test_pick_horizon_boundary_is_exact_across_season_starts():
    from shared.tools.league.trade_legality import _future_pick_issues

    for season_start in range(2023, 2031):
        inside = [{"year": season_start + 7, "round": 1}]
        outside = [{"year": season_start + 8, "round": 1}]
        assert _future_pick_issues("BOS", inside, season_start) == []
        issues = _future_pick_issues("BOS", outside, season_start)
        assert len(issues) == 1
        assert str(season_start + 8) in issues[0]
        assert "more than 7 drafts out" in issues[0]


def test_stepien_issues_match_exhaustive_independent_window_oracle():
    from shared.tools.league.trade_legality import _stepien_issues

    season_start = 2026
    years = list(range(season_start + 1, season_start + 8))
    for mask in range(1 << len(years)):
        owned = {year for index, year in enumerate(years) if mask & (1 << index)}
        expected = []
        for year in range(season_start + 1, season_start + 7):
            if year not in owned and year + 1 not in owned:
                expected.append(
                    f"BOS would hold no first-round pick in {year} or {year + 1} "
                    "(Stepien rule)")
        assert _stepien_issues("BOS", owned, season_start) == expected, (
            f"owned={sorted(owned)!r}")


@pytest.mark.parametrize(
    "key",
    ["cash", "tpe", "sign_and_trade", "player_trade_terms", "cash_ledger"])
def test_optional_json_scalar_inputs_fail_closed_without_partial_verdict(key):
    from shared.tools import get_trade_legality

    args = {
        "legs": json.dumps([
            _leg("BOS", "MIA", "Alpha One"),
            _leg("MIA", "BOS", "Beta Two"),
        ]),
        "season": "2026-27",
        key: "7",
    }
    out = get_trade_legality.invoke(args)
    assert out["ok"] is False
    assert key in out["error"]
    assert "JSON object or array" in out["error"]
    assert "rows" not in out
    assert "legal" not in out
