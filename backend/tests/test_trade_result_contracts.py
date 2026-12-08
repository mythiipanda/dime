import json
import random

import duckdb
import pytest

from shared.tools.league.trade_contracts import (
    evaluate_result_contracts,
    evaluate_row_contracts,
)

CAP_2026 = 164_961_000
APRON1_2026 = 209_015_000
APRON2_2026 = 221_686_000


def _seed(monkeypatch, tmp_path, salaries, picks=None):
    from shared import store

    path = tmp_path / "trade_contracts.duckdb"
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


@pytest.mark.parametrize("shape_index", list(range(40)))
def test_generated_two_team_trade_shapes_satisfy_result_contracts(
        monkeypatch, tmp_path, shape_index):
    rng = random.Random(10_000 + shape_index)
    pay_a = rng.choice([150_000_000, 180_000_000, 206_000_000,
                        212_000_000, 224_000_000])
    pay_b = rng.choice([140_000_000, 175_000_000, 205_000_000, 219_000_000])
    out_a = rng.randint(2_000_000, 45_000_000)
    scale = rng.choice([0.5, 0.9, 1.0, 1.1, 1.3, 2.1])
    in_b = max(1_000_000, int(out_a * scale))
    two_players = rng.random() < 0.4
    cash = rng.choice([0, 0, 1_000_000, 6_000_000])
    salaries = (_roster("BOS", pay_a, [("Alpha One", out_a)])
                + _roster("MIA", pay_b, [("Beta Two", in_b)]))
    legs = [_leg("BOS", "MIA", "Alpha One"),
            _leg("MIA", "BOS", "Beta Two")]
    if two_players:
        second = max(1_000_000, out_a // 3)
        salaries = (_roster("BOS", pay_a,
                            [("Alpha One", out_a), ("Alpha Two", second)])
                    + _roster("MIA", pay_b, [("Beta Two", in_b)]))
        legs = [_leg("BOS", "MIA", "Alpha One, Alpha Two"),
                _leg("MIA", "BOS", "Beta Two")]
    kwargs = {}
    if cash:
        kwargs["cash"] = json.dumps(
            [{"from": "BOS", "to": "MIA", "amount": cash}])
    use_tpe = rng.random() < 0.35
    if use_tpe:
        kwargs["tpe"] = json.dumps(
            [{"team": "MIA", "amount": rng.randint(4_000_000, 20_000_000),
              "kind": "ordinary", "origin_season": "2026-27"}])
    _seed(monkeypatch, tmp_path, salaries)
    out = _invoke(legs, **kwargs)
    assert out["ok"] is True
    violations = evaluate_result_contracts(out)
    assert violations == [], f"shape_index={shape_index} out={out!r}"


def test_generated_three_team_shape_satisfies_result_contracts(
        monkeypatch, tmp_path):
    salaries = (_roster("BOS", 190_000_000, [("Alpha One", 20_000_000)])
                + _roster("MIA", 185_000_000, [("Beta Two", 12_000_000)])
                + _roster("NYK", 170_000_000, [("Gamma Three", 14_000_000)]))
    _seed(monkeypatch, tmp_path, salaries)
    out = _invoke([
        _leg("BOS", "MIA", "Alpha One"),
        _leg("MIA", "NYK", "Beta Two"),
        _leg("NYK", "BOS", "Gamma Three"),
    ])
    assert out["ok"] is True
    assert evaluate_result_contracts(out) == []


def test_oracle_replay_shapes_satisfy_result_contracts(monkeypatch, tmp_path):
    salaries = (_roster("BOS", 160_000_000, [("Alpha One", 10_000_000)])
                + _roster("MIA", 180_000_000, [("Beta Two", 19_096_000)]))
    _seed(monkeypatch, tmp_path, salaries)
    out = _invoke([
        _leg("BOS", "MIA", "Alpha One"),
        _leg("MIA", "BOS", "Beta Two"),
    ])
    assert out["ok"] is True
    assert out["legal"] is True
    assert evaluate_result_contracts(out) == []
    rows = {row["team"]: row for row in out["rows"]}
    assert rows["BOS"]["matching_structure"] == "expanded"
    violations = evaluate_result_contracts(out)
    assert violations == []


def _base_result(monkeypatch, tmp_path):
    salaries = (_roster("BOS", 190_000_000, [("Alpha One", 20_000_000)])
                + _roster("MIA", 180_000_000, [("Beta Two", 21_000_000)]))
    _seed(monkeypatch, tmp_path, salaries)
    out = _invoke([
        _leg("BOS", "MIA", "Alpha One"),
        _leg("MIA", "BOS", "Beta Two"),
    ])
    assert out["ok"] is True
    assert evaluate_result_contracts(out) == []
    return out


def test_adversarial_payroll_mutation_is_caught(monkeypatch, tmp_path):
    out = _base_result(monkeypatch, tmp_path)
    mutated = json.loads(json.dumps(out))
    mutated["rows"][0]["payroll_after"] += 1
    assert evaluate_result_contracts(mutated)


def test_adversarial_apron_flag_mutation_is_caught(monkeypatch, tmp_path):
    out = _base_result(monkeypatch, tmp_path)
    mutated = json.loads(json.dumps(out))
    mutated["rows"][0]["over_apron1"] = not mutated["rows"][0]["over_apron1"]
    assert evaluate_result_contracts(mutated)


def test_adversarial_hard_cap_violation_mutation_is_caught(
        monkeypatch, tmp_path):
    out = _base_result(monkeypatch, tmp_path)
    mutated = json.loads(json.dumps(out))
    mutated["rows"][0]["hard_cap_violations"] = ["first apron"]
    assert evaluate_result_contracts(mutated)


def test_adversarial_matching_flag_mutation_is_caught(monkeypatch, tmp_path):
    out = _base_result(monkeypatch, tmp_path)
    mutated = json.loads(json.dumps(out))
    target = mutated["rows"][0]
    if target["matching_ok"]:
        target["matching_ok"] = False
        assert evaluate_result_contracts(mutated)


def test_adversarial_incoming_conservation_mutation_is_caught(
        monkeypatch, tmp_path):
    out = _base_result(monkeypatch, tmp_path)
    mutated = json.loads(json.dumps(out))
    mutated["rows"][0]["incoming"] += 500_000
    assert evaluate_result_contracts(mutated)


def test_adversarial_legal_flag_mutation_is_caught(monkeypatch, tmp_path):
    out = _base_result(monkeypatch, tmp_path)
    mutated = json.loads(json.dumps(out))
    mutated["legal"] = not mutated["legal"]
    assert evaluate_result_contracts(mutated)


def test_adversarial_cash_season_mutation_is_caught(monkeypatch, tmp_path):
    out = _base_result(monkeypatch, tmp_path)
    mutated = json.loads(json.dumps(out))
    mutated["rows"][0]["cash_out_season"] += 1
    assert evaluate_result_contracts(mutated)


def test_row_contracts_standalone_shape():
    lines = {"apron1": APRON1_2026, "apron2": APRON2_2026,
             "cap": CAP_2026}
    row = {
        "team": "BOS", "payroll_before": 190_000_000,
        "payroll_after": 191_000_000, "outgoing": 20_000_000,
        "incoming": 21_000_000, "players_out": ["Alpha One"],
        "players_in": ["Beta Two"], "over_apron1": False,
        "over_apron2": False, "over_apron1_before": False,
        "over_apron2_before": False, "hard_cap": "first apron",
        "hard_cap_violations": [], "expanded_required": True,
        "aggregates": False, "cash_out": 0, "cash_in": 0,
        "cash_out_season": 0, "cash_in_season": 0,
        "prior_cash_out_declared": 0, "prior_cash_in_declared": 0,
        "tpe_used": 0, "tpe_details": [], "matching_ok": True,
        "allowed_incoming": 40_250_000, "outgoing_matching": 20_000_000,
    }
    assert evaluate_row_contracts(row, lines) == []
    bad = dict(row, expanded_required=True, hard_cap="")
    assert evaluate_row_contracts(bad, lines)
    bad2 = dict(row, aggregates=True)
    assert evaluate_row_contracts(bad2, lines)
    bad3 = dict(row, hard_cap_violations=["first apron"])
    assert evaluate_row_contracts(bad3, lines)
    bad4 = dict(row, payroll_after=192_000_000)
    assert evaluate_row_contracts(bad4, lines)
