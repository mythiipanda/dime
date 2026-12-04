import sys
from collections import Counter
from datetime import date
from pathlib import Path

import duckdb
from hypothesis import assume, given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.league.cap_projection import project_cap_scenario
from shared.tools.league.cap_projection_output import _ordering_notes, _tpe_disclosures
from shared.tools.league.cap_projection_rules import protection_allocation

EX = dict(max_examples=50, deadline=None, derandomize=True)
SEASONS = ["2026-27", "2027-28", "2028-29", "2029-30"]


def season_label(start_year):
    return f"{start_year}-{(start_year + 1) % 100:02d}"


def projection_con(rows):
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GUARANTEED BIGINT, "
        "SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, "
        "SALARY_2029_30 BIGINT, OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, "
        "OPTION_2028_29 VARCHAR, OPTION_2029_30 VARCHAR)")
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)
    con.execute(
        "CREATE TABLE silver_cap_room ("
        "TEAM VARCHAR, CAP_SEASON VARCHAR, PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, "
        "PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT)")
    cap_rows = []
    for index, season in enumerate(SEASONS[1:], start=1):
        cap = 150_000_000 + index * 10_000_000
        cap_rows.append(("TST", season, cap, cap + 30_000_000,
                         cap + 40_000_000, cap + 50_000_000))
    con.executemany("INSERT INTO silver_cap_room VALUES (?, ?, ?, ?, ?, ?)", cap_rows)
    return con


def project(con, moves, season="2026-27"):
    return project_cap_scenario(con, {"team": "TST", "season": season, "moves": moves})


def block(output, season):
    return next(row for row in output["seasons"] if row["season"] == season)


def static_row(salaries):
    padded = list(salaries) + [None] * (4 - len(salaries))
    return ("Base Player", "TST", 1, sum(int(value or 0) for value in padded),
            *padded, None, None, None, None)


signing_case = st.tuples(
    st.integers(100_000, 12_000_000),
    st.integers(1, 4),
    st.integers(0, 3),
)


@given(base_salaries=st.lists(st.integers(0, 25_000_000), min_size=4, max_size=4),
       generated=st.lists(signing_case, min_size=0, max_size=5))
@settings(**EX)
def test_signing_composition_rows_effects_and_cap_arithmetic_reconcile(base_salaries, generated):
    con = projection_con([static_row(base_salaries)])
    moves = [
        {"kind": "signing", "player": f"Scenario Signing {index}", "amount": amount,
         "years": years, "season": SEASONS[target_index]}
        for index, (amount, years, target_index) in enumerate(generated)
    ]
    try:
        out = project(con, moves)
    finally:
        con.close()
    assert out["ok"] is True
    assert out["errors"] == []
    for season_index, season in enumerate(SEASONS):
        row = block(out, season)
        expected_rows = []
        if base_salaries[season_index]:
            expected_rows.append(("Base Player", base_salaries[season_index]))
        for move_index, (amount, years, target_index) in enumerate(generated):
            if target_index <= season_index < target_index + years:
                expected_rows.append((f"Scenario Signing {move_index}", amount))
        actual_rows = Counter((str(player["player"]), int(player["salary"]))
                              for player in row["players"])
        assert actual_rows == Counter(expected_rows)
        effect_sum = sum(int(effect["delta"]) for effect in row["effects"])
        assert row["pay_after"] == row["pay_before"] + effect_sum
        move_indexes = [int(effect["move"]) for effect in row["effects"]]
        assert move_indexes == sorted(move_indexes)
        assert row["lines"] is not None
        lines = row["lines"]
        pay_after = int(row["pay_after"])
        assert row["cap_room"] == lines["cap"] - pay_after
        assert row["state"]["over_tax"] is (pay_after > lines["tax"])
        assert row["state"]["over_apron1"] is (pay_after > lines["apron1"])
        assert row["state"]["over_apron2"] is (pay_after > lines["apron2"])
        assert row["state"]["room_apron1"] == lines["apron1"] - pay_after
        assert row["state"]["room_apron2"] == lines["apron2"] - pay_after


def same_season_ordering_effect(move, kind, detail, delta, **extra):
    return {"move": move, "kind": kind, "detail": detail, "delta": delta, **extra}


@st.composite
def same_season_ordering_effects_case(draw):
    pay_before = draw(st.integers(40_000_000, 180_000_000))
    cap = draw(st.integers(140_000_000, 230_000_000))
    effects = []
    for move in range(draw(st.integers(1, 5))):
        if draw(st.booleans()):
            effects.append(same_season_ordering_effect(
                move, "signing", f"sign {move}", draw(st.integers(100_000, 25_000_000))))
        else:
            effects.append(same_season_ordering_effect(
                move, "signing", f"sign {move}", draw(st.integers(100_000, 15_000_000)),
                exception="ntmle"))
        if draw(st.booleans()):
            effects.append(same_season_ordering_effect(
                move, "cap_hold_extinguished", f"hold {move}",
                -draw(st.integers(100_000, 20_000_000))))
    return pay_before, cap, effects


def expected_same_season_ordering_note_moves(effects, pay_before, cap):
    expected = []
    running_pay = int(pay_before)
    for move in sorted({int(effect["move"]) for effect in effects}):
        move_effects = [effect for effect in effects if int(effect["move"]) == move]
        simultaneous = sum(int(effect["delta"]) for effect in move_effects
                           if effect["kind"] == "cap_hold_extinguished")
        for effect in move_effects:
            if not (effect["kind"] == "signing"
                    and effect.get("exception", "cap_room") == "cap_room"):
                continue
            if int(effect["delta"]) > cap - (running_pay + simultaneous):
                expected.append(move)
        running_pay += sum(int(effect["delta"]) for effect in move_effects)
    return expected


@given(case=same_season_ordering_effects_case())
@settings(**EX)
def test_same_season_ordering_notes_match_ordered_prefix_output_contract(case):
    pay_before, cap, effects = case
    notes = _ordering_notes(effects, pay_before, cap)
    expected = expected_same_season_ordering_note_moves(effects, pay_before, cap)
    assert len(notes) == len(expected)
    for note, move in zip(notes, expected):
        assert note.startswith(f"move {move}:")


def cross_season_ordering_probe_moves(reverse):
    one_year = {"kind": "signing", "player": "One Year Signing", "amount": 120_000_000,
                "years": 1, "season": "2027-28"}
    carryover = {"kind": "signing", "player": "Carryover Signing", "amount": 50_000_000,
                 "years": 3, "season": "2026-27"}
    moves = [one_year, carryover]
    return list(reversed(moves)) if reverse else moves


def test_cross_season_carryover_output_contract_leaves_note_semantics_unpinned():
    for reverse in (False, True):
        con = projection_con([static_row([0, 0, 0, 0])])
        try:
            out = project(con, cross_season_ordering_probe_moves(reverse))
        finally:
            con.close()
        assert out["ok"] is True
        assert out["errors"] == []
        row = block(out, "2027-28")
        actual_rows = Counter((str(player["player"]), int(player["salary"]))
                              for player in row["players"])
        assert actual_rows == Counter([("One Year Signing", 120_000_000),
                                       ("Carryover Signing", 50_000_000)])
        effect_sum = sum(int(effect["delta"]) for effect in row["effects"])
        assert row["pay_after"] == row["pay_before"] + effect_sum
        assert row["pay_after"] == 170_000_000
        assert row["lines"]["cap"] == 160_000_000
        assert isinstance(row["ordering_notes"], list)
        assert all(isinstance(note, str) and note.startswith("move ")
                   for note in row["ordering_notes"])


malformed_entry = st.one_of(
    st.tuples(st.just("valid"), st.integers(100_000, 5_000_000)),
    st.tuples(st.just("unknown"), st.sampled_from(["", "sign", "buyout"])),
    st.tuples(st.just("outside"), st.sampled_from(["2025-26", "2030-31", "not-a-season"])),
    st.tuples(st.just("nonobject"), st.sampled_from([None, 7, "move"])),
)


@given(entries=st.lists(malformed_entry, min_size=1, max_size=7))
@settings(**EX)
def test_malformed_moves_error_by_original_index_without_changing_payroll(entries):
    con = projection_con([static_row([10_000_000, 10_000_000, 10_000_000, None])])
    moves = []
    valid_amounts = []
    invalid_indexes = []
    for index, (kind, value) in enumerate(entries):
        if kind == "valid":
            moves.append({"kind": "signing", "player": f"Valid Signing {index}",
                          "amount": value, "years": 1, "season": "2026-27"})
            valid_amounts.append(value)
        elif kind == "unknown":
            moves.append({"kind": value, "player": f"Malformed {index}", "season": "2026-27"})
            invalid_indexes.append(index)
        elif kind == "outside":
            moves.append({"kind": "signing", "player": f"Outside {index}",
                          "amount": 1_000_000, "season": value})
            invalid_indexes.append(index)
        else:
            moves.append(value)
            invalid_indexes.append(index)
    try:
        out = project(con, moves)
    finally:
        con.close()
    assert out["ok"] is True
    assert {int(item["move"]) for item in out["errors"]} == set(invalid_indexes)
    first = block(out, "2026-27")
    assert first["pay_after"] == 10_000_000 + sum(valid_amounts)
    signed = {str(row["player"]) for row in first["players"]}
    assert signed == {"Base Player"} | {f"Valid Signing {index}"
                                        for index, (kind, _value) in enumerate(entries)
                                        if kind == "valid"}


@st.composite
def protection_case(draw):
    count = draw(st.integers(1, 4))
    amounts = draw(st.lists(st.integers(100_000, 20_000_000), min_size=count, max_size=count))
    target_index = draw(st.integers(0, count - 1))
    team_flags = draw(st.lists(st.booleans(), min_size=count, max_size=count))
    total = sum(amount for index, amount in enumerate(amounts)
                if index >= target_index and not team_flags[index])
    extra = draw(st.integers(0, 5_000_000))
    guaranteed = draw(st.integers(0, total + extra))
    return amounts, target_index, team_flags, guaranteed


@given(case=protection_case())
@settings(**EX)
def test_aggregate_protection_allocation_conserves_pool_in_salary_order(case):
    amounts, target_index, team_flags, guaranteed = case
    labels = [season_label(2026 + index) for index in range(len(amounts))]
    salary_by_season = dict(zip(labels, amounts))
    option_years = {label: "team" for label, flagged in zip(labels, team_flags) if flagged}
    target = labels[target_index]
    result = protection_allocation(salary_by_season, option_years, guaranteed, target)
    counted = [label for index, label in enumerate(labels)
               if index >= target_index and not team_flags[index]]
    assert sorted(result["allocation"]) == counted
    assert result["counted_seasons"] == counted
    total_salary = sum(salary_by_season[label] for label in counted)
    assert sum(result["allocation"].values()) == min(guaranteed, total_salary)
    partial_seen = False
    for label in counted:
        allocated = result["allocation"][label]
        assert 0 <= allocated <= salary_by_season[label]
        if partial_seen:
            assert allocated == 0
        if allocated < salary_by_season[label]:
            partial_seen = True
    assert result["exact"] is (guaranteed >= total_salary)


@given(amount=st.integers(1_000_000, 30_000_000),
       unvested=st.integers(0, 30_000_000),
       trigger=st.dates(min_value=date(2026, 7, 1), max_value=date(2029, 6, 30)),
       waiver=st.one_of(st.none(), st.dates(min_value=date(2026, 7, 1),
                                            max_value=date(2029, 6, 30))))
@settings(**EX)
def test_declared_protection_vesting_uses_exact_transaction_date_boundary(amount, unvested, trigger, waiver):
    assume(unvested <= amount)
    target = "2027-28"
    declared = {target: {"amount": amount, "unvested_amount": unvested,
                         "vesting_date": trigger.isoformat()}}
    result = protection_allocation({target: amount}, {}, None, target, declared,
                                   None if waiver is None else waiver.isoformat())
    if waiver is None:
        assert result["allocation"] == {target: unvested}
        assert result["exact"] is False
    elif waiver < trigger:
        assert result["allocation"] == {target: unvested}
        assert result["exact"] is True
    else:
        assert result["allocation"] == {target: amount}
        assert result["exact"] is True


@given(start_year=st.integers(2024, 2034), origin_delta=st.integers(-3, 2),
       amount=st.integers(1, 40_000_000), noise=st.booleans())
@settings(**EX)
def test_trade_exception_status_uses_exact_origin_year_boundaries(start_year, origin_delta, amount, noise):
    season = season_label(start_year)
    origin = start_year + origin_delta
    rows = [{"team": "TST", "amount": amount, "kind": "ordinary",
             "origin_year": origin, "exactness": "scenario_derived"}]
    if noise:
        rows.extend([{"team": "OTH", "amount": amount + 1, "origin_year": origin},
                     {"team": "TST", "amount": 0, "origin_year": origin},
                     {"team": "TST", "amount": amount + 2}])
    disclosed = _tpe_disclosures(rows, season, "TST", default_origin=start_year)
    assert len(disclosed) == (2 if noise else 1)
    matching = [row for row in disclosed if row["amount"] == amount]
    assert len(matching) == 1
    if origin + 1 < start_year:
        expected = "expired"
    elif origin > start_year:
        expected = "not yet available"
    else:
        expected = "active"
    assert matching[0]["status"] == expected
    assert matching[0]["exactness"] == "scenario_derived"


def option_projection_con():
    rows = [
        ("Alpha Option", "TST", 1, 21_000_000,
         5_000_000, 6_000_000, 7_000_000, None, "player", None, None, None),
        ("Beta Option", "TST", 2, 27_000_000,
         8_000_000, 9_000_000, 10_000_000, None, None, "team", None, None),
    ]
    return projection_con(rows)


@given(choice=st.integers(0, 1), variant=st.sampled_from(["canonical", "lower", "spaced"]))
@settings(**EX)
def test_option_decline_identity_is_player_scoped_and_normalized(choice, variant):
    players = [("Alpha Option", "2026-27", [5_000_000, 6_000_000, 7_000_000, None]),
               ("Beta Option", "2027-28", [8_000_000, 9_000_000, 10_000_000, None])]
    canonical, target, salaries = players[choice]
    other, _other_target, other_salaries = players[1 - choice]
    if variant == "lower":
        supplied = canonical.lower()
    elif variant == "spaced":
        supplied = "  " + canonical + "  "
    else:
        supplied = canonical
    con = option_projection_con()
    try:
        out = project(con, [{"kind": "option_decision", "player": supplied,
                             "exercise": False, "season": target}])
    finally:
        con.close()
    assert out["errors"] == []
    target_index = SEASONS.index(target)
    for season_index, season in enumerate(SEASONS):
        rows = {str(row["player"]): int(row["salary"]) for row in block(out, season)["players"]}
        if season_index >= target_index:
            assert canonical not in rows
        else:
            assert rows[canonical] == salaries[season_index]
        if other_salaries[season_index]:
            assert rows[other] == other_salaries[season_index]
