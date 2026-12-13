import duckdb
from hypothesis import example, given, settings, strategies as st

from shared.tools.cap_rules import CAP
from shared.tools.league.cap_sheet import evaluate_cap_scenario
from shared.tools.signing_rules import validate_signing

LINES = dict(CAP)
CAP_2026 = CAP["cap"]
APRON1_2026 = CAP["apron1"]
APRON2_2026 = CAP["apron2"]
NTMLE_2026 = 15_044_000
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


def run_scenario(moves, initial):
    con = payroll_con(initial)
    try:
        return evaluate_cap_scenario(con, {
            "team": "TST", "season": "2026-27", "moves": moves})
    finally:
        con.close()


def bird_signing(amount, name="Later Bird"):
    return {"kind": "signing", "player": name, "amount": amount,
            "years": 1, "mechanism": "bird", "prior_team": "TST",
            "free_agent_status": "qualifying_veteran"}


def ntmle_signing(amount, name):
    return {"kind": "signing", "player": name, "amount": amount,
            "years": 1, "mechanism": "ntmle"}


def trigger_signing(mechanism, amount=TRIGGER_AMOUNT):
    return {"kind": "signing", "player": "Trigger", "amount": amount,
            "years": 1, "mechanism": mechanism}


def snt_signing(amount=20_000_000, years=3):
    schedule = [amount]
    for year in range(1, years):
        schedule.append(schedule[-1] + amount * 5 // 100)
    return {"kind": "signing", "player": "SNT Player", "amount": amount,
            "years": years, "mechanism": "sign_and_trade",
            "salary_schedule": schedule, "years_of_service": 7,
            "prior_salary": 18_000_000,
            "free_agent_status": "qualifying_veteran", "prior_team": "TST"}


def validation_entries(out):
    return sorted(out["signing_validations"], key=lambda row: row["move_index"])


@given(mechanism=st.sampled_from(["ntmle", "bae"]),
       overhang=st.integers(min_value=-200_000, max_value=200_000))
@settings(max_examples=160, deadline=None, derandomize=True)
def test_prohibited_trigger_never_activates_hard_cap(mechanism, overhang):
    initial = APRON1_2026 - 1_000_000
    trigger_amount = 1_000_000 + overhang
    trigger = trigger_signing(mechanism, trigger_amount)
    post_trigger = initial + trigger_amount
    bird_amount = 30_000_000
    out = run_scenario([trigger, bird_signing(bird_amount)], initial)
    assert out["ok"] is True, out.get("error")
    validations = validation_entries(out)
    assert len(validations) == 2
    trigger_v, later = validations
    context = (out["hard_cap_triggers"], out["active_hard_caps"],
               post_trigger, overhang)
    spec_trigger_legal = post_trigger <= APRON1_2026
    assert trigger_v["legal"] is spec_trigger_legal, context
    if spec_trigger_legal:
        assert out["active_hard_caps"] == ["first apron"], context
        assert any(event["status"] == "active"
                   for event in out["hard_cap_triggers"]), context
    else:
        assert out["active_hard_caps"] == [], (
            "a prohibited trigger signing never happens, so it cannot "
            f"hard-cap the team: {context}")
        assert not any(event["status"] == "active"
                       for event in out["hard_cap_triggers"]), context
    later_post = post_trigger + bird_amount
    assert later["post_move_payroll"] == later_post, context
    spec_later_legal = (not spec_trigger_legal) or later_post <= APRON1_2026
    assert later["legal"] is spec_later_legal, (
        f"bird signing legality must track only the activated hard cap, "
        f"not the prohibited attempt: {context}")


@given(delta=st.integers(min_value=-150_000, max_value=150_000))
@example(0)
@settings(max_examples=140, deadline=None, derandomize=True)
def test_first_apron_hard_cap_persists_after_payroll_drop(delta):
    initial = APRON1_2026 - TRIGGER_AMOUNT - 2_000_000
    roster_one = initial // 10
    post_drop = initial + TRIGGER_AMOUNT - roster_one
    bird_amount = (APRON1_2026 + delta) - post_drop
    if bird_amount <= 0:
        return
    moves = [trigger_signing("ntmle"),
             {"kind": "trade_out", "player": "Roster 1"},
             bird_signing(bird_amount)]
    out = run_scenario(moves, initial)
    assert out["ok"] is True, out.get("error")
    validations = validation_entries(out)
    trigger_v, later = validations[0], validations[-1]
    context = (out["hard_cap_triggers"], out["active_hard_caps"],
               post_drop, bird_amount, delta)
    assert trigger_v["legal"] is True, context
    assert out["active_hard_caps"] == ["first apron"], context
    assert later["post_move_payroll"] == APRON1_2026 + delta, context
    assert later["legal"] is (delta <= 0), (
        "hard caps survive mid-season payroll drops: once triggered, the "
        f"first-apron ceiling binds every later transaction: {context}")
    if delta > 0:
        assert any("active" in issue and "hard cap" in issue
                   for issue in later["blocking_issues"]), context


@given(delta=st.integers(min_value=-150_000, max_value=150_000),
       between=st.integers(min_value=100_000, max_value=2_000_000))
@settings(max_examples=160, deadline=None, derandomize=True)
def test_second_apron_cap_permits_payroll_between_aprons(delta, between):
    initial = APRON1_2026 + 1 - TRIGGER_AMOUNT
    post_trigger = APRON1_2026 + 1
    first_bird = max(1_000_000, min(between, APRON2_2026 - post_trigger - 200_000))
    post_first = post_trigger + first_bird
    if not APRON1_2026 < post_first < APRON2_2026:
        return
    second_amount = (APRON2_2026 + delta) - post_first
    if second_amount <= 0:
        return
    moves = [trigger_signing("tmle"),
             bird_signing(first_bird, "Middle Bird"),
             bird_signing(second_amount)]
    out = run_scenario(moves, initial)
    assert out["ok"] is True, out.get("error")
    validations = validation_entries(out)
    trigger_v, middle, later = validations
    context = (out["hard_cap_triggers"], out["active_hard_caps"],
               post_first, second_amount, delta)
    assert trigger_v["legal"] is True, context
    assert out["active_hard_caps"] == ["second apron"], context
    assert post_first > APRON1_2026, context
    assert middle["legal"] is True, (
        "a second-apron hard cap must not impose the first-apron ceiling: "
        f"payroll between the aprons stays legal: {context}")
    assert later["post_move_payroll"] == APRON2_2026 + delta, context
    assert later["legal"] is (delta <= 0), context


@given(first=st.integers(min_value=4_000_000, max_value=12_000_000),
       second=st.integers(min_value=3_000_000, max_value=12_000_000))
@example(first=8_000_000, second=7_044_000)
@example(first=8_000_000, second=7_044_001)
@settings(max_examples=160, deadline=None, derandomize=True)
def test_split_ntmle_uses_aggregate_against_single_ceiling(first, second):
    initial = 180_000_000
    moves = [ntmle_signing(first, "Split One"), ntmle_signing(second, "Split Two")]
    out = run_scenario(moves, initial)
    assert out["ok"] is True, out.get("error")
    validations = validation_entries(out)
    assert len(validations) == 2
    one, two = validations
    context = (first, second, [v["legal"] for v in validations],
               [v.get("exception_remaining") for v in validations])
    assert one["legal"] is True, context
    spec_total_legal = first + second <= NTMLE_2026
    assert two["legal"] is spec_total_legal, (
        "the NTMLE is one exception with one ceiling: split uses must "
        f"aggregate against ${NTMLE_2026:,}, not re-reset per signing: "
        f"{context}")
    if spec_total_legal:
        assert two["exception_remaining"] == NTMLE_2026 - first - second, context
    else:
        assert any("exceeds" in issue for issue in two["blocking_issues"]), context


@given(used_key=st.sampled_from(["ntmle_used", "tmle_used", "bae_used"]),
       used=st.integers(min_value=1, max_value=5_000_000),
       amount=st.integers(min_value=1_000_000, max_value=9_000_000))
@settings(max_examples=120, deadline=None, derandomize=True)
def test_room_exception_unavailable_after_other_exception_use(used_key, used, amount):
    out = validate_signing(
        {"kind": "signing", "player": "X", "amount": amount, "years": 1,
         "mechanism": "room_exception"},
        team="TST", payroll_before=150_000_000, lines=LINES,
        season="2026-27", exception_state={used_key: used})
    assert out["legal"] is not True, (
        "room mid-level is unavailable in a cap year where BAE, NTMLE, or "
        f"TMLE was already used: {used_key}={used} amount={amount} "
        f"outcome={out['outcome']}")


@given(used=st.integers(min_value=1, max_value=5_000_000),
       mechanism=st.sampled_from(["ntmle", "tmle", "bae"]),
       amount=st.integers(min_value=1_000_000, max_value=5_000_000))
@settings(max_examples=120, deadline=None, derandomize=True)
def test_over_cap_exceptions_unavailable_after_room_use(used, mechanism, amount):
    out = validate_signing(
        {"kind": "signing", "player": "X", "amount": amount, "years": 1,
         "mechanism": mechanism},
        team="TST", payroll_before=180_000_000, lines=LINES,
        season="2026-27", exception_state={"room_used": used})
    assert out["legal"] is not True, (
        "BAE/NTMLE/TMLE are unavailable in a cap year where the room "
        f"mid-level was already used: room_used={used} mechanism={mechanism} "
        f"outcome={out['outcome']}")


@given(years=st.integers(min_value=1, max_value=7),
       amount=st.integers(min_value=2_000_000, max_value=35_000_000))
@settings(max_examples=160, deadline=None, derandomize=True)
def test_sign_and_trade_term_bounds_and_first_apron_trigger_contract(years, amount):
    schedule = [amount]
    for _ in range(1, years):
        schedule.append(schedule[-1] + amount * 5 // 100)
    move = {"kind": "signing", "player": "X", "amount": amount,
            "years": years, "mechanism": "sign_and_trade",
            "salary_schedule": schedule, "years_of_service": 7,
            "prior_salary": 18_000_000,
            "free_agent_status": "qualifying_veteran", "prior_team": "TST"}
    out = validate_signing(move, team="TST", payroll_before=180_000_000,
                           lines=LINES, season="2026-27")
    context = (years, amount, out["outcome"], out["blocking_issues"])
    if years < 3 or years > 4:
        assert out["legal"] is not True, (
            "sign-and-trade contracts must cover three or four seasons "
            f"excluding options: {context}")
    if out["legal"]:
        assert 3 <= years <= 4, context
        assert out["hard_cap_trigger"] == "first apron", (
            "every legal sign-and-trade must declare the acquiring-team "
            f"first-apron hard-cap consequence: {context}")


@given(delta=st.integers(min_value=-150_000, max_value=150_000))
@example(0)
@settings(max_examples=140, deadline=None, derandomize=True)
def test_sign_and_trade_scenario_hard_cap_binds_later_signings(delta):
    initial = 150_000_000
    snt = snt_signing()
    post_snt = initial + 20_000_000
    bird_amount = (APRON1_2026 + delta) - post_snt
    moves = [snt, bird_signing(bird_amount)]
    out = run_scenario(moves, initial)
    assert out["ok"] is True, out.get("error")
    validations = validation_entries(out)
    snt_v, later = validations
    context = (out["hard_cap_triggers"], out["active_hard_caps"],
               bird_amount, delta, snt_v["outcome"])
    assert snt_v["legal"] is True, context
    assert "first apron" in out["active_hard_caps"], (
        "a legal sign-and-trade activates the first-apron hard cap in the "
        f"scenario ledger: {context}")
    assert later["post_move_payroll"] == APRON1_2026 + delta, context
    assert later["legal"] is (delta <= 0), (
        "the sign-and-trade hard cap must bind subsequent transactions at "
        f"the first apron exactly: {context}")


@given(mechanism=st.sampled_from(["bird", "non_bird", "ntmle", "minimum"]),
       overhang=st.integers(min_value=1, max_value=3_000_000))
@settings(max_examples=140, deadline=None, derandomize=True)
def test_active_first_apron_cap_binds_every_mechanism_uniformly(mechanism, overhang):
    payroll_before = 200_000_000
    amount = (APRON1_2026 + overhang) - payroll_before
    move = {"kind": "signing", "player": "X", "amount": amount,
            "years": 1, "mechanism": mechanism, "prior_team": "TST",
            "free_agent_status": "qualifying_veteran",
            "years_of_service": 5}
    if mechanism == "minimum":
        move["amount"] = amount
    out = validate_signing(move, team="TST", payroll_before=payroll_before,
                           lines=LINES, season="2026-27",
                           active_hard_caps=["first apron"])
    assert out["post_move_payroll"] == APRON1_2026 + overhang, out["post_move_payroll"]
    assert out["legal"] is not True, (
        "an active hard cap is a team-level ceiling: no mechanism may take "
        f"payroll above it: mechanism={mechanism} overhang={overhang} "
        f"outcome={out['outcome']} blocking={out['blocking_issues'][:1]}")
