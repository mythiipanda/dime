import copy

import pytest

hypothesis = pytest.importorskip("hypothesis")
from hypothesis import given, settings, strategies as st

from shared.tools.signing_rules import (
    consume_signing_exception,
    initial_exception_state,
    minimum_salary,
    validate_signing,
)

CAP_2026 = 164_961_000
APRON1_2026 = 209_015_000
APRON2_2026 = 221_686_000
NTMLE_2026 = 15_044_000
TMLE_2026 = 6_064_000
BAE_2026 = 5_477_000
ROOM_2026 = 9_366_000

SPEC_CAPACITY = {
    "ntmle": NTMLE_2026,
    "tmle": TMLE_2026,
    "bae": BAE_2026,
    "room_exception": ROOM_2026,
}
SPEC_MAX_YEARS = {
    "ntmle": 4,
    "tmle": 2,
    "bae": 2,
    "room_exception": 3,
    "minimum": 2,
    "cap_room": 4,
}
USED_KEY = {
    "ntmle": "ntmle_used",
    "tmle": "tmle_used",
    "bae": "bae_used",
    "room_exception": "room_used",
}
TRIGGER_APRON = {
    "ntmle": APRON1_2026,
    "bae": APRON1_2026,
    "tmle": APRON2_2026,
}

OVER_CAP_STATE = {"operating_mode": "over_cap"}
BELOW_CAP_STATE = {"operating_mode": "below_cap"}


def make_move(amount, years=1, mechanism="ntmle", yos=1, bonus=0,
              schedule=None):
    move = {
        "player": "Property Player",
        "amount": amount,
        "years": years,
        "mechanism": mechanism,
        "years_of_service": yos,
    }
    if bonus:
        move["unlikely_bonus"] = bonus
    if schedule is not None:
        move["salary_schedule"] = schedule
    return move


def validate(move, payroll, state=None, active_hard_caps=None):
    return validate_signing(
        move, team="TST", payroll_before=payroll,
        exception_state=state if state is not None else OVER_CAP_STATE,
        active_hard_caps=active_hard_caps or [])


payrolls = st.integers(min_value=100_000_000, max_value=225_000_000)
amounts = st.integers(min_value=4_000_000, max_value=20_000_000)
service = st.integers(min_value=0, max_value=2)


@given(payroll=payrolls, amount=amounts, yos=service,
       mechanism=st.sampled_from(
           ["ntmle", "tmle", "bae", "cap_room", "auto"]),
       caps=st.lists(st.sampled_from(["first apron", "second apron"]),
                     unique=True))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_legal_signing_never_exceeds_active_hard_cap(
        payroll, amount, yos, mechanism, caps):
    if not caps:
        return
    move = make_move(amount, mechanism=mechanism, yos=yos)
    out = validate(move, payroll, active_hard_caps=caps)
    if out["legal"]:
        strictest = min(APRON1_2026 if label == "first apron" else APRON2_2026
                        for label in caps)
        assert payroll + amount <= strictest, (
            f"legal {mechanism} signing finishes at "
            f"{payroll + amount:,} above the active hard cap {strictest:,}")


@given(payroll=payrolls, amount=amounts, yos=service,
       mechanism=st.sampled_from(["ntmle", "bae", "tmle"]))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_triggered_hard_cap_never_exceeded_when_legal(
        payroll, amount, yos, mechanism):
    move = make_move(amount, mechanism=mechanism, yos=yos)
    out = validate(move, payroll)
    if out["legal"]:
        assert payroll + amount <= TRIGGER_APRON[mechanism], (
            f"legal {mechanism} signing finishes at {payroll + amount:,} "
            f"above the {mechanism} hard-cap line "
            f"{TRIGGER_APRON[mechanism]:,}")


@given(payroll=st.integers(min_value=CAP_2026, max_value=225_000_000),
       amount=amounts, yos=service,
       bonus=st.integers(min_value=0, max_value=2_000_000),
       mechanism=st.sampled_from(["ntmle", "tmle", "bae"]),
       prior_used=st.integers(min_value=0, max_value=20_000_000))
@settings(max_examples=400, deadline=None, derandomize=True)
def test_exception_capacity_soundness_both_directions(
        payroll, amount, yos, bonus, mechanism, prior_used):
    state = {"operating_mode": "over_cap", USED_KEY[mechanism]: prior_used}
    move = make_move(amount, mechanism=mechanism, yos=yos, bonus=bonus)
    out = validate(move, payroll, state=state)
    remaining = SPEC_CAPACITY[mechanism] - prior_used
    use = amount + bonus
    if out["legal"]:
        assert use <= remaining, (
            f"legal {mechanism} use of {use:,} exceeds remaining capacity "
            f"{remaining:,}")
    if use > remaining:
        assert not out["legal"], (
            f"{mechanism} use of {use:,} beyond remaining capacity "
            f"{remaining:,} validated as legal")


@given(amount=st.integers(min_value=5_500_000, max_value=NTMLE_2026),
       delta=st.integers(min_value=1, max_value=2_000_000),
       payroll=st.integers(min_value=170_000_000, max_value=193_000_000),
       yos=service,
       mechanism=st.sampled_from(["ntmle", "bae"]))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_amount_monotonicity_within_exception(
        amount, delta, payroll, yos, mechanism):
    high = make_move(amount, mechanism=mechanism, yos=yos)
    low = make_move(amount - delta, mechanism=mechanism, yos=yos)
    out_high = validate(high, payroll)
    out_low = validate(low, payroll)
    if out_high["legal"]:
        assert out_low["legal"], (
            f"{mechanism} legal at ${amount:,} but illegal at the smaller "
            f"${amount - delta:,} on the same payroll; exception legality "
            "must be monotone decreasing in amount")


@given(payroll=st.integers(min_value=CAP_2026, max_value=205_000_000),
       delta=st.integers(min_value=1, max_value=20_000_000),
       amount=st.integers(min_value=4_000_000, max_value=10_000_000),
       yos=service,
       mechanism=st.sampled_from(["ntmle", "bae"]))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_payroll_monotonicity_hard_cap_mechanisms(
        payroll, delta, amount, yos, mechanism):
    move_high = make_move(amount, mechanism=mechanism, yos=yos)
    move_low = make_move(amount, mechanism=mechanism, yos=yos)
    out_high = validate(move_high, payroll)
    out_low = validate(move_low, payroll - delta)
    if out_high["legal"]:
        assert out_low["legal"], (
            f"{mechanism} legal at payroll ${payroll:,} but illegal at the "
            f"lower payroll ${payroll - delta:,}; hard-cap legality must be "
            "monotone in payroll")


@given(payroll=payrolls, amount=amounts, yos=service)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_tmle_requires_post_move_above_first_apron(payroll, amount, yos):
    move = make_move(amount, mechanism="tmle", yos=yos)
    out = validate(move, payroll)
    if payroll + amount <= APRON1_2026:
        assert not out["legal"], (
            f"tmle validated legal finishing at {payroll + amount:,}, at or "
            f"below the first apron {APRON1_2026:,}")
    if out["legal"]:
        assert payroll + amount > APRON1_2026


@given(years=st.integers(min_value=1, max_value=7),
       amount=st.integers(min_value=4_000_000, max_value=8_000_000),
       yos=service,
       mechanism=st.sampled_from(
           ["ntmle", "tmle", "bae", "minimum", "cap_room"]))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_term_limit_oracle(years, amount, yos, mechanism):
    schedule = [amount] * years
    move = make_move(amount, years=years, mechanism=mechanism, yos=yos,
                     schedule=schedule)
    payroll = 190_000_000 if mechanism != "cap_room" else 120_000_000
    out = validate(move, payroll)
    if years > SPEC_MAX_YEARS[mechanism]:
        assert not out["legal"], (
            f"{mechanism} validated legal at {years} years beyond the "
            f"{SPEC_MAX_YEARS[mechanism]}-season limit")


@given(amount=amounts, yos=service,
       years=st.integers(min_value=1, max_value=2))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_bae_never_legal_in_consecutive_cap_years(amount, yos, years):
    state = {"operating_mode": "over_cap", "bae_used_prior_cap_year": True}
    move = make_move(amount, years=years, mechanism="bae", yos=yos,
                     schedule=[amount] * years)
    out = validate(move, 190_000_000, state=state)
    assert not out["legal"], (
        "bae validated legal despite prior-cap-year use; the bi-annual "
        "exception may not be used in consecutive Salary Cap Years")


@given(amount=st.integers(min_value=4_000_000, max_value=ROOM_2026),
       prior=st.sampled_from(["ntmle_used", "tmle_used", "bae_used"]),
       used=st.integers(min_value=1, max_value=5_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_room_exception_excluded_after_other_exception_use(
        amount, prior, used):
    state = {"operating_mode": "below_cap", prior: used}
    move = make_move(amount, mechanism="room_exception")
    out = validate(move, 120_000_000, state=state)
    assert not out["legal"], (
        f"room exception validated legal after {prior} use in the same cap "
        "year")


@given(amount=st.integers(min_value=4_000_000, max_value=NTMLE_2026),
       mechanism=st.sampled_from(["ntmle", "tmle", "bae"]),
       used=st.integers(min_value=1, max_value=5_000_000))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_over_cap_exceptions_excluded_after_room_use(amount, mechanism, used):
    state = {"operating_mode": "over_cap", "room_used": used}
    move = make_move(amount, mechanism=mechanism)
    out = validate(move, 190_000_000, state=state)
    assert not out["legal"], (
        f"{mechanism} validated legal after room exception use in the same "
        "cap year")


@given(amount=st.integers(min_value=4_000_000, max_value=ROOM_2026),
       mode=st.sampled_from(["over_cap", "unknown"]))
@settings(max_examples=100, deadline=None, derandomize=True)
def test_room_exception_requires_declared_below_cap_mode(amount, mode):
    state = {"operating_mode": mode}
    move = make_move(amount, mechanism="room_exception")
    out = validate(move, 120_000_000, state=state)
    assert not out["legal"], (
        f"room exception validated legal in operating mode '{mode}'")


@given(amount=st.integers(min_value=5_000_000, max_value=20_000_000),
       yos=service)
@settings(max_examples=100, deadline=None, derandomize=True)
def test_minimum_mechanism_never_legal_above_scaled_scale(amount, yos):
    move = make_move(amount, mechanism="minimum", yos=yos)
    out = validate(move, 190_000_000)
    assert not out["legal"], (
        f"minimum exception validated legal at ${amount:,}, above every "
        "conceivable scaled minimum salary")


@given(amount=st.integers(min_value=4_000_000, max_value=NTMLE_2026 - 2_000_000),
       second=st.integers(min_value=4_000_000, max_value=NTMLE_2026),
       yos=service)
@settings(max_examples=300, deadline=None, derandomize=True)
def test_consumption_conservation_and_cumulative_capacity(
        amount, second, yos):
    first_move = make_move(amount, mechanism="ntmle", yos=yos)
    first = validate(first_move, 180_000_000)
    state = initial_exception_state(OVER_CAP_STATE)
    if first["legal"]:
        consumed = consume_signing_exception(state, first)
        use = int((first.get("exception_use") or {}).get("amount") or 0)
        assert consumed["ntmle_used"] - state["ntmle_used"] == use, (
            "consumed exception ledger did not increase by exactly the "
            "validated use amount")
        second_move = make_move(second, mechanism="ntmle", yos=yos)
        out_second = validate(second_move, 180_000_000, state=consumed)
        if out_second["legal"]:
            assert amount + second <= NTMLE_2026, (
                f"cumulative ntmle use {amount + second:,} exceeds the "
                f"season capacity {NTMLE_2026:,}")
        if amount + second > NTMLE_2026:
            assert not out_second["legal"], (
                "cumulative ntmle use beyond season capacity validated as "
                "legal")
    else:
        consumed = consume_signing_exception(state, first)
        assert consumed["ntmle_used"] == state["ntmle_used"], (
            "illegal validation mutated the exception ledger")


@given(payroll=payrolls, amount=amounts, yos=service,
       years=st.integers(min_value=1, max_value=3),
       mechanism=st.sampled_from(
           ["auto", "ntmle", "tmle", "bae", "cap_room", "minimum"]))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_deterministic_and_input_immutable(payroll, amount, yos, years,
                                           mechanism):
    move = make_move(amount, years=years, mechanism=mechanism, yos=yos,
                     schedule=[amount] * years)
    snapshot = copy.deepcopy(move)
    first = validate(move, payroll)
    second = validate(move, payroll)
    assert first == second
    assert move == snapshot, "validate_signing mutated its input move"


@given(payroll=payrolls, amount=amounts, yos=service,
       mechanism=st.sampled_from(
           ["ntmle", "tmle", "bae", "cap_room", "minimum"]))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_explicit_legal_implies_auto_legal(payroll, amount, yos, mechanism):
    move = make_move(amount, mechanism=mechanism, yos=yos)
    explicit = validate(move, payroll)
    if not explicit["legal"]:
        return
    auto_move = make_move(amount, mechanism="auto", yos=yos)
    auto = validate(auto_move, payroll)
    assert auto["legal"], (
        f"explicit {mechanism} validated legal but auto inference found no "
        f"legal mechanism at the same inputs; auto outcome "
        f"{auto['outcome']!r} blocking {auto.get('blocking_issues')}")


@given(payroll=payrolls, amount=amounts, yos=service)
@settings(max_examples=200, deadline=None, derandomize=True)
def test_post_move_payroll_equals_payroll_plus_team_hit(payroll, amount, yos):
    move = make_move(amount, mechanism="ntmle", yos=yos)
    out = validate(move, payroll)
    assert out["post_move_payroll"] == payroll + out["team_salary_hit"]
    assert out["team_salary_hit"] == amount, (
        "team salary hit for a non-minimum signing by a player with under "
        "three years of service must be the full first-year amount; the "
        "league reimbursement adjustment only applies to one-year minimum "
        "contracts at three or more years of service")
    assert out["outcome"] in ("legal_approximation", "legal", "illegal",
                              "unknown")
    assert out["legal"] == out["outcome"].startswith("legal")


@given(yos=service,
       offset=st.integers(min_value=-3_000_000, max_value=3_000_000),
       cap_label=st.sampled_from(["first apron", "second apron"]))
@settings(max_examples=200, deadline=None, derandomize=True)
def test_minimum_signing_active_hard_cap_exact_boundary(yos, offset,
                                                        cap_label):
    amount = minimum_salary(yos, "2026-27", None)
    assert isinstance(amount, int) and amount > 0
    line = APRON1_2026 if cap_label == "first apron" else APRON2_2026
    payroll = line - amount + offset
    move = make_move(amount, mechanism="minimum", yos=yos)
    out = validate(move, payroll, active_hard_caps=[cap_label])
    if offset > 0:
        assert not out["legal"], (
            f"minimum signing finishing at {payroll + amount:,}, exactly "
            f"${offset:,} over the active {cap_label} hard cap {line:,}, "
            "validated as legal")
    else:
        assert out["legal"], (
            f"exact minimum signing finishing at or under the active "
            f"{cap_label} hard cap was rejected: "
            f"{out.get('blocking_issues')}")


@given(payroll=payrolls, amount=amounts, yos=service,
       mechanism=st.sampled_from(["ntmle", "bae", "tmle"]))
@settings(max_examples=300, deadline=None, derandomize=True)
def test_triggered_hard_cap_excess_is_decisive(payroll, amount, yos,
                                               mechanism):
    move = make_move(amount, mechanism=mechanism, yos=yos)
    out = validate(move, payroll)
    line = TRIGGER_APRON[mechanism]
    if payroll + amount > line:
        assert not out["legal"], (
            f"{mechanism} validated legal while finishing at "
            f"{payroll + amount:,} above its hard-cap line {line:,}")
