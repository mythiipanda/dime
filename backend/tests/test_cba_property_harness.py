import copy
import os
import random
from datetime import date, timedelta

import duckdb
import pytest

from shared.tools.cap_rules import CAP, allowed_incoming, apron_state, expanded_tpe_band, transition_matching_state
from shared.tools.league.cap_lines import projection_cap_lines
from shared.tools.league.cap_projection import project_cap_scenario
from shared.tools.league.cba_cap import _payroll
from shared.tools.league.cba_two_way import (
    salary_row_cap_status,
    terminated_contract_fact,
    two_way_state_for_record,
    two_way_states,
)
from shared.tools.signing_rules import scaled_exception_rules

SEED = int(os.environ.get("CBA_PROPERTY_SEED", "20261130"))
CASES = int(os.environ.get("CBA_PROPERTY_CASES", "32"))
BASE_SEASON = "2026-27"
PROJECTION_SEASONS = ["2026-27", "2027-28", "2028-29", "2029-30"]
TPE_CONSTANTS = {
    "2023-24": 7_500_000,
    "2024-25": 7_752_000,
    "2025-26": 8_527_000,
    "2026-27": 9_096_000,
}
EXCEPTION_CONSTANTS = {
    "2023-24": {"room_exception": 7_723_000, "ntmle": 12_405_000, "tmle": 5_000_000, "bae": 4_516_000},
    "2024-25": {"room_exception": 7_983_000, "ntmle": 12_822_000, "tmle": 5_168_000, "bae": 4_668_000},
    "2025-26": {"room_exception": 8_781_000, "ntmle": 14_104_000, "tmle": 5_685_000, "bae": 5_134_000},
    "2026-27": {"room_exception": 9_366_000, "ntmle": 15_044_000, "tmle": 6_064_000, "bae": 5_477_000},
}
TEAM_ID = {"DAL": 1610612742, "MEM": 1610612763, "NYK": 1610612752}
TEAM_NAME = {"DAL": "mavericks", "MEM": "grizzlies", "NYK": "knicks"}


def shift_season(season, years):
    start = int(str(season)[:4]) + int(years)
    return f"{start}-{str(start + 1)[-2:]}"


def season_index(season):
    return PROJECTION_SEASONS.index(season)


def money(rng, minimum=1, maximum=48):
    return rng.randrange(minimum, maximum + 1) * 250_000


def padded(values, length=4):
    return list(values) + [None] * (length - len(values))


def salary_tuple(player, team, player_id, salaries, guaranteed=None, options=None,
                 protection=None, row_kind="roster", season=BASE_SEASON, slug=None):
    salaries = padded(salaries)
    options = padded(options or [])
    protection = padded(protection if protection is not None else salaries)
    total = sum(int(value or 0) for value in salaries)
    return (
        player, team, player_id, slug or "".join(part.lower() for part in player.split())[:12],
        total if guaranteed is None else guaranteed,
        *salaries, *options, *protection, row_kind, season,
    )


def warehouse(rows=(), fa_rows=(), txn_rows=(), cap_rows=()):
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, BREF_SLUG VARCHAR, GUARANTEED BIGINT, "
        "SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, SALARY_2029_30 BIGINT, "
        "OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, OPTION_2028_29 VARCHAR, OPTION_2029_30 VARCHAR, "
        "PROTECTED_2026_27 BIGINT, PROTECTED_2027_28 BIGINT, PROTECTED_2028_29 BIGINT, PROTECTED_2029_30 BIGINT, "
        "ROW_KIND VARCHAR, _season VARCHAR)")
    if rows:
        con.executemany("INSERT INTO silver_salaries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", list(rows))
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    if fa_rows:
        con.executemany("INSERT INTO silver_free_agents VALUES (?,?,?,?,?,?,?)", list(fa_rows))
    con.execute(
        "CREATE TABLE silver_transactions ("
        "txn_date VARCHAR, txn_type VARCHAR, player VARCHAR, player_id BIGINT, "
        "team VARCHAR, team_id BIGINT, detail VARCHAR, _season VARCHAR)")
    if txn_rows:
        con.executemany("INSERT INTO silver_transactions VALUES (?,?,?,?,?,?,?,?)", list(txn_rows))
    con.execute(
        "CREATE TABLE silver_cap_room ("
        "TEAM VARCHAR, CAP_SEASON VARCHAR, PROJECTED_CAP BIGINT, PROJECTED_TAX BIGINT, "
        "PROJECTED_APRON1 BIGINT, PROJECTED_APRON2 BIGINT, NTMLE_EST BIGINT, BAE_EST BIGINT, "
        "ROOM_EST BIGINT, TMLE_EST BIGINT, PLAYERS_UNDER_CONTRACT BIGINT, INCOMPLETE_ROSTER_CHARGES BIGINT)")
    if cap_rows:
        con.executemany("INSERT INTO silver_cap_room VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", list(cap_rows))
    return con


def clear_case_caches():
    from shared.tools.league import cba_cap, cba_two_way
    cba_cap._SILVER_PAYROLL_CACHE.clear()
    cba_two_way._TWO_WAY_STATES_CACHE.clear()


def txn(day, kind, player, player_id, team, detail, season=BASE_SEASON):
    return (day, kind, player, player_id, TEAM_NAME[team], TEAM_ID[team], detail, season)


def cap_row(team, season, cap, tax, apron1, apron2):
    return (team, season, cap, tax, apron1, apron2, None, None, None, None, None, None)


def ordered_cap_rows(rng, team="TST"):
    rows = []
    cap = rng.randrange(150, 190) * 1_000_000
    for season in PROJECTION_SEASONS[1:]:
        cap += rng.randrange(4, 12) * 1_000_000
        tax = cap + rng.randrange(20, 35) * 1_000_000
        apron1 = tax + rng.randrange(5, 15) * 1_000_000
        apron2 = apron1 + rng.randrange(8, 18) * 1_000_000
        rows.append(cap_row(team, season, cap, tax, apron1, apron2))
    return rows


def block(output, season):
    return next(row for row in output["seasons"] if row["season"] == season)


def project(con, moves, team="TST", season=BASE_SEASON):
    return project_cap_scenario(con, {"team": team, "season": season, "moves": moves})


def case_size(value):
    if isinstance(value, dict):
        return 1 + sum(case_size(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return 1 + sum(case_size(item) for item in value)
    return 1


def shrink_candidates(case):
    referenced = {str(move.get("player") or "") for move in case.get("moves", [])
                  if isinstance(move, dict)}
    for key in ("players", "rows", "transactions", "moves", "free_agents"):
        items = case.get(key)
        if not isinstance(items, list) or not items:
            continue
        if key == "moves":
            for end in range(1, len(items)):
                candidate = copy.deepcopy(case)
                candidate[key] = items[:end]
                yield candidate
            continue
        for index in range(len(items)):
            item = items[index]
            if key == "players" and str(item.get("name") or "") in referenced:
                continue
            candidate = copy.deepcopy(case)
            candidate[key] = items[:index] + items[index + 1:]
            yield candidate
        if len(items) > 1:
            candidate = copy.deepcopy(case)
            candidate[key] = items[:len(items) // 2]
            if key != "players" or all(str(item.get("name") or "") not in referenced
                                       for item in items[len(items) // 2:]):
                yield candidate


def minimize_failure(case, check):
    minimized = copy.deepcopy(case)
    detail = None
    improved = True
    while improved:
        improved = False
        for candidate in shrink_candidates(minimized):
            ok, candidate_detail = check(candidate)
            if not ok and case_size(candidate) < case_size(minimized):
                minimized = candidate
                detail = candidate_detail
                improved = True
                break
    return minimized, detail


def run_generated_property(name, salt, generator, check, cases=CASES):
    rng = random.Random(SEED + salt)
    for index in range(cases):
        case = generator(rng, index)
        ok, detail = check(case)
        if ok:
            continue
        minimized, minimized_detail = minimize_failure(case, check)
        raise AssertionError(
            f"{name} counterexample case_seed={SEED + salt} base_seed={SEED} case={index} "
            f"original={case!r} minimized={minimized!r} "
            f"detail={minimized_detail or detail!r}; replay with "
            f"CBA_PROPERTY_SEED={SEED} and run at least {index + 1} examples")


def player_case(rng, name, team, player_id):
    length = rng.randrange(1, 5)
    salaries = [money(rng, 1, 36) for _ in range(length)]
    protection = []
    for salary in salaries:
        if rng.random() < 0.7:
            protection.append(salary)
        else:
            protection.append(rng.randrange(0, salary + 1))
    guaranteed = sum(protection)
    options = []
    for index in range(length):
        options.append(rng.choice([None, None, None, "player", "team"]) if index else None)
    return {"name": name, "team": team, "id": player_id, "salaries": salaries,
            "guaranteed": guaranteed, "protection": protection, "options": options}


def rows_for_players(players):
    return [salary_tuple(row["name"], row["team"], row["id"], row["salaries"],
                         row["guaranteed"], row["options"], row["protection"])
            for row in players]


def gen_tpe_case(rng, index):
    season = rng.choice(sorted(TPE_CONSTANTS))
    low_max = TPE_CONSTANTS[season] - 250_000
    mid_max = 4 * low_max
    outgoing = rng.choice([
        money(rng, 1, 8), money(rng, 8, 35), money(rng, 35, 90),
        low_max - 1, low_max, low_max + 1, mid_max - 1, mid_max, mid_max + 1,
    ])
    day = rng.choice([
        date(2023, 6, 30), date(2023, 7, 1), date(2024, 4, 14), date(2024, 4, 15),
        date(2023, 7, 1) + timedelta(days=rng.randrange(0, 380)),
    ])
    cap = rng.randrange(130, 220) * 1_000_000
    return {"season": season, "outgoing": outgoing, "evaluation_day": day,
            "lines": {"cap": cap}, "over_apron1": rng.choice([True, False]),
            "incoming": rng.randrange(0, max(1, outgoing * 2))}


def expected_match(outgoing, cushion, cap_room=0):
    low = outgoing * 2 + 250_000
    middle = outgoing + cushion
    high = outgoing * 5 // 4 + 250_000
    matched = int(max(min(low, middle), high))
    if cap_room > 0 and outgoing + cap_room + 250_000 > matched:
        return outgoing + cap_room + 250_000
    return matched


def check_tpe_case(case):
    band = expanded_tpe_band(case["season"], case["lines"])
    cushion = TPE_CONSTANTS[case["season"]]
    if band != {"cushion": cushion, "low_max": cushion - 250_000,
                "mid_max": 4 * (cushion - 250_000)}:
        return False, {"surface": "expanded_tpe_band", "actual": band}
    actual, _rule = allowed_incoming(case["outgoing"], False, 0,
                                     season=case["season"], lines=case["lines"])
    expected = expected_match(case["outgoing"], cushion)
    if actual != expected:
        return False, {"surface": "allowed_incoming", "actual": actual, "expected": expected}
    shifted_lines = {"cap": case["lines"]["cap"] + 13_000_000}
    shifted_band = expanded_tpe_band(case["season"], shifted_lines)
    if shifted_band != band:
        return False, {"surface": "cap_independent_constant", "actual": shifted_band,
                       "expected": band}
    state = transition_matching_state(case["season"], case["evaluation_day"],
                                      case["incoming"], case["outgoing"], case["over_apron1"])
    active_expected = (case["season"] == "2023-24"
                       and date(2023, 7, 1) <= case["evaluation_day"] <= date(2024, 4, 14))
    applicable_expected = (active_expected and case["over_apron1"] and case["outgoing"] > 0
                           and case["incoming"] <= case["outgoing"] * 11 // 10)
    if state["active"] != active_expected or state["applicable"] != applicable_expected:
        return False, {"surface": "transition", "actual": state,
                       "expected": {"active": active_expected, "applicable": applicable_expected}}
    apron_actual, _apron_rule = allowed_incoming(
        case["outgoing"], True, 0, season=case["season"], lines=case["lines"],
        apron_match_percent=state["apron_match_percent"])
    expected_percent = 110 if active_expected else 100
    expected_apron_match = case["outgoing"] * expected_percent // 100
    if apron_actual != expected_apron_match or state["apron_match_percent"] != expected_percent:
        return False, {"surface": "transition_matching", "actual": apron_actual,
                       "expected": expected_apron_match, "state": state}
    return True, None


def gen_exception_case(rng, index):
    season = rng.choice(sorted(EXCEPTION_CONSTANTS))
    mechanism = rng.choice(sorted(EXCEPTION_CONSTANTS[season]))
    aliases = {
        "ntmle": ["mle", "midlevel", "non_taxpayer_mle", "ntmle"],
        "tmle": ["taxpayer_mle", "tp_mle", "tmle"],
        "room_exception": ["room", "room_mle", "room_mid_level"],
        "bae": ["bi_annual", "biannual", "bae"],
    }
    amount = rng.randrange(1, EXCEPTION_CONSTANTS[season][mechanism]) + 1
    alias = rng.choice(aliases[mechanism])
    if "_" in alias:
        alias = alias.replace("_", rng.choice(["_", "-", " "]))
    return {"season": season, "mechanism": mechanism, "alias": alias,
            "amount": amount, "cap": rng.randrange(130, 230) * 1_000_000,
            "override": rng.randrange(1, 30) * 1_000_000}


def check_exception_amount(case):
    lines = {"cap": case["cap"]}
    rules = scaled_exception_rules(lines, case["season"], {case["mechanism"]: case["override"]})
    expected = EXCEPTION_CONSTANTS[case["season"]][case["mechanism"]]
    actual = int(rules[case["mechanism"]]["amount"])
    if actual != expected:
        return False, {"surface": "scaled_exception_rules", "actual": actual, "expected": expected}
    return True, None


def check_exception_alias(case):
    players = [
        player_case(random.Random(SEED + 991), "Alias Alpha", "TST", 910001),
        player_case(random.Random(SEED + 992), "Alias Bravo", "TST", 910002),
    ]
    con = warehouse(rows_for_players(players))
    try:
        output = project(con, [{"kind": "signing", "amount": case["amount"],
                                "exception": case["alias"], "season": BASE_SEASON}])
    finally:
        con.close()
    if output["errors"]:
        return False, {"surface": "alias_errors", "actual": output["errors"]}
    first = block(output, BASE_SEASON)
    usage = first["exception_usage"] or []
    if usage != [case["mechanism"]]:
        return False, {"surface": "alias_usage", "actual": usage, "expected": [case["mechanism"]]}
    rows = {row["exception"]: row for row in first["exceptions"]}
    expected = EXCEPTION_CONSTANTS[BASE_SEASON][case["mechanism"]]
    if rows[case["mechanism"]]["amount"] != expected or rows[case["mechanism"]]["used"] != case["amount"]:
        return False, {"surface": "exception_row", "actual": rows.get(case["mechanism"]),
                       "expected_amount": expected, "expected_used": case["amount"]}
    return True, None


def gen_twoway_case(rng, index):
    rows = []
    transactions = []
    standard_total = 0
    teams = ["DAL", "MEM"]
    player_id = 1000 + index * 100
    standard_names = []
    for team in teams:
        for number in range(rng.randrange(2, 5)):
            player_id += 1
            name = f"Standard {team} {index}-{number}"
            salaries = [money(rng, 1, 25) for _ in range(rng.randrange(1, 4))]
            rows.append(salary_tuple(name, team, player_id, salaries, row_kind="roster"))
            standard_total += salaries[0]
            standard_names.append((team, name))
    twoway_names = []
    for team in teams:
        for number in range(rng.randrange(1, 3)):
            player_id += 1
            name = f"Two Way {team} {index}-{number}"
            salary = money(rng, 1, 3)
            reconstructed = rng.choice([True, False])
            rows.append(salary_tuple(name, team, player_id, [salary, salary],
                                     row_kind=None if reconstructed else "two_way"))
            twoway_names.append((team, name, player_id))
            if reconstructed:
                detail = f"{team} signed forward {name} to a Two-Way Contract."
                transactions.append(txn("2026-08-15", "Signing", name.lower().replace(" ", "-"),
                                        player_id, team, detail))
    return {"rows": rows, "transactions": transactions, "standard_total": standard_total,
            "standard_names": standard_names, "twoway_names": twoway_names}


def check_twoway_case(case):
    clear_case_caches()
    con = warehouse(case["rows"], txn_rows=case["transactions"])
    try:
        tables = {row[0] for row in con.execute("SHOW TABLES").fetchall()}
        for offset, label in enumerate(PROJECTION_SEASONS[:2]):
            states = two_way_states(con, label, tables)
            for team in ("DAL", "MEM"):
                expected = sum(int(row[5 + offset] or 0) for row in case["rows"]
                               if row[1] == team and str(row[17] or "").lower() == "roster")
                total, roster, dead = _payroll(team, con, label)
                if total != expected or sum(int(row["salary"] or 0) for row in roster) != expected:
                    return False, {"surface": "payroll", "team": team, "season": label,
                                   "total": total, "expected": expected, "roster": roster}
                for _team, name, player_id in case["twoway_names"]:
                    if _team != team:
                        continue
                    state = two_way_state_for_record(states, name, player_id)
                    row = next(item for item in salary_records_for_case(case) if item["PLAYER_NAME"] == name)
                    status = salary_row_cap_status(row, state, team, label)
                    if status["counts_as_standard"]:
                        return False, {"surface": "status", "team": team, "season": label,
                                       "player": name, "status": status}
                    if any(str(row.get("player")) == name for row in roster):
                        return False, {"surface": "roster", "team": team, "season": label,
                                       "player": name, "roster": roster}
    finally:
        con.close()
    return True, None


def salary_records_for_case(case):
    records = []
    for row in case["rows"]:
        records.append({
            "PLAYER_NAME": row[0], "TEAM": row[1], "PLAYER_ID": row[2], "BREF_SLUG": row[3],
            "GUARANTEED": row[4], "SALARY_2026_27": row[5], "SALARY_2027_28": row[6],
            "SALARY_2028_29": row[7], "SALARY_2029_30": row[8], "ROW_KIND": row[17],
            "_season": row[18],
        })
    return records


def gen_chain_case(rng, index):
    player_id = 700000 + index
    name = f"Chain Player {index}"
    team = rng.choice(["MEM", "DAL"])
    other = "DAL" if team == "MEM" else "MEM"
    salary = money(rng, 1, 18)
    mode = rng.choice(["coverage_only", "waive_no_live_contract", "causal_waive",
                       "standard_waive", "waiver_claim"])
    rows = [salary_tuple(name, team, player_id, [salary], guaranteed=salary, row_kind=None),
            salary_tuple(f"Noise {index}", other, player_id + 500, [money(rng, 4, 10)], row_kind="roster")]
    transactions = [txn("2026-09-01", "Signing", f"noise-{index}", player_id + 500, other,
                        f"{other} signed Noise {index}.")]
    if mode == "waive_no_live_contract":
        detail = f"{other} signed forward {name} to a Two-Way Contract."
        transactions.append(txn("2026-10-01", "Signing", name.lower().replace(" ", "-"),
                                player_id, other, detail))
        transactions.append(txn("2026-10-19", "Waive", name.lower().replace(" ", "-"),
                                player_id, team, f"{team} waived {name}."))
    elif mode in {"causal_waive", "standard_waive", "waiver_claim"}:
        if mode in {"standard_waive", "waiver_claim"}:
            transactions.append(txn("2026-09-15", "Signing", name.lower().replace(" ", "-"),
                                    player_id, team, f"{team} signed {name}."))
        transactions.append(txn("2026-10-19", "Waive", name.lower().replace(" ", "-"),
                                player_id, team, f"{team} waived {name}."))
        if mode == "waiver_claim":
            transactions.append(txn("2026-10-21", "AwardOnWaivers", name.lower().replace(" ", "-"),
                                    player_id, other, f"{other} claimed {name} off waivers."))
        else:
            detail = f"{other} signed forward {name} to a Two-Way Contract."
            transactions.append(txn("2026-10-21", "Signing", name.lower().replace(" ", "-"),
                                    player_id, other, detail))
    return {"rows": rows, "transactions": transactions, "player": name,
            "player_id": player_id, "team": team, "other": other, "mode": mode}


def check_chain_case(case):
    clear_case_caches()
    con = warehouse(case["rows"], txn_rows=case["transactions"])
    try:
        tables = {row[0] for row in con.execute("SHOW TABLES").fetchall()}
        states = two_way_states(con, BASE_SEASON, tables)
        state = two_way_state_for_record(states, case["player"], case["player_id"])
        row = salary_records_for_case(case)[0]
        status = salary_row_cap_status(row, state, case["team"], BASE_SEASON)
        if status["counts_as_standard"]:
            return False, {"surface": "roster_classification", "status": status, "mode": case["mode"]}
        fact = terminated_contract_fact(state, case["team"])
        dead = status.get("dead_entry")
        if case["mode"] == "coverage_only":
            if fact is not None or (dead is not None and not dead.get("amount_unknown")):
                return False, {"surface": "coverage_no_chain", "fact": fact, "dead": dead}
        elif case["mode"] in {"waive_no_live_contract", "waiver_claim"}:
            if fact is not None:
                return False, {"surface": case["mode"], "fact": fact}
        elif fact is None:
            return False, {"surface": "causal_chain_missing", "fact": fact, "status": status}
        elif dead is None or dead.get("amount_unknown") or dead.get("salary") != row["SALARY_2026_27"]:
            return False, {"surface": "causal_exact_dead_missing", "dead": dead,
                           "expected": row["SALARY_2026_27"], "mode": case["mode"]}
        if dead is not None and not dead.get("amount_unknown") and dead.get("salary") is None:
            return False, {"surface": "fabricated_dead_amount", "dead": dead}
    finally:
        con.close()
    return True, None


def gen_hold_case(rng, index):
    hold = money(rng, 6, 30)
    prior = money(rng, 4, 28)
    mode = rng.choice(["unresolved", "renounce", "sign"])
    target_index = rng.randrange(0, 2) if mode == "sign" else rng.randrange(0, 3)
    years = rng.randrange(1, 3)
    signing = money(rng, 3, 22)
    static_noise = money(rng, 30, 45)
    return {"hold": hold, "prior": prior, "mode": mode, "target_index": target_index,
            "years": years, "signing": signing, "static_noise": static_noise}


def hold_fixture(case):
    rows = [salary_tuple("Hold Alpha", "TST", 810001, [money(random.Random(SEED + 11), 8, 12),
                                                      money(random.Random(SEED + 12), 8, 12)])]
    fa_rows = []
    for offset, amount in enumerate([case["hold"], case["static_noise"], case["static_noise"] + 1]):
        fa_rows.append(("Departed", "TST", "departed01", 2026 + offset, "ufa",
                        case["prior"], amount))
    return rows, fa_rows


def hold_moves(case):
    season = PROJECTION_SEASONS[case["target_index"]]
    if case["mode"] == "renounce":
        return [{"kind": "renounce", "player": "Departed", "season": season}]
    if case["mode"] == "sign":
        return [{"kind": "signing", "player": "Departed", "amount": case["signing"],
                 "years": case["years"], "season": season}]
    return []


def check_hold_case(case):
    rows, fa_rows = hold_fixture(case)
    con = warehouse(rows, fa_rows=fa_rows)
    try:
        output = project(con, hold_moves(case))
    finally:
        con.close()
    if output["errors"]:
        return False, {"surface": "hold_errors", "actual": output["errors"]}
    target = PROJECTION_SEASONS[case["target_index"]]
    effects = [effect for season in output["seasons"] for effect in season["effects"]
               if effect["kind"] == "cap_hold_extinguished"]
    if case["mode"] == "unresolved":
        for season in output["seasons"]:
            if season["cap_holds_after"] != case["hold"]:
                return False, {"surface": "unresolved_persistence", "season": season}
        return True, None
    if case["mode"] == "renounce":
        for season in output["seasons"]:
            expected = 0 if season["season"] >= target else case["hold"]
            if season["cap_holds_after"] != expected:
                return False, {"surface": "renounce_permanence", "season": season,
                               "expected": expected, "target": target}
        if effects:
            return False, {"surface": "renounce_extinguish_effects", "effects": effects}
        return True, None
    if len(effects) != 1 or effects[0]["delta"] != -case["hold"]:
        return False, {"surface": "signing_extinguishes_once", "effects": effects,
                       "expected_delta": -case["hold"]}
    end = shift_season(target, case["years"] - 1)
    for season in output["seasons"]:
        label = season["season"]
        if label < target:
            expected = case["hold"]
        elif label <= end:
            expected = 0
        else:
            expected = case["signing"]
        if season["cap_holds_after"] != expected:
            return False, {"surface": "signed_lifecycle", "season": season,
                           "expected": expected, "end": end}
        if label > end:
            details = season.get("cap_hold_details_after") or []
            if details and details[0].get("amount") == case["static_noise"]:
                return False, {"surface": "static_resurrection", "details": details}
    return True, None


def gen_payroll_case(rng, index):
    rows = []
    expected_known_dead = 0
    expected_roster = 0
    player_id = 600000 + index * 20
    for number in range(rng.randrange(2, 6)):
        player_id += 1
        salaries = [money(rng, 1, 30) for _ in range(rng.randrange(1, 4))]
        rows.append(salary_tuple(f"Payroll Roster {index}-{number}", "TST", player_id, salaries))
        expected_roster += salaries[0]
    for number in range(rng.randrange(0, 4)):
        player_id += 1
        unknown = rng.random() < 0.25
        length = rng.randrange(1, 4)
        amounts = [None if unknown else money(rng, 1, 12) for _ in range(length)]
        rows.append(salary_tuple(f"Payroll Dead {index}-{number}", "TST", player_id,
                                 amounts, guaranteed=None if unknown else sum(amounts),
                                 protection=amounts, row_kind="dead_money"))
        if not unknown:
            expected_known_dead += amounts[0]
    hold = money(rng, 2, 18)
    return {"rows": rows, "expected_roster": expected_roster,
            "expected_dead": expected_known_dead, "hold": hold,
            "cap": rng.randrange(150, 190) * 1_000_000,
            "payroll_probe": rng.randrange(0, 260) * 1_000_000}


def check_payroll_case(case):
    clear_case_caches()
    fa_rows = [("Payroll Hold", "TST", "payhold01", 2026, "ufa", 10_000_000, case["hold"])]
    con = warehouse(case["rows"], fa_rows=fa_rows)
    try:
        total, roster, dead = _payroll("TST", con, BASE_SEASON)
        expected_total = case["expected_roster"] + case["expected_dead"]
        if total != expected_total or sum(int(row["salary"] or 0) for row in roster) != case["expected_roster"]:
            return False, {"surface": "payroll_components", "total": total,
                           "expected": expected_total, "roster": roster, "dead": dead}
        for row in dead:
            exact = isinstance(row.get("salary"), int) and row.get("salary") >= 0
            if not exact and not row.get("amount_unknown"):
                return False, {"surface": "dead_exactness", "row": row}
        output = project(con, [])
    finally:
        con.close()
    if output["errors"]:
        return False, {"surface": "projection_errors", "actual": output["errors"]}
    for season in output["seasons"]:
        row_sum = sum(int(row.get("salary") or 0) for row in season["players"])
        expected = row_sum + int(season["dead_money"] or 0) + int(season["cap_holds_after"] or 0)
        if season["pay_after"] != expected:
            return False, {"surface": "projection_invariant", "season": season,
                           "expected": expected, "row_sum": row_sum}
    lines = {"cap": case["cap"], "tax": case["cap"] + 30_000_000,
             "apron1": case["cap"] + 40_000_000, "apron2": case["cap"] + 50_000_000}
    state = apron_state(case["payroll_probe"], lines)
    monotone = not state["over_apron2"] or state["over_apron1"]
    monotone = monotone and (not state["over_apron1"] or state["over_tax"])
    if not monotone:
        return False, {"surface": "apron_monotonicity", "state": state, "lines": lines}
    if not lines["cap"] < lines["tax"] < lines["apron1"] < lines["apron2"]:
        return False, {"surface": "apron_ordering", "lines": lines}
    if not CAP["cap"] < CAP["tax"] < CAP["apron1"] < CAP["apron2"]:
        return False, {"surface": "static_apron_ordering", "lines": CAP}
    return True, None


def cap_ordering_check(rng):
    rows = ordered_cap_rows(rng)
    con = warehouse(cap_rows=rows)
    try:
        for row in rows:
            resolved = projection_cap_lines(con, row[1])
            lines = resolved["lines"]
            if not lines["cap"] < lines["tax"] < lines["apron1"] < lines["apron2"]:
                return False, {"surface": "resolved_apron_ordering", "lines": lines}
    finally:
        con.close()
    return True, None


def gen_scenario_case(rng, index):
    players = []
    player_id = 300000 + index * 100
    for number in range(rng.randrange(4, 7)):
        player_id += 1
        players.append(player_case(rng, f"Scenario TST {index}-{number}", "TST", player_id))
    for number in range(rng.randrange(2, 5)):
        player_id += 1
        players.append(player_case(rng, f"Scenario OTH {index}-{number}", "OTH", player_id))
    case = {"players": players, "moves": []}
    build_scenario_moves(rng, case)
    return case


def scenario_contract_end(player):
    return len(player["salaries"]) - 1


def build_scenario_moves(rng, case):
    active = {}
    incoming = set()
    for player in case["players"]:
        if player["team"] == "TST":
            active[player["name"]] = {"end": scenario_contract_end(player), "static": True}
    moved_out = set()
    signed = 0
    for target in range(3):
        for _ in range(rng.randrange(0, 3)):
            choices = ["signing"]
            if active:
                choices.extend(["waive", "trade_out", "extend"])
            if any(player["team"] == "OTH" and player["name"] not in moved_out
                   for player in case["players"]):
                choices.append("trade_in")
            kind = rng.choice(choices)
            season = PROJECTION_SEASONS[target]
            if kind == "signing":
                signed += 1
                years = rng.randrange(1, 4)
                name = f"Scenario Signed {len(case['players'])}-{signed}"
                amount = money(rng, 1, 12)
                case["moves"].append({"kind": "signing", "player": name, "amount": amount,
                                      "years": years, "season": season})
                active[name] = {"end": target + years - 1, "static": False}
            elif kind == "trade_in":
                candidates = [player for player in case["players"]
                              if player["team"] == "OTH" and player["name"] not in moved_out
                              and scenario_contract_end(player) >= target]
                if not candidates:
                    continue
                player = rng.choice(candidates)
                moved_out.add(player["name"])
                incoming.add(player["name"])
                case["moves"].append({"kind": "trade_in", "player": player["name"], "season": season})
                active[player["name"]] = {"end": scenario_contract_end(player), "static": False}
            elif kind == "extend":
                candidates = [name for name, state in active.items() if state["end"] >= target]
                if not candidates:
                    continue
                name = rng.choice(candidates)
                end = active[name]["end"]
                years = rng.randrange(1, 3)
                amount = money(rng, 1, 4)
                case["moves"].append({"kind": "extend", "player": name, "years": years,
                                      "first_year_amount": amount, "season": season})
                active[name]["end"] = end + years
            else:
                candidates = [name for name, state in active.items()
                              if state["end"] >= target and state["static"]]
                if not candidates:
                    continue
                name = rng.choice(candidates)
                move = {"kind": kind, "player": name, "season": season}
                if kind == "waive" and rng.random() < 0.35:
                    move["stretch"] = True
                case["moves"].append(move)
                active.pop(name, None)
    while len(case["moves"]) < 3:
        signed += 1
        case["moves"].append({"kind": "signing", "player": f"Scenario Fill {signed}",
                              "amount": money(rng, 1, 6), "years": 1, "season": BASE_SEASON})


def positive_waiver_effects(season):
    return sum(int(effect["delta"]) for effect in season["effects"]
               if str(effect["kind"]).startswith("waive") and int(effect["delta"]) > 0)


def check_scenario_case(case):
    rows = rows_for_players(case["players"])
    con = warehouse(rows, cap_rows=ordered_cap_rows(random.Random(SEED + 77)))
    try:
        output = project(con, case["moves"])
    finally:
        con.close()
    if output["errors"]:
        return False, {"surface": "scenario_errors", "actual": output["errors"],
                       "moves": case["moves"]}
    for season in output["seasons"]:
        if int(season["pay_after"]) < 0 or int(season["pay_before"]) < 0:
            return False, {"surface": "negative_payroll", "season": season}
        effect_sum = sum(int(effect["delta"]) for effect in season["effects"])
        if int(season["pay_after"]) != int(season["pay_before"]) + effect_sum:
            return False, {"surface": "effect_reconciliation", "season": season,
                           "effect_sum": effect_sum}
        row_sum = sum(int(row.get("salary") or 0) for row in season["players"])
        expected = (row_sum + int(season["dead_money"] or 0) + positive_waiver_effects(season)
                    + int(season["cap_holds_after"] or 0))
        if int(season["pay_after"]) != expected:
            return False, {"surface": "component_reconciliation", "season": season,
                           "expected": expected, "row_sum": row_sum,
                           "waiver_positive": positive_waiver_effects(season)}
        for effect in season["effects"]:
            if str(effect["kind"]).startswith("waive") and int(effect["delta"]) > 0:
                if effect.get("exactness") != "exact":
                    return False, {"surface": "dead_money_fabrication", "effect": effect}
        for row in season.get("dead_money_detail") or []:
            exact = isinstance(row.get("salary"), int) and row.get("salary") >= 0
            if not exact and not row.get("amount_unknown"):
                return False, {"surface": "dead_row_fabrication", "row": row}
    return True, None


def gen_composable_case(rng, index):
    players = []
    player_id = 500000 + index * 20
    for number in range(2):
        player_id += 1
        players.append(player_case(rng, f"Redwood Alpha {index}-{number}", "TST", player_id))
    for number in range(2):
        player_id += 1
        players.append(player_case(rng, f"Zephyr Omega {index}-{number}", "OTH", player_id))
    mode = rng.choice(["sign_then_waive", "sign_then_trade", "acquired_then_waive",
                       "acquired_then_trade"])
    moves = []
    if mode.startswith("sign"):
        name = f"Composable Signed {index}"
        amount = money(rng, 2, 8)
        moves.append({"kind": "signing", "player": name, "amount": amount,
                      "years": 2, "season": "2026-27"})
        kind = "waive" if mode == "sign_then_waive" else "trade_out"
        moves.append({"kind": kind, "player": name, "season": "2027-28"})
    else:
        name = players[2]["name"]
        moves.append({"kind": "trade_in", "player": name, "season": "2026-27"})
        kind = "waive" if mode == "acquired_then_waive" else "trade_out"
        moves.append({"kind": kind, "player": name, "season": "2027-28"})
    return {"players": players, "moves": moves, "mode": mode}


def check_composable_case(case):
    return check_scenario_case(case)


def gen_trade_conservation_case(rng, index):
    players = []
    player_id = 400000 + index * 100
    for team in ("TST", "OTH"):
        for number in range(rng.randrange(2, 5)):
            player_id += 1
            players.append(player_case(rng, f"Trade {team} {index}-{number}", team, player_id))
    pairs = []
    tst = [player for player in players if player["team"] == "TST"]
    oth = [player for player in players if player["team"] == "OTH"]
    for left, right in zip(tst, oth):
        target = rng.randrange(0, min(len(left["salaries"]), len(right["salaries"])))
        pairs.append({"left": left["name"], "right": right["name"],
                      "season": PROJECTION_SEASONS[target]})
    return {"players": players, "pairs": pairs}


def trade_moves(pairs, left_team):
    moves = []
    for pair in pairs:
        outgoing = pair["left"] if left_team == "TST" else pair["right"]
        incoming = pair["right"] if left_team == "TST" else pair["left"]
        moves.append({"kind": "trade_out", "player": outgoing, "season": pair["season"]})
        moves.append({"kind": "trade_in", "player": incoming, "season": pair["season"]})
    return moves


def check_trade_conservation_case(case):
    rows = rows_for_players(case["players"])
    con = warehouse(rows, cap_rows=ordered_cap_rows(random.Random(SEED + 78), "TST"))
    try:
        tst_output = project(con, trade_moves(case["pairs"], "TST"), team="TST")
        oth_output = project(con, trade_moves(case["pairs"], "OTH"), team="OTH")
    finally:
        con.close()
    if tst_output["errors"] or oth_output["errors"]:
        return False, {"surface": "trade_errors", "tst": tst_output["errors"],
                       "oth": oth_output["errors"]}
    for tst_season, oth_season in zip(tst_output["seasons"], oth_output["seasons"]):
        before = int(tst_season["pay_before"]) + int(oth_season["pay_before"])
        after = int(tst_season["pay_after"]) + int(oth_season["pay_after"])
        if before != after:
            return False, {"surface": "salary_conservation", "season": tst_season["season"],
                           "before": before, "after": after,
                           "tst_effects": tst_season["effects"],
                           "oth_effects": oth_season["effects"]}
    return True, None


def test_property_expanded_tpe_exact_constants_and_transition_cutoff_seeded_shrink():
    run_generated_property("expanded_tpe_exactness", 101, gen_tpe_case, check_tpe_case)


def test_property_exception_amounts_are_exact_season_keyed_constants_seeded_shrink():
    run_generated_property("exception_exactness", 103, gen_exception_case, check_exception_amount)


def test_property_exception_aliases_canonicalize_consistently_seeded_shrink():
    run_generated_property("exception_alias_canonicalization", 105, gen_exception_case,
                           check_exception_alias, cases=max(12, CASES // 2))


def test_property_two_way_contracts_contribute_zero_standard_payroll_seeded_shrink():
    run_generated_property("two_way_zero_standard_payroll", 107, gen_twoway_case,
                           check_twoway_case, cases=max(12, CASES // 2))


def test_property_termination_evidence_never_fabricates_roster_or_exact_dead_money_seeded_shrink():
    run_generated_property("termination_evidence_exactness", 109, gen_chain_case,
                           check_chain_case)


def test_property_cap_hold_lifecycle_persistence_renunciation_and_single_extinguishment_seeded_shrink():
    run_generated_property("cap_hold_lifecycle", 111, gen_hold_case, check_hold_case)


def test_property_payroll_components_and_apron_ordering_remain_coherent_seeded_shrink():
    run_generated_property("payroll_component_invariant", 113, gen_payroll_case,
                           check_payroll_case)
    rng = random.Random(SEED + 114)
    ok, detail = cap_ordering_check(rng)
    assert ok, detail


def test_property_randomized_multi_move_sequences_reconcile_without_fabricated_dead_money_seeded_shrink():
    run_generated_property("multi_move_reconciliation", 115, gen_scenario_case,
                           check_scenario_case, cases=max(10, CASES // 2))


@pytest.mark.xfail(
    reason="CBA-PROPERTY-DEFECT-1: projection waivers and outgoing trades rematch the static warehouse instead of scenario-owned contracts",
    strict=True)
def test_property_scenario_signings_and_acquired_contracts_remain_composable_seeded_shrink():
    run_generated_property("scenario_contract_composability", 116, gen_composable_case,
                           check_composable_case, cases=max(8, CASES // 4))


def test_property_trade_moves_conserve_total_two_team_payroll_seeded_shrink():
    run_generated_property("trade_salary_conservation", 117, gen_trade_conservation_case,
                           check_trade_conservation_case, cases=max(10, CASES // 2))
