import uuid

import duckdb
import pytest

from shared.tools.cap_rules import allowed_incoming, expanded_tpe_band
from shared.tools.signing_rules import (
    minimum_salary,
    scaled_exception_rules,
    validate_signing,
)

CAP_LINES = {
    "2023-24": {"cap": 136_021_000, "tax": 165_294_000,
                "apron1": 172_346_000, "apron2": 182_794_000},
    "2024-25": {"cap": 140_588_000, "tax": 170_814_000,
                "apron1": 178_132_000, "apron2": 188_931_000},
    "2025-26": {"cap": 154_647_000, "tax": 187_895_000,
                "apron1": 195_945_000, "apron2": 207_824_000},
    "2026-27": {"cap": 164_961_000, "tax": 200_428_000,
                "apron1": 209_015_000, "apron2": 221_686_000},
}

EXPANDED_CASES = [
    ("2023-24", 7_500_000, 27_500_000),
    ("2024-25", 7_752_000, 27_752_000),
    ("2025-26", 8_527_000, 28_527_000),
    ("2026-27", 9_096_000, 29_096_000),
]

EXCEPTION_CASES = [
    ("2023-24", "ntmle", 12_405_000),
    ("2023-24", "tmle", 5_000_000),
    ("2023-24", "bae", 4_516_000),
    ("2023-24", "room_exception", 7_723_000),
    ("2024-25", "ntmle", 12_822_000),
    ("2024-25", "tmle", 5_168_000),
    ("2024-25", "bae", 4_668_000),
    ("2024-25", "room_exception", 7_983_000),
    ("2025-26", "ntmle", 14_104_000),
    ("2025-26", "tmle", 5_685_000),
    ("2025-26", "bae", 5_134_000),
    ("2025-26", "room_exception", 8_781_000),
    ("2026-27", "ntmle", 15_044_000),
    ("2026-27", "tmle", 6_064_000),
    ("2026-27", "bae", 5_477_000),
    ("2026-27", "room_exception", 9_366_000),
]


@pytest.mark.parametrize(("season", "cushion", "maximum"), EXPANDED_CASES)
def test_allowed_incoming_uses_exact_seasonal_expanded_tpe_band(
        season, cushion, maximum):
    lines = CAP_LINES[season]
    band = expanded_tpe_band(season, lines)
    assert band["cushion"] == cushion
    allowed, rule = allowed_incoming(
        20_000_000, False, season=season, lines=lines)
    assert allowed == maximum
    assert maximum <= allowed
    assert maximum + 1 > allowed
    assert f"${cushion / 1_000_000:.3f}".rstrip("0").rstrip(".") in rule


def test_projected_expanded_tpe_requires_exact_season_context():
    with pytest.raises(ValueError, match="exact season or season cap line"):
        expanded_tpe_band("2027-28")


def _seed_trade(monkeypatch, tmp_path, rows):
    from shared import store

    path = tmp_path / f"season-matching-{uuid.uuid4().hex}.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
            "SALARY_2023_24 INTEGER, SALARY_2024_25 INTEGER, "
            "SALARY_2025_26 INTEGER, SALARY_2026_27 INTEGER, "
            "_season VARCHAR, _fetched_at VARCHAR)")
        for name, team, salary in rows:
            con.execute(
                "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, "
                "'2023-24', '2024-01-01')",
                [name, team, salary, salary, salary, salary])
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _season_roster(team, payroll, stars):
    rows = [(name, team, salary) for name, salary in stars]
    filler = payroll - sum(salary for _, salary in stars)
    per, remainder = divmod(filler, 10)
    rows += [(f"{team} Filler {index}", team, per) for index in range(10)]
    name, row_team, salary = rows[-10]
    rows[-10] = (name, row_team, salary + remainder)
    return rows


def _seed_swap(monkeypatch, tmp_path, bos_payroll, alpha_salary,
               mia_payroll, gamma_salary):
    _seed_trade(
        monkeypatch, tmp_path,
        _season_roster("BOS", bos_payroll, [("Alpha One", alpha_salary)])
        + _season_roster("MIA", mia_payroll, [("Gamma Two", gamma_salary)]))


def _swap_result(monkeypatch, tmp_path, season, bos_payroll, alpha_salary,
                 mia_payroll, gamma_salary, evaluation_date=""):
    from shared.tools import get_trade_legality

    _seed_swap(monkeypatch, tmp_path, bos_payroll, alpha_salary,
               mia_payroll, gamma_salary)
    return get_trade_legality.invoke({
        "legs": ('[{"from":"BOS","to":"MIA","players":"Alpha One"},'
                 '{"from":"MIA","to":"BOS","players":"Gamma Two"}]'),
        "season": season,
        "evaluation_date": evaluation_date,
    })


def _trade_check_swap(monkeypatch, tmp_path, season, bos_payroll, alpha_salary,
                      mia_payroll, gamma_salary, evaluation_date=""):
    from shared.tools import get_trade_check

    _seed_swap(monkeypatch, tmp_path, bos_payroll, alpha_salary,
               mia_payroll, gamma_salary)
    return get_trade_check.invoke({
        "team_a": "BOS", "players_a": "Alpha One",
        "team_b": "MIA", "players_b": "Gamma Two",
        "season": season, "evaluation_date": evaluation_date,
    })


def _cap_scenario_swap(monkeypatch, tmp_path, season, bos_payroll,
                       alpha_salary, mia_payroll, gamma_salary):
    from shared.tools import get_cap_scenario

    _seed_swap(monkeypatch, tmp_path, bos_payroll, alpha_salary,
               mia_payroll, gamma_salary)
    return get_cap_scenario.invoke({
        "team": "BOS", "trade_out_players": "Alpha One",
        "in_players": "Gamma Two", "season": season,
    })


@pytest.mark.parametrize(("season", "cushion", "maximum"), EXPANDED_CASES)
def test_trade_legality_historical_expanded_boundary_rejects_one_dollar_over(
        monkeypatch, tmp_path, season, cushion, maximum):
    lines = CAP_LINES[season]
    bos_payroll = lines["apron1"] - cushion - 50_000
    exact = _swap_result(
        monkeypatch, tmp_path, season, bos_payroll, 20_000_000,
        150_000_000, maximum)
    assert exact["ok"] is True
    assert exact["legal"] is True, exact["issues"]
    over = _swap_result(
        monkeypatch, tmp_path, season, bos_payroll, 20_000_000,
        150_000_000, maximum + 1)
    assert over["ok"] is True
    bos = next(row for row in over["rows"] if row["team"] == "BOS")
    assert bos["allowed_incoming"] == maximum
    assert bos["incoming"] == maximum + 1
    assert bos["matching_ok"] is False
    assert over["legal"] is False
    matching = [issue for issue in over["issues"] if "takes back too much" in issue]
    assert len(matching) == 1
    assert f"${maximum + 1:,}" in matching[0] and f"${maximum:,}" in matching[0]
    assert "$1 over" in matching[0]


def test_2023_24_transition_permits_exactly_110_percent_in_season(
        monkeypatch, tmp_path):
    out = _swap_result(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000, evaluation_date="2024-01-15")
    assert out["ok"] is True
    assert out["legal"] is True, out["issues"]
    bos = next(row for row in out["rows"] if row["team"] == "BOS")
    assert bos["over_apron1"] is True
    assert bos["over_apron2"] is False
    assert bos["allowed_incoming"] == 22_000_000
    assert bos["matching_ok"] is True
    assert bos["matching_structure"] == "transition_tpe"
    assert "110%" in bos["match_rule"]
    assert bos["hard_cap_causes"] == {}
    assert out["meta"]["transition_tpe_active"] is True


def test_2023_24_transition_rejects_one_dollar_over_110_percent(
        monkeypatch, tmp_path):
    out = _swap_result(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_001, evaluation_date="2024-01-15")
    assert out["ok"] is True
    bos = next(row for row in out["rows"] if row["team"] == "BOS")
    assert bos["allowed_incoming"] == 22_000_000
    assert bos["incoming"] == 22_000_001
    assert bos["matching_ok"] is False
    assert out["legal"] is False


def test_2023_24_transition_100_percent_after_regular_season(
        monkeypatch, tmp_path):
    out = _swap_result(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000, evaluation_date="2024-04-15")
    assert out["ok"] is True
    bos = next(row for row in out["rows"] if row["team"] == "BOS")
    assert bos["allowed_incoming"] == 20_000_000
    assert bos["matching_ok"] is False
    assert out["legal"] is False
    assert out["meta"]["transition_tpe_active"] is False


def test_cap_scenario_uses_2023_24_seasonal_expanded_maximum(
        monkeypatch, tmp_path):
    lines = CAP_LINES["2023-24"]
    bos_payroll = lines["apron1"] - 7_500_000 - 50_000
    exact = _cap_scenario_swap(
        monkeypatch, tmp_path, "2023-24", bos_payroll, 20_000_000,
        150_000_000, 27_500_000)
    assert exact["ok"] is True
    assert exact["matching"]["allowed_incoming"] == 27_500_000
    assert exact["matching"]["legal"] is True, exact["issues"]
    over_one = _cap_scenario_swap(
        monkeypatch, tmp_path, "2023-24", bos_payroll, 20_000_000,
        150_000_000, 27_500_001)
    assert over_one["matching"]["allowed_incoming"] == 27_500_000
    assert over_one["matching"]["legal"] is False
    over_band = _cap_scenario_swap(
        monkeypatch, tmp_path, "2023-24", bos_payroll, 20_000_000,
        150_000_000, 28_000_000)
    assert over_band["matching"]["legal"] is False


def test_trade_check_evaluation_date_matches_trade_legality_transition(
        monkeypatch, tmp_path):
    legality = _swap_result(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000, evaluation_date="2024-01-15")
    check = _trade_check_swap(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000, evaluation_date="2024-01-15")
    assert legality["legal"] is True, legality["issues"]
    assert check["rows"]["legal"] is True, check["rows"]["issues"]
    side = check["rows"]["team_a"]
    assert side["allowed_in"] == 22_000_000
    assert side["matching_structure"] == "transition_tpe"
    assert "110%" in side["match_rule"]
    assert check["meta"]["transition_tpe_active"] is True

    legality_after = _swap_result(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000, evaluation_date="2024-04-15")
    check_after = _trade_check_swap(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000, evaluation_date="2024-04-15")
    assert legality_after["legal"] is False
    assert check_after["rows"]["legal"] is False
    assert check_after["rows"]["team_a"]["allowed_in"] == 20_000_000
    assert check_after["meta"]["transition_tpe_active"] is False

    check_default = _trade_check_swap(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000)
    assert check_default["rows"]["legal"] is False
    assert check_default["rows"]["team_a"]["allowed_in"] == 20_000_000


def test_trade_check_rejects_invalid_evaluation_date(monkeypatch, tmp_path):
    out = _trade_check_swap(
        monkeypatch, tmp_path, "2023-24", 175_000_000, 20_000_000,
        150_000_000, 22_000_000, evaluation_date="01/15/2024")
    assert out["ok"] is False
    assert out["error"] == "evaluation_date must be YYYY-MM-DD"


@pytest.mark.parametrize(("season", "mechanism", "amount"), EXCEPTION_CASES)
def test_historical_exception_amount_boundaries_are_exact(
        season, mechanism, amount):
    lines = CAP_LINES[season]
    rules = scaled_exception_rules(lines, season=season)
    assert rules[mechanism]["amount"] == amount
    assert rules[mechanism]["amount_basis"] == f"{season} official cba amounts"
    payroll = 100_000_000 if mechanism == "room_exception" else lines["cap"] + 1_000_000
    state = {"operating_mode": "below_cap"} if mechanism == "room_exception" else {}
    if mechanism == "tmle":
        payroll = lines["apron1"]
    move = {"player": "Exact Boundary", "amount": amount, "years": 1,
            "mechanism": mechanism}
    exact = validate_signing(
        move, team="TST", payroll_before=payroll, lines=lines,
        exception_state=state, season=season)
    assert exact["outcome"] == "legal_approximation", exact["blocking_issues"]
    assert exact["exception_amount"] == amount
    assert exact["exception_amount_basis"] == f"{season} official cba amounts"
    over = validate_signing(
        dict(move, amount=amount + 1), team="TST", payroll_before=payroll,
        lines=lines, exception_state=state, season=season)
    assert over["outcome"] == "illegal"
    assert "ceiling" in over["blocking_issues"][0]


def test_historical_exact_exception_amounts_precede_supplied_estimates():
    season = "2023-24"
    lines = CAP_LINES[season]
    rules = scaled_exception_rules(
        lines, season=season, exception_amounts={"ntmle": 20_000_000},
        exception_amounts_source="test estimate")
    assert rules["ntmle"]["amount"] == 12_405_000
    assert rules["ntmle"]["amount_basis"] == "2023-24 official cba amounts"


@pytest.mark.parametrize("season", list(CAP_LINES))
def test_exact_historical_minimum_scale_suppresses_future_advisory(season):
    lines = CAP_LINES[season]
    amount = minimum_salary(0, season, lines)
    out = validate_signing(
        {"player": "Exact Minimum", "amount": amount, "years": 1,
         "mechanism": "minimum", "years_of_service": 0},
        team="TST", payroll_before=lines["apron2"] - amount - 1,
        lines=lines, season=season)
    assert out["outcome"] == "legal_approximation", out["blocking_issues"]
    assert not any("chained year-over-year" in issue
                   for issue in out["advisory_issues"])
