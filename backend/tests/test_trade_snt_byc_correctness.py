import json
import uuid

import duckdb

CAP_LINES = {
    "2023-24": (136_021_000, 165_294_000, 172_346_000, 182_794_000),
    "2026-27": (164_961_000, 200_428_000, 209_015_000, 221_686_000),
}


def _seed(monkeypatch, tmp_path, salaries):
    from shared import store

    path = tmp_path / f"snt-byc-{uuid.uuid4().hex}.duckdb"
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
            "SALARY_2023_24 INTEGER, SALARY_2026_27 INTEGER, _season VARCHAR, "
            "_fetched_at VARCHAR)")
        for name, team, salary in salaries:
            con.execute(
                "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, '2026-27', "
                "'2026-10-01')", [name, team, salary, salary])
        con.execute(
            "CREATE TABLE silver_cap_room (CAP_SEASON VARCHAR, "
            "PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, "
            "PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT)")
        for season, values in CAP_LINES.items():
            con.execute("INSERT INTO silver_cap_room VALUES (?, ?, ?, ?, ?)",
                        [season, *values])
    finally:
        con.close()
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()


def _roster(team, payroll, stars):
    rows = [(name, team, salary) for name, salary in stars]
    filler = payroll - sum(salary for _, salary in stars)
    per, remainder = divmod(filler, 10)
    rows += [(f"{team} Filler {index}", team, per) for index in range(10)]
    name, row_team, salary = rows[-1]
    rows[-1] = (name, row_team, salary + remainder)
    return rows


def _team_rows(out):
    return {row["team"]: row for row in out["rows"]}


def _snt_out(monkeypatch, tmp_path, bos_payroll, alpha_prior, alpha_new,
             mia_payroll, beta_salary, season="2026-27",
             snt_name="Alpha One"):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", bos_payroll, [("Alpha One", alpha_prior)])
          + _roster("MIA", mia_payroll, [("Beta Two", beta_salary)]))
    return get_trade_legality.invoke({
        "legs": json.dumps([
            {"from": "BOS", "to": "MIA", "players": "Alpha One"},
            {"from": "MIA", "to": "BOS", "players": "Beta Two"},
        ]),
        "sign_and_trade": json.dumps(
            {"player": snt_name, "new_salary": alpha_new, "years": 3}),
        "season": season,
        "evaluation_date": "2024-01-15" if season == "2023-24" else "",
    })


def test_snt_receiver_first_apron_exact_boundary_2026_27(monkeypatch, tmp_path):
    apron1 = CAP_LINES["2026-27"][2]
    exact = _snt_out(monkeypatch, tmp_path, 170_000_000, 30_000_000,
                     30_000_000, apron1, 30_000_000)
    assert exact["ok"] is True
    mia = _team_rows(exact)["MIA"]
    assert mia["payroll_after"] == apron1
    assert mia["hard_cap"] == "first apron"
    assert mia["hard_cap_violations"] == []
    assert exact["legal"] is True, exact["issues"]


def test_snt_receiver_first_apron_plus_one_is_illegal_2026_27(
        monkeypatch, tmp_path):
    apron1 = CAP_LINES["2026-27"][2]
    over = _snt_out(monkeypatch, tmp_path, 170_000_000, 30_000_000,
                    30_000_000, apron1 + 1, 30_000_000)
    assert over["ok"] is True
    mia = _team_rows(over)["MIA"]
    assert mia["payroll_after"] == apron1 + 1
    assert mia["hard_cap"] == "first apron"
    assert mia["hard_cap_violations"] == ["first apron"]
    assert over["legal"] is False
    assert any("sign-and-trade acquisition" in issue
               and f"${apron1 + 1:,}" in issue
               and f"${apron1:,}" in issue
               for issue in over["issues"])


def test_snt_receiver_first_apron_boundary_2023_24(monkeypatch, tmp_path):
    apron1 = CAP_LINES["2023-24"][2]
    exact = _snt_out(monkeypatch, tmp_path, 150_000_000, 30_000_000,
                     30_000_000, apron1, 30_000_000, "2023-24")
    assert exact["ok"] is True
    mia = _team_rows(exact)["MIA"]
    assert mia["payroll_after"] == apron1
    assert mia["hard_cap"] == "first apron"
    assert mia["hard_cap_violations"] == []
    assert exact["legal"] is True, exact["issues"]

    over = _snt_out(monkeypatch, tmp_path, 150_000_000, 30_000_000,
                    30_000_000, apron1 + 1, 30_000_000, "2023-24")
    mia_over = _team_rows(over)["MIA"]
    assert mia_over["payroll_after"] == apron1 + 1
    assert mia_over["hard_cap"] == "first apron"
    assert mia_over["hard_cap_violations"] == ["first apron"]
    assert over["legal"] is False


def test_non_byc_snt_outgoing_uses_new_salary_and_can_make_trade_legal(
        monkeypatch, tmp_path):
    out = _snt_out(monkeypatch, tmp_path, 210_000_000, 10_000_000,
                   12_000_000, 150_000_000, 12_000_000)
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["outgoing"] == 10_000_000
    assert bos["outgoing_matching"] == 12_000_000
    assert bos["incoming"] == 12_000_000
    assert bos["over_apron1"] is True
    assert bos["matching_ok"] is True
    assert out["legal"] is True, out["issues"]


def test_non_byc_snt_outgoing_new_salary_can_make_trade_illegal(
        monkeypatch, tmp_path):
    out = _snt_out(monkeypatch, tmp_path, 225_000_000, 20_000_000,
                   15_000_000, 150_000_000, 16_000_000)
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["outgoing"] == 20_000_000
    assert bos["outgoing_matching"] == 15_000_000
    assert bos["incoming"] == 16_000_000
    assert bos["over_apron1"] is True
    assert bos["matching_ok"] is False
    assert out["legal"] is False
    assert any("takes back too much" in issue for issue in out["issues"])


def test_byc_outgoing_is_half_new_salary_when_greater_than_prior(
        monkeypatch, tmp_path):
    out = _snt_out(monkeypatch, tmp_path, 170_000_000, 10_000_000,
                   30_000_000, 170_000_000, 15_000_000)
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["outgoing"] == 10_000_000
    assert bos["outgoing_matching"] == 15_000_000
    assert bos["byc_note"] == (
        "Alpha One counts at $15,000,000 outgoing under base-year compensation")


def test_byc_outgoing_is_prior_salary_when_greater_than_half_new(
        monkeypatch, tmp_path):
    out = _snt_out(monkeypatch, tmp_path, 170_000_000, 20_000_000,
                   30_000_000, 170_000_000, 20_000_000)
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["outgoing"] == 20_000_000
    assert bos["outgoing_matching"] == 20_000_000
    assert bos["byc_note"] == (
        "Alpha One counts at $20,000,000 outgoing under base-year compensation")


def test_aggregation_trigger_not_used_when_one_outgoing_player_matches(
        monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 195_000_000,
                  [("Alpha One", 20_000_000), ("Delta Four", 1_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 20_100_000)]))
    out = get_trade_legality.invoke({
        "legs": '[{"from":"BOS","to":"MIA","players":"Alpha One, Delta Four"},'
                '{"from":"MIA","to":"BOS","players":"Beta Two"}]',
        "season": "2026-27",
    })
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["matching_structure"] == "standard_simultaneous"
    assert bos["aggregates"] is False
    assert bos["hard_cap"] == ""
    assert bos["matching_ok"] is True
    assert out["legal"] is True, out["issues"]


def test_expanded_matching_with_multiple_outgoing_is_not_aggregation_trigger(
        monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 190_000_000,
                  [("Alpha One", 15_000_000), ("Delta Four", 15_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 30_250_001)]))
    out = get_trade_legality.invoke({
        "legs": '[{"from":"BOS","to":"MIA","players":"Alpha One, Delta Four"},'
                '{"from":"MIA","to":"BOS","players":"Beta Two"}]',
        "season": "2026-27",
    })
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["incoming"] == 30_250_001
    assert bos["expanded_required"] is True
    assert bos["aggregates"] is False
    assert bos["hard_cap"] == "first apron"
    assert bos["hard_cap_causes"] == {"first apron": ["expanded salary matching"]}


def test_second_apron_team_can_use_one_outgoing_player_without_aggregating(
        monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 230_000_000,
                  [("Alpha One", 20_000_000), ("Delta Four", 1_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 20_000_000)]))
    out = get_trade_legality.invoke({
        "legs": '[{"from":"BOS","to":"MIA","players":"Alpha One, Delta Four"},'
                '{"from":"MIA","to":"BOS","players":"Beta Two"}]',
        "season": "2026-27",
    })
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["payroll_after"] == 229_000_000
    assert bos["over_apron2"] is True
    assert bos["aggregates"] is False
    assert bos["hard_cap"] == ""
    assert bos["matching_ok"] is True
    assert out["legal"] is True, out["issues"]


def test_snt_sender_receiving_salary_is_not_sign_and_trade_tpe_use(
        monkeypatch, tmp_path):
    out = _snt_out(monkeypatch, tmp_path, 230_000_000, 20_000_000,
                   20_000_000, 150_000_000, 20_000_000)
    assert out["ok"] is True
    rows = _team_rows(out)
    assert rows["BOS"]["payroll_after"] == 230_000_000
    assert rows["BOS"]["over_apron2"] is True
    assert rows["BOS"]["aggregates"] is False
    assert rows["BOS"]["hard_cap"] == ""
    assert rows["BOS"]["hard_cap_violations"] == []
    assert rows["MIA"]["hard_cap"] == "first apron"
    assert out["legal"] is True, out["issues"]


def test_partial_snt_name_resolves_unique_receiver_and_first_apron_cap(
        monkeypatch, tmp_path):
    apron1 = CAP_LINES["2026-27"][2]
    out = _snt_out(monkeypatch, tmp_path, 170_000_000, 30_000_000,
                   30_000_000, apron1 + 1, 30_000_000,
                   snt_name="Alpha")
    assert out["ok"] is True
    rows = _team_rows(out)
    assert rows["MIA"]["payroll_after"] == apron1 + 1
    assert rows["MIA"]["hard_cap"] == "first apron"
    assert rows["MIA"]["hard_cap_violations"] == ["first apron"]
    assert rows["BOS"]["outgoing_matching"] == 30_000_000
    assert out["legal"] is False
    assert any("sign-and-trade acquisition" in issue for issue in out["issues"])


def test_partial_snt_name_uses_new_salary_and_byc_identity(monkeypatch, tmp_path):
    out = _snt_out(monkeypatch, tmp_path, 170_000_000, 30_000_000,
                   40_000_000, 170_000_000, 30_000_000,
                   snt_name="Alpha")
    assert out["ok"] is True
    rows = _team_rows(out)
    assert rows["BOS"]["outgoing"] == 30_000_000
    assert rows["BOS"]["outgoing_matching"] == 30_000_000
    assert rows["BOS"]["byc_note"] == (
        "Alpha One counts at $30,000,000 outgoing under base-year compensation")
    assert rows["MIA"]["incoming"] == 40_000_000


def test_partial_leg_name_resolves_same_snt_identity(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 170_000_000, [("Alpha One", 30_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 30_000_000)]))
    out = get_trade_legality.invoke({
        "legs": json.dumps([
            {"from": "BOS", "to": "MIA", "players": "Alpha"},
            {"from": "MIA", "to": "BOS", "players": "Beta Two"},
        ]),
        "sign_and_trade": json.dumps(
            {"player": "Alpha One", "new_salary": 40_000_000, "years": 3}),
        "season": "2026-27",
    })
    assert out["ok"] is True, out.get("error")
    rows = _team_rows(out)
    assert rows["BOS"]["outgoing_matching"] == 30_000_000
    assert rows["MIA"]["incoming"] == 40_000_000
    assert rows["MIA"]["hard_cap"] == "first apron"


def test_ambiguous_partial_snt_name_fails_closed(monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 180_000_000,
                  [("Alpha One", 10_000_000), ("Alpha Two", 10_000_000)])
          + _roster("MIA", 150_000_000, [("Beta Two", 20_000_000)]))
    out = get_trade_legality.invoke({
        "legs": json.dumps([
            {"from": "BOS", "to": "MIA", "players": "Alpha One, Alpha Two"},
            {"from": "MIA", "to": "BOS", "players": "Beta Two"},
        ]),
        "sign_and_trade": json.dumps(
            {"player": "Alpha", "new_salary": 12_000_000, "years": 3}),
        "season": "2026-27",
    })
    assert out["ok"] is False
    assert "ambiguous" in out["error"]


def test_unmatched_snt_name_fails_closed(monkeypatch, tmp_path):
    out = _snt_out(monkeypatch, tmp_path, 170_000_000, 30_000_000,
                   30_000_000, 170_000_000, 30_000_000,
                   snt_name="Ghost Nobody")
    assert out["ok"] is False
    assert "is not in any leg" in out["error"]


def test_second_apron_pairwise_exact_standard_matches_do_not_aggregate(
        monkeypatch, tmp_path):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 230_000_000,
                  [("Alpha One", 15_000_000), ("Delta Four", 15_000_000)])
          + _roster("MIA", 150_000_000,
                    [("Beta Two", 15_000_000),
                     ("Gamma Three", 15_000_000)]))
    out = get_trade_legality.invoke({
        "legs": json.dumps([
            {"from": "BOS", "to": "MIA", "players": "Alpha One, Delta Four"},
            {"from": "MIA", "to": "BOS", "players": "Beta Two, Gamma Three"},
        ]),
        "season": "2026-27",
    })
    assert out["ok"] is True
    bos = _team_rows(out)["BOS"]
    assert bos["payroll_after"] == 230_000_000
    assert bos["over_apron2"] is True
    assert bos["matching_ok"] is True
    assert bos["aggregates"] is False
    assert bos["hard_cap"] == ""
    assert bos["hard_cap_violations"] == []
    assert out["legal"] is True, out["issues"]


def _ordered_tpe_out(monkeypatch, tmp_path, rows):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path,
          _roster("BOS", 203_000_000, [])
          + _roster("MIA", 150_000_000, [("Alpha One", 8_000_000)]))
    return get_trade_legality.invoke({
        "legs": '[{"from":"MIA","to":"BOS","players":"Alpha One"}]',
        "tpe": json.dumps(rows),
        "season": "2026-27",
    })


def test_tpe_election_prefers_legal_current_exception_in_either_input_order(
        monkeypatch, tmp_path):
    prior = {"team": "BOS", "amount": 8_000_000, "kind": "ordinary",
             "origin_season": "2025-26"}
    current = {"team": "BOS", "amount": 8_000_000, "kind": "ordinary",
               "origin_season": "2026-27"}
    for rows in ([prior, current], [current, prior]):
        out = _ordered_tpe_out(monkeypatch, tmp_path, rows)
        assert out["ok"] is True
        bos = _team_rows(out)["BOS"]
        assert bos["payroll_after"] == 211_000_000
        assert bos["tpe_used"] == 8_000_000
        assert bos["hard_cap"] == ""
        assert bos["matching_ok"] is True
        assert out["legal"] is True, out["issues"]


def _public_trade(monkeypatch, tmp_path, rows, legs, snt=None, tpes=None):
    from shared.tools import get_trade_legality

    _seed(monkeypatch, tmp_path, rows)
    args = {"legs": json.dumps(legs), "season": "2026-27"}
    if snt is not None:
        args["sign_and_trade"] = json.dumps(snt)
    if tpes is not None:
        args["tpe"] = json.dumps(tpes)
    return get_trade_legality.invoke(args)


def test_exact_snt_identity_does_not_rewrite_superstring_teammate(
        monkeypatch, tmp_path):
    rows = (_roster("BOS", 211_000_000,
                    [("Alpha One", 10_000_000),
                     ("Alpha One Jr", 10_000_000)])
            + _roster("MIA", 150_000_000, [("Beta Two", 24_000_000)]))
    out = _public_trade(
        monkeypatch, tmp_path, rows,
        [{"from": "BOS", "to": "MIA",
          "players": "Alpha One, Alpha One Jr"},
         {"from": "MIA", "to": "BOS", "players": "Beta Two"}],
        {"player": "Alpha One", "new_salary": 12_000_000, "years": 3})
    assert out["ok"] is True
    rows_by_team = _team_rows(out)
    bos = rows_by_team["BOS"]
    mia = rows_by_team["MIA"]
    assert bos["players_out"] == ["Alpha One", "Alpha One Jr"]
    assert bos["outgoing"] == 20_000_000
    assert bos["outgoing_matching"] == 22_000_000
    assert bos["incoming"] == 24_000_000
    assert bos["payroll_after"] == 215_000_000
    assert bos["matching_ok"] is False
    assert mia["players_in"] == ["Alpha One", "Alpha One Jr"]
    assert mia["incoming"] == 22_000_000
    assert out["legal"] is False
    assert any("BOS takes back too much" in issue for issue in out["issues"])


def _prefix_collision_trade(monkeypatch, tmp_path, exact_name=None,
                            exact_team="NYK", snt_player="Alpha One"):
    rows = (_roster("BOS", 170_000_000, [("Alpha Onee", 30_000_000)])
            + _roster("MIA", 170_000_000, [("Beta Two", 30_000_000)]))
    if exact_name is not None:
        rows.append((exact_name, exact_team, 5_000_000))
    return _public_trade(
        monkeypatch, tmp_path, rows,
        [{"from": "BOS", "to": "MIA", "players": "Alpha Onee"},
         {"from": "MIA", "to": "BOS", "players": "Beta Two"}],
        {"player": snt_player, "new_salary": 40_000_000, "years": 3})


def test_exact_snt_name_on_wrong_team_fails_closed(monkeypatch, tmp_path):
    out = _prefix_collision_trade(
        monkeypatch, tmp_path, "Alpha One", "MIA")
    assert out["ok"] is False
    assert "exactly matches Alpha One on MIA" in out["error"]
    assert "refusing to evaluate a similarly named player" in out["error"]


def test_exact_snt_name_on_cross_team_fails_closed(monkeypatch, tmp_path):
    out = _prefix_collision_trade(
        monkeypatch, tmp_path, "Alpha One", "NYK")
    assert out["ok"] is False
    assert "exactly matches Alpha One on NYK" in out["error"]
    assert "refusing to evaluate a similarly named player" in out["error"]


def test_unique_prefix_without_exact_player_still_resolves(monkeypatch, tmp_path):
    out = _prefix_collision_trade(
        monkeypatch, tmp_path, snt_player="Alpha")
    assert out["ok"] is True, out.get("error")
    mia = _team_rows(out)["MIA"]
    assert mia["players_in"] == ["Alpha Onee"]
    assert mia["incoming"] == 40_000_000


def test_prefix_collision_with_cross_team_exact_fails_closed(
        monkeypatch, tmp_path):
    out = _prefix_collision_trade(
        monkeypatch, tmp_path, "Alpha", "NYK", snt_player="Alpha")
    assert out["ok"] is False
    assert "exactly matches Alpha on NYK" in out["error"]


def test_genuine_aggregation_second_apron_exact_boundary_is_preserved(
        monkeypatch, tmp_path):
    apron2 = CAP_LINES["2026-27"][3]
    for target, expected_legal, violations in (
            (apron2, True, []), (apron2 + 1, False, ["second apron"])):
        rows = (_roster("BOS", target,
                        [("Alpha One", 15_000_000),
                         ("Delta Four", 15_000_000)])
                + _roster("MIA", 150_000_000, [("Beta Two", 30_000_000)]))
        out = _public_trade(
            monkeypatch, tmp_path, rows,
            [{"from": "BOS", "to": "MIA",
              "players": "Alpha One, Delta Four"},
             {"from": "MIA", "to": "BOS", "players": "Beta Two"}])
        assert out["ok"] is True
        bos = _team_rows(out)["BOS"]
        assert bos["payroll_after"] == target
        assert bos["aggregates"] is True
        assert bos["hard_cap"] == "second apron"
        assert bos["hard_cap_violations"] == violations
        assert out["legal"] is expected_legal
