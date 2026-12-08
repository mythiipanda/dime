from typing import Any


def validate_placement_witness(salaries: list[int],
                               capacities: list[int],
                               required_bins: int,
                               assignment: list[int],
                               matching_limit: int | None = None
                               ) -> list[str]:
    violations: list[str] = []
    ordered = sorted((int(salary or 0) for salary in salaries), reverse=True)
    bins = [int(capacity or 0) for capacity in capacities]
    if matching_limit is not None and bins:
        bins[0] = min(bins[0], int(matching_limit))
    if len(assignment) != len(ordered):
        return [f"witness assignment has {len(assignment)} entries for "
                f"{len(ordered)} salaries"]
    totals = [0] * len(bins)
    used = 0
    for index, (salary, position) in enumerate(zip(ordered, assignment)):
        if salary <= 0:
            if position != -1:
                violations.append(
                    f"non-positive salary at rank {index} must be "
                    "unassigned (-1)")
            continue
        if not isinstance(position, int) or position < 0 or position >= len(bins):
            violations.append(
                f"salary {salary} at rank {index} assigned to invalid "
                f"bin {position}")
            continue
        totals[position] += salary
        used |= 1 << position
    for position, total in enumerate(totals):
        if total > bins[position]:
            violations.append(
                f"bin {position} holds {total} over capacity "
                f"{bins[position]}")
    missing = required_bins & ~used
    if missing:
        violations.append(
            f"required bins {bin(missing)} never receive a salary")
    positive_total = sum(salary for salary in ordered if salary > 0)
    assigned_total = sum(totals)
    if assigned_total != positive_total:
        violations.append(
            f"witness assigns {assigned_total} of {positive_total} "
            "positive salary")
    return violations


def find_placement_witness(salaries: list[int], capacities: list[int],
                           required_bins: int,
                           matching_limit: int | None = None
                           ) -> list[int] | None:
    ordered = sorted((int(salary or 0) for salary in salaries), reverse=True)
    bins = [int(capacity or 0) for capacity in capacities]
    if matching_limit is not None and bins:
        bins[0] = min(bins[0], int(matching_limit))
    chosen: list[int] = [-1] * len(ordered)

    def search(index: int, remaining: tuple[int, ...], used: int) -> bool:
        if index == len(ordered):
            return (used & required_bins) == required_bins
        salary = ordered[index]
        if salary <= 0:
            chosen[index] = -1
            return search(index + 1, remaining, used)
        seen: set[tuple[int, bool, bool, bool]] = set()
        for position, capacity in enumerate(remaining):
            marker = (capacity, position == 0,
                      bool(used & (1 << position)),
                      bool(required_bins & (1 << position)))
            if capacity < salary or marker in seen:
                continue
            seen.add(marker)
            reduced = (remaining[:position] + (capacity - salary,) +
                       remaining[position + 1:])
            chosen[index] = position
            if search(index + 1, reduced, used | (1 << position)):
                return True
        chosen[index] = -1
        return False

    if search(0, tuple(bins), 0):
        return list(chosen)
    return None


def evaluate_row_contracts(row: dict[str, Any],
                           lines: dict[str, Any]) -> list[str]:
    violations: list[str] = []
    team = row.get("team", "?")

    def fail(message: str) -> None:
        violations.append(f"{team}: {message}")

    amount_partial = bool(row.get("amount_unknown"))
    before_known = int(row.get("payroll_before_known")
                       or row.get("payroll_before") or 0)
    after_known = int(row.get("payroll_after_known")
                      or row.get("payroll_after") or 0)
    pay_before = before_known
    pay_after = after_known
    outgoing = int(row.get("outgoing") or 0)
    incoming = int(row.get("incoming") or 0)
    if amount_partial:
        for key, known in (("payroll_before", before_known),
                           ("payroll_after", after_known)):
            if row.get(key) is not None:
                fail(f"{key} must be null while salary amounts are unknown")
            if int(row.get(key + "_known") or -1) != known:
                fail(f"{key}_known does not carry the partial lower sum")
            if row.get(key + "_upper_bound") is not None:
                fail(f"{key}_upper_bound must be null for unbounded unknown salary")
    else:
        for key, known in (("payroll_before", before_known),
                           ("payroll_after", after_known)):
            if key + "_known" in row or key + "_upper_bound" in row:
                if row.get(key) != known or row.get(key + "_upper_bound") != known:
                    fail(f"{key}, {key}_known, and {key}_upper_bound diverge for exact payroll")
    if pay_after != pay_before - outgoing + incoming:
        fail(f"payroll arithmetic broken: {pay_before} - {outgoing} + "
             f"{incoming} != {pay_after}")
    apron1 = int(lines["apron1"])
    apron2 = int(lines["apron2"])
    expected_rule = ("exact" if not amount_partial or pay_after > apron2
                     else "unknown_partial_payroll")
    if row.get("payroll_rule_state", "exact") != expected_rule:
        fail(f"payroll_rule_state {row.get('payroll_rule_state')!r} inconsistent "
             f"with partial payroll {pay_after} vs apron2 {apron2}")
    rule_unknown = expected_rule == "unknown_partial_payroll"

    def expected_threshold(total: int, line: int) -> bool | None:
        if total > line:
            return True
        return None if rule_unknown else False

    if row.get("over_apron1") != expected_threshold(pay_after, apron1):
        fail(f"over_apron1 flag inconsistent with payroll lower bound {pay_after} "
             f"vs apron1 {apron1}")
    if row.get("over_apron2") != expected_threshold(pay_after, apron2):
        fail(f"over_apron2 flag inconsistent with payroll lower bound {pay_after} "
             f"vs apron2 {apron2}")
    if row.get("over_apron1_before") != expected_threshold(pay_before, apron1):
        fail("over_apron1_before flag inconsistent with payroll_before lower bound")
    if row.get("over_apron2_before") != expected_threshold(pay_before, apron2):
        fail("over_apron2_before flag inconsistent with payroll_before lower bound")
    if amount_partial:
        for key, line in (("room_apron1", apron1), ("room_apron2", apron2)):
            if row.get(key) is not None:
                fail(f"{key} must be null while salary amounts are unknown")
            if int(row.get(key + "_upper_bound") or 0) != line - pay_after:
                fail(f"{key}_upper_bound inconsistent with payroll lower bound")
    if row.get("over_apron2") and not row.get("over_apron1"):
        fail("over_apron2 without over_apron1 violates apron monotonicity")
    aprons = [part for part in str(row.get("hard_cap") or "").split("+")
              if part]
    if row.get("expanded_required") and "first apron" not in aprons:
        fail("expanded matching is a first-apron transaction but "
             f"hard_cap is {row.get('hard_cap')!r}")
    if row.get("aggregates") and "second apron" not in aprons:
        fail("aggregation is a second-apron transaction but "
             f"hard_cap is {row.get('hard_cap')!r}")
    raw_violations = row.get("hard_cap_violations")
    violation_state = row.get("hard_cap_violation_state", "exact")
    if rule_unknown and violation_state == "exact":
        fail("hard-cap violation state cannot be exact for unresolved partial payroll")
    if raw_violations is None:
        if violation_state != "unknown_partial_payroll":
            fail("null hard_cap_violations without unknown violation state")
        if row.get("hard_cap_nonviolation_provable") is not False:
            fail("unknown hard-cap state must not prove non-violation")
        declared_violations = []
    else:
        declared_violations = list(raw_violations)
        if violation_state != "exact":
            fail("materialized hard_cap_violations without exact violation state")
    for apron in declared_violations:
        if apron not in aprons:
            fail(f"hard-cap violation {apron!r} is not a triggered apron "
                 f"{aprons}")
    line_keys = {"first apron": apron1, "second apron": apron2}
    expected_lower = [apron for apron, line in line_keys.items()
                      if pay_after > line and apron in aprons]
    if violation_state == "unknown_partial_payroll":
        if list(row.get("hard_cap_violations_lower_bound") or []) != expected_lower:
            fail("hard_cap_violations_lower_bound does not carry every certain lower-bound violation")
    if violation_state == "exact":
        for apron, line in line_keys.items():
            exceeded = pay_after > line
            if (apron in declared_violations) != (exceeded and apron in aprons):
                fail(f"hard-cap violation membership for {apron} "
                     f"inconsistent: payroll lower bound {pay_after}, line {line}, "
                     f"triggered {apron in aprons}, declared "
                     f"{apron in declared_violations}")
    for key in ("outgoing", "incoming", "cash_out", "cash_in",
                "tpe_used", "allowed_incoming", "outgoing_matching"):
        if int(row.get(key) or 0) < 0:
            fail(f"{key} is negative")
    if int(row.get("cash_out_season") or 0) != (
            int(row.get("prior_cash_out_declared") or 0)
            + int(row.get("cash_out") or 0)):
        fail("cash_out_season does not equal prior declared plus trade cash")
    if int(row.get("cash_in_season") or 0) != (
            int(row.get("prior_cash_in_declared") or 0)
            + int(row.get("cash_in") or 0)):
        fail("cash_in_season does not equal prior declared plus trade cash")
    if not row.get("players_out") and outgoing:
        fail("positive outgoing salary with no outgoing players")
    if not row.get("players_in") and incoming:
        fail("positive incoming salary with no incoming players")
    active_tpes = [item for item in row.get("tpe_details") or []
                   if item.get("status") in ("current_year", "prior_year")]
    tpe_used = int(row.get("tpe_used") or 0)
    if tpe_used and not active_tpes:
        fail("tpe_used positive with no active traded player exceptions")
    if tpe_used > sum(int(item.get("amount") or 0) for item in active_tpes):
        fail("tpe_used exceeds the sum of active exception amounts")
    if row.get("matching_ok") is False and incoming <= 0:
        fail("matching failed with no incoming salary to match")
    if row.get("matching_ok") is None and not rule_unknown:
        fail("matching_ok is null without unknown partial payroll")
    return violations


def evaluate_result_contracts(result: dict[str, Any]) -> list[str]:
    violations: list[str] = []
    if not result.get("ok"):
        return violations
    lines = (result.get("meta") or {}).get("cap_lines") or {}
    rows = list(result.get("rows") or [])
    issues = list(result.get("issues") or [])
    legal = result.get("legal")
    payroll_unknown = any(row.get("payroll_rule_state") == "unknown_partial_payroll"
                          for row in rows)
    if legal is True and issues:
        violations.append("legal true despite emitted issues")
    elif legal is False and not issues:
        violations.append("legal false without emitted issues")
    elif legal is None and (issues or not payroll_unknown):
        violations.append("legal null without unresolved partial payroll")
    elif legal not in (True, False, None):
        violations.append(f"legal flag {legal!r} is not tri-state")
    for row in rows:
        violations.extend(evaluate_row_contracts(row, lines))
    has_snt = any(check.get("rule") == "sign-and-trade"
                  for check in result.get("checks") or [])
    if rows and not has_snt:
        total_in = sum(int(row.get("incoming") or 0) for row in rows)
        total_out = sum(int(row.get("outgoing") or 0) for row in rows)
        if total_in != total_out:
            violations.append(
                f"salary conservation broken: total incoming {total_in} "
                f"!= total outgoing {total_out}")
        total_cash_out = sum(int(row.get("cash_out") or 0) for row in rows)
        total_cash_in = sum(int(row.get("cash_in") or 0) for row in rows)
        if total_cash_in != total_cash_out:
            violations.append(
                f"cash conservation broken: total cash in {total_cash_in} "
                f"!= total cash out {total_cash_out}")
    for row in rows:
        team = row.get("team", "?")
        if row.get("matching_ok") is False:
            if not any("takes back too much" in issue and team in issue
                       for issue in issues):
                violations.append(
                    f"{team}: matching_ok is false but no takes-back-too-"
                    "much issue was emitted")
        if row.get("hard_cap_violations"):
            if not any("transaction is prohibited" in issue and team in issue
                       for issue in issues):
                violations.append(
                    f"{team}: hard-cap violations present but no "
                    "prohibition issue was emitted")
        if row.get("over_apron2") and row.get("aggregates"):
            if not any("cannot aggregate" in issue and team in issue
                       for issue in issues):
                violations.append(
                    f"{team}: aggregation above the second apron without "
                    "an aggregation issue")
        limit = row.get("cash_limit")
        if (limit and int(row.get("cash_out_season") or 0) > int(limit)
                and not any("trade cash limit" in issue and team in issue
                            for issue in issues)):
            violations.append(
                f"{team}: cash_out_season above the limit without a "
                "cash-limit issue")
    return violations


