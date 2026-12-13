from collections import Counter

import duckdb
from hypothesis import settings, strategies as st
from hypothesis.stateful import RuleBasedStateMachine, precondition, rule

from shared.contracts import normalize_name
from shared.tools.league.cap_projection import project_cap_scenario

SEASONS = ["2026-27", "2027-28", "2028-29", "2029-30"]
BASE_PAYROLL = [30_000_000, 30_000_000, 30_000_000, 0]
BASE_ROSTER_COUNT = [2, 2, 2, 0]
FIRST_APRON_EXCEPTIONS = {"bae", "ntmle"}
SECOND_APRON_EXCEPTIONS = {"tmle"}
BLOCK_KEYS = {
    "season", "coverage_status", "pay_before", "pay_after", "roster_payroll",
    "dead_money", "cap_room", "state", "lines", "players", "roster_before",
    "roster_after", "effects", "cap_holds", "cap_holds_after",
    "hard_cap", "hard_cap_violation", "exception_usage",
}


def state_machine_con():
    con = duckdb.connect(":memory:")
    con.execute(
        "CREATE TABLE silver_salaries ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, GUARANTEED BIGINT, "
        "SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, SALARY_2028_29 BIGINT, "
        "SALARY_2029_30 BIGINT, OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, "
        "OPTION_2028_29 VARCHAR, OPTION_2029_30 VARCHAR)")
    rows = [
        ("Alpha", "TST", 1, 60_000_000,
         20_000_000, 20_000_000, 20_000_000, None, None, None, None, None),
        ("Bravo", "TST", 2, 30_000_000,
         10_000_000, 10_000_000, 10_000_000, None, None, None, None, None),
        ("Charlie", "OTH", 3, 48_000_000,
         12_000_000, 12_000_000, 12_000_000, 12_000_000, None, None, None, None),
    ]
    con.executemany(
        "INSERT INTO silver_salaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)
    con.execute(
        "CREATE TABLE silver_free_agents ("
        "PLAYER_NAME VARCHAR, TEAM VARCHAR, BREF_SLUG VARCHAR, FA_YEAR BIGINT, "
        "FA_TYPE VARCHAR, PRIOR_SALARY BIGINT, CAP_HOLD_EST BIGINT)")
    con.execute(
        "INSERT INTO silver_free_agents VALUES (?, ?, ?, ?, ?, ?, ?)",
        ["Departed", "TST", "depart01", 2026, "ufa", 15_000_000, 20_000_000])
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


def base_contracts():
    return {
        "alpha": [{"player": "Alpha", "team": "TST", "start": 0, "end": 2,
                   "amount": 20_000_000, "terminated": None, "order": 1}],
        "bravo": [{"player": "Bravo", "team": "TST", "start": 0, "end": 2,
                   "amount": 10_000_000, "terminated": None, "order": 2}],
        "charlie": [{"player": "Charlie", "team": "OTH", "start": 0, "end": 3,
                     "amount": 12_000_000, "terminated": None, "order": 3}],
    }


def active_contract(contracts, season_index):
    for contract in reversed(contracts):
        terminated = contract.get("terminated")
        if terminated is not None and terminated <= season_index:
            continue
        if contract["start"] <= season_index <= contract["end"]:
            return contract
    return None


def oracle_projection(moves):
    contracts = base_contracts()
    holds = {
        "departed": {"status": "active", "amount": 20_000_000,
                     "signing_amount": 0, "signed_end": None}
    }
    next_order = 4
    grouped = {index: [] for index in range(len(SEASONS))}
    for move_index, move in enumerate(moves):
        grouped[move["target_index"]].append((move_index, move))
    seasons = []
    for season_index, season in enumerate(SEASONS):
        for key, state in holds.items():
            signed_end = state.get("signed_end")
            if state.get("status") != "signed" or signed_end is None or season_index <= signed_end:
                continue
            player_contracts = contracts.get(key, [])
            if active_contract(player_contracts, season_index) is not None:
                continue
            latest = max(player_contracts, key=lambda contract: contract["order"], default=None)
            if latest is not None and latest.get("terminated") is not None:
                continue
            state["status"] = "active"
            state["amount"] = int(state.get("signing_amount") or 0)
            state["signed_end"] = None
        start_holds = sum(int(state["amount"]) for state in holds.values()
                          if state.get("status") == "active")
        for _move_index, move in grouped[season_index]:
            kind = move["kind"]
            if kind == "signing":
                player = move["player"]
                key = normalize_name(player)
                end = move["target_index"] + move["years"] - 1
                contracts.setdefault(key, []).append({
                    "player": player, "team": "TST", "start": move["target_index"],
                    "end": end, "amount": int(move["amount"]), "terminated": None,
                    "order": next_order,
                })
                next_order += 1
                state = holds.setdefault(
                    key, {"status": "none", "amount": 0, "signing_amount": 0,
                          "signed_end": None})
                state["status"] = "signed"
                state["amount"] = int(move["amount"])
                state["signing_amount"] = int(move["amount"])
                state["signed_end"] = move["target_index"] + move["years"] - 1
            elif kind == "renounce":
                key = normalize_name(move["player"])
                holds[key]["status"] = "renounced"
            elif kind == "trade_out":
                key = normalize_name(move["player"])
                for contract in contracts.get(key, []):
                    terminated = contract.get("terminated")
                    live = terminated is None or terminated > season_index
                    if contract["end"] >= season_index and live:
                        contract["terminated"] = season_index
            elif kind == "trade_in":
                key = normalize_name(move["player"])
                for contract in contracts.get(key, []):
                    terminated = contract.get("terminated")
                    live = terminated is None or terminated > season_index
                    if contract["end"] >= season_index and live:
                        contract["team"] = "TST"
        end_holds = sum(int(state["amount"]) for state in holds.values()
                        if state.get("status") == "active")
        rows = []
        for key in sorted(contracts):
            contract = active_contract(contracts[key], season_index)
            if contract is not None and contract.get("team") == "TST":
                rows.append((str(contract["player"]), int(contract["amount"])))
        end_payroll = sum(amount for _player, amount in rows) + end_holds
        seasons.append({
            "season": season,
            "start_holds": start_holds,
            "end_holds": end_holds,
            "rows": rows,
            "end_payroll": end_payroll,
        })
    return seasons


def canonical_exception(value):
    normalized = str(value or "cap_room").strip().lower().replace("-", "_").replace(" ", "_")
    return {"mle": "ntmle", "midlevel": "ntmle", "mid_level": "ntmle"}.get(
        normalized, normalized)


def assert_block_schema(row):
    missing = BLOCK_KEYS - set(row)
    assert not missing, (row["season"], sorted(missing))
    assert isinstance(row["season"], str)
    assert isinstance(row["pay_before"], int)
    assert isinstance(row["pay_after"], int)
    assert isinstance(row["roster_payroll"], int)
    assert isinstance(row["dead_money"], int)
    assert isinstance(row["cap_holds"], int)
    assert isinstance(row["cap_holds_after"], int)
    assert isinstance(row["players"], list)
    assert isinstance(row["effects"], list)
    for player in row["players"]:
        assert isinstance(player["player"], str)
        assert isinstance(player["salary"], int)
    for effect in row["effects"]:
        assert isinstance(effect["move"], int)
        assert isinstance(effect["kind"], str)
        assert isinstance(effect["detail"], str)
        assert isinstance(effect["delta"], int)
        assert isinstance(effect["exactness"], str)


def assert_projection_matches_oracle(output, moves):
    assert output["ok"] is True, output.get("error")
    assert output["errors"] == []
    oracle = {row["season"]: row for row in oracle_projection(moves)}
    usage_by_season = {season: set() for season in SEASONS}
    for move in moves:
        if move["kind"] == "signing":
            exception = canonical_exception(move.get("exception"))
            if exception != "cap_room":
                usage_by_season[SEASONS[move["target_index"]]].add(exception)
    for season_index, season in enumerate(SEASONS):
        row = next(item for item in output["seasons"] if item["season"] == season)
        expected = oracle[season]
        assert_block_schema(row)
        context = (season, moves, row, expected)
        assert row["pay_before"] == BASE_PAYROLL[season_index] + expected["start_holds"], context
        assert row["pay_after"] == expected["end_payroll"], context
        assert row["cap_holds"] == expected["start_holds"], context
        assert row["cap_holds_after"] == expected["end_holds"], context
        assert Counter((str(player["player"]), int(player["salary"]))
                       for player in row["players"]) == Counter(expected["rows"]), context
        assert row["roster_before"] == BASE_ROSTER_COUNT[season_index], context
        assert row["roster_after"] == len(expected["rows"]), context
        effect_sum = sum(int(effect["delta"]) for effect in row["effects"])
        assert effect_sum == row["pay_after"] - row["pay_before"], context
        assert row["pay_before"] >= 0, context
        assert row["pay_after"] >= 0, context
        assert row["cap_holds"] >= 0, context
        assert row["cap_holds_after"] >= 0, context
        assert all(int(player["salary"]) >= 0 for player in row["players"]), context
        lines = row["lines"]
        state = row["state"]
        assert lines is not None, context
        assert state is not None, context
        assert set(state) == {"over_tax", "over_apron1", "over_apron2",
                              "room_apron1", "room_apron2"}, context
        assert lines["cap"] <= lines["tax"] <= lines["apron1"] <= lines["apron2"], context
        assert row["roster_payroll"] == BASE_PAYROLL[season_index], context
        assert row["dead_money"] == 0, context
        assert row["cap_room"] == lines["cap"] - row["pay_after"], context
        assert state["over_tax"] is (row["pay_after"] > lines["tax"]), context
        assert state["over_apron1"] is (row["pay_after"] > lines["apron1"]), context
        assert state["over_apron2"] is (row["pay_after"] > lines["apron2"]), context
        assert state["room_apron1"] == lines["apron1"] - row["pay_after"], context
        assert state["room_apron2"] == lines["apron2"] - row["pay_after"], context
        expected_usage = sorted(usage_by_season[season])
        assert row["exception_usage"] == expected_usage, context
        violation = row["hard_cap_violation"] or ""
        first_expected = bool(usage_by_season[season] & FIRST_APRON_EXCEPTIONS)
        second_expected = bool(usage_by_season[season] & SECOND_APRON_EXCEPTIONS)
        assert ("first apron" in violation) is (
            first_expected and row["pay_after"] > lines["apron1"]), context
        assert ("second apron" in violation) is (
            second_expected and row["pay_after"] > lines["apron2"]), context


def test_representative_signed_renounced_traded_sequence_matches_oracle():
    internal = [
        {"kind": "signing", "player": "Scenario Fixed", "amount": 180_000_000,
         "years": 1, "exception": "ntmle", "season": "2026-27", "target_index": 0},
        {"kind": "signing", "player": "Departed", "amount": 8_000_000,
         "years": 2, "season": "2026-27", "target_index": 0},
        {"kind": "trade_out", "player": "Alpha", "season": "2027-28", "target_index": 1},
        {"kind": "renounce", "player": "Scenario Fixed", "season": "2027-28", "target_index": 1},
        {"kind": "trade_in", "player": "Charlie", "season": "2027-28", "target_index": 1},
        {"kind": "signing", "player": "Second Apron Fixed", "amount": 220_000_000,
         "years": 1, "exception": "tmle", "season": "2027-28", "target_index": 1},
        {"kind": "renounce", "player": "Departed", "season": "2028-29", "target_index": 2},
    ]
    public = [{key: value for key, value in move.items() if key != "target_index"}
              for move in internal]
    con = state_machine_con()
    try:
        out = project_cap_scenario(con, {"team": "TST", "season": "2026-27", "moves": public})
    finally:
        con.close()
    assert_projection_matches_oracle(out, internal)
    first = next(row for row in out["seasons"] if row["season"] == "2026-27")
    second = next(row for row in out["seasons"] if row["season"] == "2027-28")
    third = next(row for row in out["seasons"] if row["season"] == "2028-29")
    assert "first apron" in first["hard_cap_violation"]
    assert "second apron" in second["hard_cap_violation"]
    assert "first apron" not in second["hard_cap_violation"]
    assert second["pay_after"] > second["lines"]["apron1"]
    assert third["pay_after"] > third["lines"]["apron2"]
    assert third["exception_usage"] == []
    assert not third["hard_cap_violation"]


class CapProjectionLedgerMachine(RuleBasedStateMachine):
    def __init__(self):
        super().__init__()
        self.con = state_machine_con()
        self.moves = []
        self.max_target_index = 0
        self.signing_counter = 0
        self.initial_hold_available = True
        self.departed_signed = False
        self.signed_contracts = {}
        self.renounced_players = set()
        self.traded_players = set()
        self.imported_players = {}

    def teardown(self):
        try:
            internal = [dict(move) for move in self.moves]
            output_moves = []
            for move in internal:
                public = {key: value for key, value in move.items() if key != "target_index"}
                output_moves.append(public)
            out = project_cap_scenario(self.con, {
                "team": "TST", "season": "2026-27", "moves": output_moves})
            assert_projection_matches_oracle(out, internal)
        finally:
            self.con.close()

    def target(self, drawn):
        return max(self.max_target_index, int(drawn))

    def record_signing(self, player, amount, years, exception, drawn_target):
        target = self.target(drawn_target)
        move = {"kind": "signing", "player": player, "amount": amount,
                "years": years, "season": SEASONS[target], "target_index": target}
        if exception != "cap_room":
            move["exception"] = exception
        self.moves.append(move)
        self.max_target_index = target
        key = normalize_name(player)
        self.signed_contracts[key] = (target + years - 1, int(amount), str(player))
        self.renounced_players.discard(key)

    @rule(amount=st.integers(100_000, 60_000_000),
          years=st.integers(1, 3),
          exception=st.sampled_from(["cap_room", "ntmle", "tmle", "bae"]),
          drawn_target=st.integers(0, 3))
    def sign_new_player(self, amount, years, exception, drawn_target):
        if self.signing_counter >= 8:
            return
        player = f"Scenario Signing {self.signing_counter}"
        self.signing_counter += 1
        self.record_signing(player, amount, years, exception, drawn_target)

    @precondition(lambda self: not self.departed_signed)
    @rule(amount=st.integers(100_000, 60_000_000),
          years=st.integers(1, 3),
          exception=st.sampled_from(["cap_room", "ntmle", "tmle", "bae"]),
          drawn_target=st.integers(0, 3))
    def sign_initial_free_agent(self, amount, years, exception, drawn_target):
        self.record_signing("Departed", amount, years, exception, drawn_target)
        self.departed_signed = True
        self.initial_hold_available = False

    def renounce_candidates(self, target):
        candidates = []
        if self.initial_hold_available:
            candidates.append("Departed")
        for key, (end, _amount, player) in sorted(self.signed_contracts.items()):
            if end < target and key not in self.renounced_players:
                candidates.append(player)
        return list(dict.fromkeys(candidates))

    def possible_future_renounce(self):
        if self.initial_hold_available:
            return True
        return any(end < len(SEASONS) - 1 and key not in self.renounced_players
                   for key, (end, _amount, _player) in self.signed_contracts.items())

    @precondition(lambda self: self.possible_future_renounce())
    @rule(choice=st.integers(0, 31), drawn_target=st.integers(0, 3))
    def renounce_active_hold(self, choice, drawn_target):
        target = self.target(drawn_target)
        candidates = self.renounce_candidates(target)
        if not candidates:
            return
        player = candidates[choice % len(candidates)]
        self.moves.append({"kind": "renounce", "player": player,
                           "season": SEASONS[target], "target_index": target})
        self.max_target_index = target
        key = normalize_name(player)
        if player == "Departed" and self.initial_hold_available:
            self.initial_hold_available = False
        else:
            self.renounced_players.add(key)

    def trade_candidates(self, target):
        candidates = []
        if target <= 2:
            candidates.extend(player for player in ("Alpha", "Bravo")
                              if normalize_name(player) not in self.traded_players)
        charlie = normalize_name("Charlie")
        if (self.imported_players.get(charlie, len(SEASONS)) <= target
                and charlie not in self.traded_players):
            candidates.append("Charlie")
        return candidates

    @precondition(lambda self: normalize_name("Charlie") not in self.imported_players)
    @rule(drawn_target=st.integers(0, 3))
    def trade_in_other_team_contract(self, drawn_target):
        target = self.target(drawn_target)
        self.moves.append({"kind": "trade_in", "player": "Charlie",
                           "season": SEASONS[target], "target_index": target})
        self.max_target_index = target
        self.imported_players[normalize_name("Charlie")] = target

    @precondition(lambda self: bool(self.trade_candidates(min(2, self.max_target_index))))
    @rule(choice=st.integers(0, 7), drawn_target=st.integers(0, 3))
    def trade_out_roster_player(self, choice, drawn_target):
        target = self.target(drawn_target)
        candidates = self.trade_candidates(target)
        if not candidates:
            return
        player = candidates[choice % len(candidates)]
        self.moves.append({"kind": "trade_out", "player": player,
                           "season": SEASONS[target], "target_index": target})
        self.max_target_index = target
        self.traded_players.add(normalize_name(player))


TestCapProjectionLedgerMachine = CapProjectionLedgerMachine.TestCase
TestCapProjectionLedgerMachine.settings = settings(
    max_examples=50, derandomize=True, deadline=None, stateful_step_count=10)
