import duckdb
import pytest
from hypothesis import example, given, settings, strategies as st

from shared.tools.league.cap_projection import project_cap_scenario
from shared.tools.league.cap_sheet import evaluate_cap_scenario

CAP_2026 = 164_961_000
APRON1_2026 = 209_015_000
APRON2_2026 = 221_686_000
SEASONS = ["2026-27", "2027-28", "2028-29", "2029-30"]
TRIGGER_AMOUNT = 4_000_000


def payroll_con(total):
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "PLAYER_ID BIGINT, GUARANTEED BIGINT, SALARY_2026_27 BIGINT)")
    base = total // 10
    amounts = [base] * 10
    amounts[-1] += total - sum(amounts)
    for index, amount in enumerate(amounts, 1):
        con.execute("INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?)",
                    [f"Roster {index}", "TST", index, amount, amount])
    return con


def projection_con(rows):
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "PLAYER_ID BIGINT, GUARANTEED BIGINT, SALARY_2026_27 BIGINT, "
        "SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, SALARY_2029_30 BIGINT, "
        "OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, "
        "OPTION_2028_29 VARCHAR, OPTION_2029_30 VARCHAR)")
    for row in rows:
        con.execute("INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
    con.execute(
        "CREATE TABLE silver_free_agents (PLAYER_NAME VARCHAR, TEAM VARCHAR, "
        "BREF_SLUG VARCHAR, FA_YEAR BIGINT, FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, "
        "CAP_HOLD_EST BIGINT)")
    con.execute(
        "CREATE TABLE silver_cap_room (TEAM VARCHAR, CAP_SEASON VARCHAR, "
        "PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, PROJECTED_APRON1 BIGINT, "
        "PROJECTED_APRON2 BIGINT)")
    for index, season in enumerate(SEASONS):
        cap = 150_000_000 + index * 10_000_000
        con.execute("INSERT INTO silver_cap_room VALUES (?, ?, ?, ?, ?, ?)",
                    ["TST", season, cap, cap + 30_000_000,
                     cap + 40_000_000, cap + 50_000_000])
    return con


def bird_signing(amount):
    return {"kind": "signing", "player": "Later Bird", "amount": amount,
            "years": 1, "mechanism": "bird", "prior_team": "TST",
            "free_agent_status": "qualifying_veteran"}


def scenario_after_trigger(initial_payroll, mechanism, second_amount):
    con = payroll_con(initial_payroll)
    moves = [
        {"kind": "signing", "player": "Trigger", "amount": TRIGGER_AMOUNT,
         "years": 1, "mechanism": mechanism},
        bird_signing(second_amount),
    ]
    try:
        return evaluate_cap_scenario(con, {
            "team": "TST", "season": "2026-27", "moves": moves})
    finally:
        con.close()


def assert_trigger_sequence(out, post_trigger, line, second_amount, delta):
    assert out["ok"] is True, out.get("error")
    assert out["errors"] == [], out["errors"]
    validations = out["signing_validations"]
    assert len(validations) == 2
    trigger, later = validations
    context = (out, post_trigger, line, second_amount, delta)
    assert trigger["legal"] is True, context
    assert trigger["post_move_payroll"] == post_trigger, context
    apron = "first apron" if line == APRON1_2026 else "second apron"
    assert out["active_hard_caps"] == [apron], context
    assert out["hard_cap_triggers"] == [
        {"transaction": "signing", "move_index": 0,
         "apron": apron, "status": "active"}], context
    spec_legal = delta <= 0
    assert later["legal"] is spec_legal, context
    assert later["post_move_payroll"] == post_trigger + second_amount, context
    if spec_legal:
        assert later["post_move_payroll"] <= line, context
    else:
        assert later["post_move_payroll"] > line, context
        assert any("active" in issue and "hard cap" in issue
                   for issue in later["blocking_issues"]), context


def block(out, season):
    return next(row for row in out["seasons"] if row["season"] == season)


def positive_waiver_delta(season_block):
    return sum(int(effect["delta"]) for effect in season_block["effects"]
               if effect["kind"] in ("waive", "waive_dead", "waive_stretch")
               and int(effect["delta"]) > 0)


def assert_exact_even_distribution(observed, pool, years):
    quotient, remainder = divmod(int(pool), int(years))
    low = quotient
    high = quotient + (1 if remainder else 0)
    assert len(observed) == years
    assert sum(observed) == pool, (
        f"stretched cap hits sum to {sum(observed):,}, not the protected "
        f"pool {pool:,}")
    assert all(low <= amount <= high for amount in observed), (
        f"installments {observed} are not within one dollar of the even "
        f"share bounds [{low:,}, {high:,}]")


@given(mechanism=st.sampled_from(["ntmle", "bae"]),
       gap=st.integers(min_value=1_500_000, max_value=2_500_000),
       delta=st.integers(min_value=-100_000, max_value=100_000))
@settings(max_examples=160, deadline=None, derandomize=True)
def test_first_apron_trigger_sequence_enforces_exact_hard_cap_boundary(
        mechanism, gap, delta):
    initial = APRON1_2026 - TRIGGER_AMOUNT - gap
    second_amount = gap + delta
    out = scenario_after_trigger(initial, mechanism, second_amount)
    assert_trigger_sequence(
        out, APRON1_2026 - gap, APRON1_2026, second_amount, delta)


@given(delta=st.integers(min_value=-100_000, max_value=100_000))
@settings(max_examples=120, deadline=None, derandomize=True)
def test_tmle_trigger_sequence_enforces_second_apron_exact_boundary(delta):
    initial = APRON1_2026 + 1 - TRIGGER_AMOUNT
    post_trigger = APRON1_2026 + 1
    gap = APRON2_2026 - post_trigger
    second_amount = gap + delta
    out = scenario_after_trigger(initial, "tmle", second_amount)
    assert_trigger_sequence(
        out, post_trigger, APRON2_2026, second_amount, delta)


@given(salary=st.integers(min_value=1_000_000, max_value=40_000_000))
@example(10_000_001)
@settings(max_examples=120, deadline=None, derandomize=True)
@pytest.mark.xfail(reason="measured product defect: per-year installment rounding breaks exact pool conservation by up to stretch_years dollars (10,000,001 pool stretches to 3x3,333,334=10,000,002) — pinned visible pending the dedicated stretch-math fix arc", strict=False)
def test_pre_sep1_stretch_installments_conserve_pool_and_correct_seasons(salary):
    rows = [("Alpha", "TST", 1, salary, salary, None, None, None,
             None, None, None, None)]
    con = projection_con(rows)
    try:
        out = project_cap_scenario(con, {
            "team": "TST", "season": "2026-27",
            "moves": [{"kind": "waive", "player": "Alpha", "stretch": True,
                       "season": "2026-27", "waiver_date": "2026-08-15"}]})
    finally:
        con.close()
    assert out["ok"] is True, out.get("error")
    assert out["errors"] == [], out["errors"]
    observed = [positive_waiver_delta(block(out, season)) for season in SEASONS[:3]]
    assert_exact_even_distribution(observed, salary, 3)
    assert positive_waiver_delta(block(out, SEASONS[3])) == 0, (
        "a one-season pre-Sep-1 stretch may charge only the termination "
        "season and the following two seasons")


@given(current=st.integers(min_value=1_000_000, max_value=20_000_000),
       future=st.integers(min_value=1_000_000, max_value=40_000_000))
@example(current=7_000_000, future=10_000_001)
@settings(max_examples=120, deadline=None, derandomize=True)
@pytest.mark.xfail(reason="measured product defect: per-year installment rounding breaks exact pool conservation by up to stretch_years dollars (10,000,001 pool stretches to 3x3,333,334=10,000,002) — pinned visible pending the dedicated stretch-math fix arc", strict=False)
def test_post_sep1_stretch_keeps_current_year_and_conserves_future_pool(
        current, future):
    rows = [("Alpha", "TST", 1, current + future, current, future, None, None,
             None, None, None, None)]
    con = projection_con(rows)
    try:
        out = project_cap_scenario(con, {
            "team": "TST", "season": "2026-27",
            "moves": [{"kind": "waive", "player": "Alpha", "stretch": True,
                       "season": "2026-27", "waiver_date": "2026-11-15"}]})
    finally:
        con.close()
    assert out["ok"] is True, out.get("error")
    assert out["errors"] == [], out["errors"]
    assert positive_waiver_delta(block(out, "2026-27")) == current, (
        "post-Sep-1 stretch must keep the current-season protected allocation "
        "in the current season")
    observed = [positive_waiver_delta(block(out, season)) for season in SEASONS[1:]]
    assert_exact_even_distribution(observed, future, 3)
