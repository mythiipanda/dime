import re
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb
from hypothesis import given, settings, strategies as st

from shared.contracts import normalize_name
from shared.tools.cap_rules import parse_league_evaluation_date
from shared.tools.league.cap_projection import project_cap_scenario
from shared.tools.league.cap_sheet import _ordered_option_decision_error, _scenario_season, evaluate_cap_scenario

EX = dict(max_examples=40, deadline=None, derandomize=True)


def season_label(start_year):
    return f"{start_year}-{(start_year + 1) % 100:02d}"


def salary_column(season):
    return "SALARY_" + season[:4] + "_" + season[-2:]


valid_seasons = st.integers(2024, 2034).map(season_label)


def scenario_memory_con():
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GUARANTEED BIGINT, "
        "SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT)")
    con.execute(
        "INSERT INTO silver_salaries VALUES "
        "('Steady Player', 'TST', 1, 30000000, 30000000, 30000000)")
    return con


@given(amounts=st.lists(st.integers(100_000, 5_000_000), min_size=1, max_size=4))
@settings(**EX)
def test_signing_validation_payroll_is_the_ordered_prefix_state(amounts):
    con = scenario_memory_con()
    moves = [
        {"kind": "signing", "player": f"Scenario Signing {index}", "amount": amount,
         "years": 1, "mechanism": "cap_room"}
        for index, amount in enumerate(amounts)
    ]
    try:
        out = evaluate_cap_scenario(con, {"team": "TST", "season": "2026-27", "moves": moves})
    finally:
        con.close()
    assert out["ok"] is True
    validations = out["signing_validations"]
    assert len(validations) == len(amounts)
    expected_before = 30_000_000
    for index, (amount, validation) in enumerate(zip(amounts, validations)):
        inferred_before = int(validation["post_move_payroll"]) - int(validation["team_salary_hit"])
        assert validation["move_index"] == index
        assert inferred_before == expected_before
        expected_before += amount


@given(requested=valid_seasons, target=valid_seasons,
       count=st.integers(1, 4), mixed=st.booleans())
@settings(**EX)
def test_option_only_scenarios_select_their_explicit_season_exactly(requested, target, count, mixed):
    moves = [{"kind": "option_decision", "player": f"Player {index}", "season": target}
             for index in range(count)]
    if mixed:
        moves.append({"kind": "signing", "player": "Newcomer", "amount": 1_000_000})
    season, rejected = _scenario_season(requested, moves)
    if mixed and target != requested:
        assert season == requested
        assert sorted(rejected) == list(range(count))
        assert all("one season" in error for error in rejected.values())
    else:
        assert season == target
        assert rejected == {}


@given(requested=valid_seasons, first=valid_seasons, second=valid_seasons)
@settings(**EX)
def test_mixed_explicit_option_seasons_never_share_one_scenario(requested, first, second):
    if first == second:
        return
    moves = [
        {"kind": "option_decision", "player": "First Player", "season": first},
        {"kind": "option_decision", "player": "Second Player", "season": second},
    ]
    season, rejected = _scenario_season(requested, moves)
    assert season == requested
    expected = {}
    for index, move_season in enumerate((first, second)):
        if move_season != requested or requested not in (first, second):
            expected[index] = rejected[index]
    assert sorted(rejected) == sorted(expected)
    assert all("one season" in error or "outside scenario season" in error
               for error in rejected.values())


@given(requested=valid_seasons,
       labels=st.lists(st.text(min_size=1, max_size=14).filter(lambda text: not re.fullmatch(r"\d{4}-\d{2}", text)), min_size=1, max_size=3))
@settings(**EX)
def test_invalid_option_season_labels_are_rejected_by_index(requested, labels):
    moves = [{"kind": "option_decision", "player": f"Player {index}", "season": label}
             for index, label in enumerate(labels)]
    season, rejected = _scenario_season(requested, moves)
    assert season == requested
    assert sorted(rejected) == list(range(len(labels)))
    assert all("invalid" in error for error in rejected.values())


@given(player_index=st.integers(0, 20), other_index=st.integers(0, 20),
       first_year=st.integers(2024, 2033), second_year=st.integers(2024, 2033),
       prior=st.sampled_from(["exercised", "declined"]),
       incoming=st.sampled_from(["exercised", "declined"]))
@settings(**EX)
def test_option_decision_identity_is_player_and_season_keyed(player_index, other_index, first_year, second_year, prior, incoming):
    player = f"Scenario Player {player_index}"
    other = f"Scenario Player {other_index}"
    first = season_label(first_year)
    second = season_label(second_year)
    sequence = {"option_decisions": {(normalize_name(player), first): prior}}
    cross_season = _ordered_option_decision_error(sequence, player, second, incoming)
    cross_player = _ordered_option_decision_error(sequence, other, first, incoming)
    same_key = _ordered_option_decision_error(sequence, player, first, incoming)
    if second != first:
        assert cross_season is None
    if normalize_name(other) != normalize_name(player):
        assert cross_player is None
    if prior == incoming:
        assert same_key is not None and "already" in same_key
    else:
        assert same_key is not None and "contradicts" in same_key


@given(day=st.dates(min_value=date(2000, 1, 1), max_value=date(2100, 12, 31)))
@settings(**EX)
def test_real_iso_evaluation_dates_round_trip_exactly(day):
    parsed, error = parse_league_evaluation_date(day.isoformat())
    assert error is None
    assert parsed == day


@given(value=st.sampled_from([
    "2026-02-29", "2025-02-29", "2026-02-31", "2026-04-31",
    "2026-13-01", "2026-00-10", "12/15/2026", "2026-1-15", "2026-01-5",
]))
@settings(**EX)
def test_impossible_or_malformed_evaluation_dates_never_default(value):
    parsed, error = parse_league_evaluation_date(value)
    assert parsed is None
    assert error == "evaluation_date must be YYYY-MM-DD"


def projection_memory_con(base_season, season_count):
    seasons = []
    year = int(base_season[:4])
    for index in range(season_count):
        seasons.append(season_label(year + index))
    columns = ", ".join(f"{salary_column(season)} BIGINT" for season in seasons)
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GUARANTEED BIGINT, "
        + columns + ")")
    values = ["Steady Player", "TST", 1, 30_000_000] + [10_000_000] * season_count
    con.execute(
        f"INSERT INTO silver_salaries VALUES ({', '.join(['?'] * len(values))})", values)
    return con, seasons


@given(start_year=st.integers(2024, 2032), raw_horizon=st.integers(-2, 8),
       coverage_count_delta=st.integers(0, 3))
@settings(max_examples=60, deadline=None, derandomize=True)
def test_projection_truncation_metadata_partitions_the_requested_horizon(start_year, raw_horizon, coverage_count_delta):
    base = season_label(start_year)
    forward = max(1, min(3, raw_horizon))
    requested_count = forward + 1
    coverage_count = max(1, requested_count - min(coverage_count_delta, requested_count - 1))
    con, available = projection_memory_con(base, coverage_count)
    try:
        out = project_cap_scenario(con, {"team": "TST", "season": base, "moves": [], "horizon": raw_horizon})
    finally:
        con.close()
    assert out["ok"] is True, out.get("error")
    requested = [season_label(start_year + index) for index in range(requested_count)]
    coverage = requested[:coverage_count]
    truncated = requested[coverage_count:]
    meta = out["meta"]
    assert meta["requested_seasons"] == requested
    assert meta["coverage"] == coverage
    assert meta["truncated_seasons"] == truncated
    assert meta["horizon_seasons"] == coverage
    assert [row["season"] for row in out["seasons"]] == coverage
    assert sorted(meta["coverage"] + meta["truncated_seasons"]) == sorted(requested)
    assert not set(meta["coverage"]) & set(meta["truncated_seasons"])
    if truncated:
        disclosure = next((text for text in out["disclosures"] if "seasons beyond warehouse salary coverage" in text), "")
        assert all(season in disclosure for season in truncated)
        assert all(season not in [row["season"] for row in out["seasons"]] for season in truncated)
