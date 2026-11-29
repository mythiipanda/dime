from typing import Any

from ...contracts import canonical_team_abbr, normalize_name
from ..signing_rules import EXCEPTION_RULES
from .cap_projection_state import CapHoldLifecycleLedger, ContractLedger, shift_season
from .cba_cap import _locate_player_team, _match_trade_players
from .waivers import player_contract_tail, waiver_dead_money

_EXCEPTION_ALIASES = {"mle": "ntmle", "room": "room_exception"}
_ACCEPTED_EXCEPTIONS = (("cap_room", "minimum", "bird")
                        + tuple(EXCEPTION_RULES) + tuple(_EXCEPTION_ALIASES))


def _canonical_exception(name: str) -> str:
    return _EXCEPTION_ALIASES.get(name, name)


def _signing_effect(raw: dict[str, Any], index: int, target: str) -> tuple[dict[str, Any] | None, str | None]:
    amount = raw.get("amount")
    if not isinstance(amount, (int, float)) or amount <= 0:
        return None, "signing needs a positive amount"
    fallback = f"${amount / 1_000_000:g}M signing"
    label = str(raw.get("label") or raw.get("player") or fallback)
    player = str(raw.get("player") or label)
    return {"move": index, "kind": "signing", "detail": f"sign {label}",
            "player": player,
            "delta": int(amount), "roster_delta": 1, "exactness": "exact",
            "term": "one_year_disclosed", "season": target}, None


def _waive_effects(con, team: str, raw: dict[str, Any], index: int, target: str,
                   seasons: list[str], schedules: dict[str, dict[str, Any]],
                   warnings: list[str]) -> tuple[list[dict[str, Any]], str | None, str | None]:
    player = str(raw.get("player") or "").strip()
    stretch = bool(raw.get("stretch"))
    total, matched, unknown = _match_trade_players(team, player, con, target)
    if unknown or not matched:
        return [], None, f"could not match {player} on {team}"
    name = matched[0]
    schedule = schedules.get(name.lower())
    salary_x = int((schedule or {}).get("salary_by_season", {}).get(target) or 0)
    tail = player_contract_tail(con, name, team, target)
    amounts = waiver_dead_money(
        salary_x, (tail or {}).get("guaranteed"),
        (tail or {}).get("years_remaining"), stretch,
        (tail or {}).get("future_years_remaining"), "pre_sep1")
    effects = [{"move": index, "kind": "waive", "detail": f"{name} dead money",
                "delta": int(amounts["dead_cap"]), "roster_delta": 0,
                "exactness": "derived", "season": target,
                "disclosure": "waiver dead money uses the remaining guaranteed pool"}]
    if stretch and amounts["stretch_years"]:
        installment = int(amounts["stretched_dead_cap"])
        spread = [s for s in seasons if s > target][:max(0, int(amounts["stretch_years"]) - 1)]
        for season in spread:
            effects.append({"move": index, "kind": "waive_stretch",
                            "detail": f"{name} stretched installment",
                            "delta": installment, "roster_delta": 0,
                            "exactness": "derived", "season": season})
        if int(amounts["stretch_years"]) - 1 > len(spread):
            warnings.append(f"{name}'s stretch installments continue beyond the projection horizon")
    elif not stretch:
        remaining = max(0, int(amounts["guaranteed"]) - int(amounts["dead_cap"]))
        future = [s for s in seasons if s > target
                  and (schedule or {}).get("salary_by_season", {}).get(s)]
        if remaining and future:
            per_year = int(round(remaining / len(future)))
            for season in future:
                effects.append({"move": index, "kind": "waive_dead",
                                "detail": f"{name} dead money (approximate allocation)",
                                "delta": per_year, "roster_delta": 0,
                                "exactness": "proxy", "season": season,
                                "disclosure": "per-year guarantee allocations unavailable; remaining guaranteed spread evenly across the contract's listed years"})
    return effects, name, None


def _trade_in_effects(con, team: str, raw: dict[str, Any], index: int, target: str,
                      seasons: list[str], schedules: dict[str, dict[str, Any]]) -> tuple[list[dict[str, Any]], str | None]:
    player = str(raw.get("player") or "").strip()
    found = _locate_player_team(player, con, target)
    if found is None:
        return [], f"could not locate {player}"
    cname, cteam, csal = found
    if canonical_team_abbr(str(cteam)) == canonical_team_abbr(team):
        return [], f"{cname} is already on {team}"
    schedule = schedules.get(cname.lower())
    if not schedule or not schedule.get("salary_by_season"):
        return [{"move": index, "kind": "trade_in", "detail": f"in {cname}",
                 "delta": int(csal or 0), "roster_delta": 1, "exactness": "unresolved",
                 "season": target,
                 "disclosure": "no contract schedule; first-season salary only"}], None
    effects = []
    for season in seasons:
        if season < target:
            continue
        salary = int(schedule["salary_by_season"].get(season) or 0)
        if salary:
            effects.append({"move": index, "kind": "trade_in",
                            "detail": f"in {cname} (from {cteam})",
                            "delta": salary, "roster_delta": 1,
                            "exactness": "exact", "season": season})
    return effects, None


def _latest_committed_contract(contracts: ContractLedger, player: object,
                               team: str, target: str) -> dict[str, Any] | None:
    candidates = contracts.committed_contracts(player, team, target)
    if not candidates:
        return None
    return max(candidates, key=lambda contract: (str(contract.get("end") or ""),
                                                 int(contract.get("id") or 0)))


def _has_team_contract(contracts: ContractLedger, player: object, team: str) -> bool:
    team_code = canonical_team_abbr(team)
    return any(canonical_team_abbr(contract.get("team") or "") == team_code
               for contract in contracts.contracts_for(player))


def _contract_range_overlaps(contract: dict[str, Any], start: str, end: str) -> bool:
    terminated = contract.get("terminated")
    if terminated is not None and str(terminated) <= start:
        return False
    return (str(contract.get("start") or "") <= end
            and start <= str(contract.get("end") or ""))


def _overlapping_contract(contracts: ContractLedger, player: object,
                          start: str, end: str) -> dict[str, Any] | None:
    for contract in contracts.contracts_for(player):
        if _contract_range_overlaps(contract, start, end):
            return contract
    return None


def _extension_input_error(raw: dict[str, Any]) -> str | None:
    years = raw.get("years")
    first_amount = raw.get("first_year_amount")
    if not str(raw.get("player") or "").strip():
        return "extend needs a player"
    if not isinstance(years, int) or years < 1 or years > 5:
        return "extend needs years between 1 and 5"
    if not isinstance(first_amount, (int, float)) or first_amount <= 0:
        return "extend needs a positive first_year_amount"
    return None


def _extend_effects(raw: dict[str, Any], index: int, target: str,
                    seasons: list[str], contracts: ContractLedger,
                    team: str) -> tuple[dict[str, Any] | None, str | None]:
    input_error = _extension_input_error(raw)
    if input_error:
        return None, input_error
    player = str(raw.get("player") or "").strip()
    base = _latest_committed_contract(contracts, player, team, target)
    if base is None:
        if not _has_team_contract(contracts, player, team):
            return None, f"could not match {player} on {team}"
        return None, (f"{player} has no unexpired contract with {team} in {target}; "
                      "an extension cannot create a contract")
    canonical = str(base.get("player") or player)
    start = shift_season(str(base.get("end") or ""), 1)
    years = int(raw.get("years") or 1)
    end = shift_season(start, years - 1) if start else None
    if not start or not end:
        return None, f"{canonical} has no coherent contract end season to extend"
    overlap = _overlapping_contract(contracts, player, start, end)
    if overlap is not None:
        return None, (f"{canonical} extension would overlap an existing contract "
                      f"running {overlap.get('start')} through {overlap.get('end')}")
    first_amount = int(raw.get("first_year_amount") or 0)
    effects = []
    for offset in range(years):
        season = shift_season(start, offset)
        if not season or season not in seasons:
            continue
        effects.append({"move": index, "kind": "extend",
                        "detail": f"{canonical} extension year {offset + 1}",
                        "player": canonical,
                        "delta": first_amount, "roster_delta": 1 if season == start else 0,
                        "exactness": "unvalidated", "season": season,
                        "disclosure": "extension amounts are flat and unvalidated against max-extension rules; validation depth is a later slice"})
    return {"player": canonical, "start": start, "end": end, "effects": effects}, None


def _schedule_for_player(schedules: dict[str, dict[str, Any]], player: object) -> dict[str, Any] | None:
    wanted = normalize_name(player)
    if not wanted:
        return None
    for entry in schedules.values():
        if normalize_name(entry.get("player")) == wanted:
            return entry
    return None


def _contracted_signing_error(contracts: ContractLedger, player: object,
                              target: str, years: int = 1) -> str | None:
    for offset in range(max(1, int(years or 1))):
        season = shift_season(target, offset)
        if season is None:
            break
        contract = contracts.active_contract(player, season)
        if contract is None:
            continue
        canonical = str(contract.get("player") or player)
        team = canonical_team_abbr(contract.get("team") or "")
        return (f"signing {canonical} is an incoherent move: {canonical} is already "
                f"under contract with {team} for {season}")
    return None


def _option_decline_error(schedule: dict[str, Any], target: str,
                          contracts: ContractLedger) -> str | None:
    player = str(schedule.get("player") or "")
    if not contracts.original_contract_active(player, target):
        return f"{player} has no pending option decision for {target}"
    option = str((schedule.get("option_years") or {}).get(target) or "").lower()
    if option not in ("player", "team", "early-termination"):
        return (f"{player} has no player, team, or early-termination option "
                f"scheduled for {target}")
    salary = int((schedule.get("salary_by_season") or {}).get(target) or 0)
    if not salary:
        return f"{player} has no salary scheduled for {target}"
    return None


def _hold_effect_exactness(row: dict[str, Any]) -> str:
    value = str(row.get("hold_exactness") or "")
    return "estimated" if value in ("official", "estimated") else "unvalidated"


class ProjectionMoveProcessor:
    def __init__(self, con, team: str, seasons: list[str],
                 schedules: dict[str, dict[str, Any]], contracts: ContractLedger,
                 holds: CapHoldLifecycleLedger, warnings: list[str]) -> None:
        self.con = con
        self.team = team
        self.seasons = list(seasons)
        self.schedules = schedules
        self.contracts = contracts
        self.holds = holds
        self.warnings = warnings
        self.errors: list[dict[str, str]] = []
        self.carried: dict[str, list[dict[str, Any]]] = {s: [] for s in self.seasons}
        self.removals: list[tuple[str, str, int]] = []
        self.row_additions: dict[str, list[dict[str, Any]]] = {s: [] for s in self.seasons}
        self.declined_options: set[str] = set()

    def add_error(self, index: int, error: str) -> None:
        self.errors.append({"move": str(index), "error": error})

    def add_effect(self, season: str, effect: dict[str, Any]) -> None:
        if season in self.carried:
            self.carried[season].append(effect)

    def add_roster_row(self, season: str, row: dict[str, Any]) -> None:
        if season in self.row_additions:
            self.row_additions[season].append(row)

    def remove_roster_row(self, name: str, from_season: str, contract_id: int) -> None:
        self.removals.append((name.lower(), from_season, contract_id))

    def remove_player_forward(self, name: str, from_season: str, move_index: int, kind: str,
                              detail: str | None = None) -> None:
        contract = self.contracts.terminate(name, from_season)
        if contract is None:
            return
        self.remove_roster_row(name, from_season, int(contract["id"]))
        schedule = self.schedules.get(name.lower())
        for season in self.seasons:
            if season < from_season:
                continue
            salary = self.contracts.salary(contract, season)
            if not salary and contract.get("source") == "warehouse":
                salary = int((schedule or {}).get("salary_by_season", {}).get(season) or 0)
            if salary:
                self.add_effect(season, {"move": move_index, "kind": kind,
                                         "detail": detail or f"{name} off the books",
                                         "delta": -salary, "roster_delta": -1,
                                         "exactness": "exact" if schedule else "unresolved"})

    def process(self, moves_by_season: dict[str, list[tuple[int, dict[str, Any]]]]) -> None:
        for season in self.seasons:
            self.holds.advance_to(season, self.contracts)
            for effect in self.holds.generated_effects(season):
                self.add_effect(season, effect)
            for index, raw in moves_by_season.get(season, []):
                self.process_move(index, raw, season)
            self.holds.finish_season(season)

    def process_move(self, index: int, raw: dict[str, Any], target: str) -> None:
        kind = str(raw.get("kind") or "").strip()
        if kind == "signing":
            self._signing(raw, index, target)
        elif kind == "extend":
            self._extend(raw, index, target)
        elif kind == "trade_out":
            self._trade_out(raw, index, target)
        elif kind == "trade_in":
            self._trade_in(raw, index, target)
        elif kind == "waive":
            self._waive(raw, index, target)
        elif kind == "option_decision":
            self._option_decision(raw, index, target)
        elif kind == "renounce":
            self._renounce(raw, index, target)
        else:
            self.add_error(index, f"unknown move kind '{kind}'")

    def _signing_input_error(self, raw: dict[str, Any], effect: dict[str, Any],
                             target: str, term_len: int) -> tuple[str | None, str]:
        player = raw.get("player") or raw.get("label") or effect.get("player")
        error = self.holds.dependency_error(player, "signing")
        if error is None:
            error = _contracted_signing_error(self.contracts, player, target, term_len)
        exception = str(raw.get("exception") or "cap_room").strip().lower() or "cap_room"
        if error is None and exception not in _ACCEPTED_EXCEPTIONS:
            error = f"unknown exception '{exception}'"
        return error, _canonical_exception(exception)

    def _add_signing_contract_rows(self, effect: dict[str, Any], target: str,
                                   term_len: int, contract_id: int) -> None:
        signed_name = str(effect.get("player") or effect["detail"])
        for season in [target] + [s for s in self.seasons if s > target][:term_len - 1]:
            self.add_roster_row(season, {"player": signed_name,
                                         "salary": int(effect["delta"]), "option": None,
                                         "contract_id": contract_id})

    def _add_signing_continuations(self, effect: dict[str, Any], target: str,
                                   term_years: object) -> None:
        if not isinstance(term_years, int) or term_years <= 1:
            return
        forward = [s for s in self.seasons if s > target][:term_years - 1]
        for year_index, season in enumerate(forward, start=2):
            continuation = {k: v for k, v in effect.items() if k not in ("season", "exception")}
            continuation["detail"] = f"{effect['detail']}, year {year_index} of {term_years}"
            continuation["roster_delta"] = 0
            continuation["continuation"] = True
            self.add_effect(season, continuation)
        if term_years - 1 > len(forward):
            self.warnings.append(f"{effect['detail']} continues beyond the projection horizon")

    def _signing(self, raw: dict[str, Any], index: int, target: str) -> None:
        effect, error = _signing_effect(raw, index, target)
        if error or effect is None:
            self.add_error(index, str(error))
            return
        term_years = raw.get("years")
        term_len = term_years if isinstance(term_years, int) and term_years > 1 else 1
        error, exception = self._signing_input_error(raw, effect, target, term_len)
        if error is not None:
            self.add_error(index, error)
            return
        effect["exception"] = exception
        if isinstance(term_years, int) and term_years > 1:
            effect["term"] = f"{term_years}_year_flat_disclosed"
        self.add_effect(target, {k: v for k, v in effect.items() if k != "season"})
        signed_name = str(effect.get("player") or effect["detail"])
        end = shift_season(target, term_len - 1) or target
        hold_effect = self.holds.sign(signed_name, target, end, int(effect["delta"]),
                                      index, "signing")
        if hold_effect is not None:
            self.add_effect(target, hold_effect)
        contract = self.contracts.add_signing(
            signed_name, self.team, target, term_len, int(effect["delta"]))
        self._add_signing_contract_rows(effect, target, term_len, int(contract["id"]))
        self._add_signing_continuations(effect, target, term_years)

    def _extend(self, raw: dict[str, Any], index: int, target: str) -> None:
        plan, error = _extend_effects(raw, index, target, self.seasons,
                                      self.contracts, self.team)
        if error or plan is None:
            self.add_error(index, str(error))
            return
        extended_player = str(plan["player"])
        extension_start = str(plan["start"])
        extension_end = str(plan["end"])
        years = int(raw.get("years") or 1)
        amount = int(raw.get("first_year_amount") or 0)
        contract = self.contracts.add_extension(extended_player, self.team, extension_start,
                                                years, amount)
        self.holds.sign(extended_player, extension_start, extension_end, amount,
                        index, "extension")
        if extension_start not in self.seasons:
            self.warnings.append(f"{extended_player} extension begins beyond the projection horizon")
        elif extension_end not in self.seasons:
            self.warnings.append(f"{extended_player} extension continues beyond the projection horizon")
        for effect in plan["effects"]:
            season_key = effect.pop("season")
            self.add_roster_row(season_key, {"player": extended_player,
                                             "salary": int(effect["delta"]), "option": None,
                                             "contract_id": int(contract["id"])})
            self.add_effect(season_key, effect)

    def _trade_out(self, raw: dict[str, Any], index: int, target: str) -> None:
        player = str(raw.get("player") or "").strip()
        total, matched, unknown = _match_trade_players(self.team, player, self.con, target)
        if unknown or not matched:
            self.add_error(index, f"could not match {player} on {self.team}")
            return
        self.remove_player_forward(matched[0], target, index, "trade_out")

    def _trade_in(self, raw: dict[str, Any], index: int, target: str) -> None:
        effects, error = _trade_in_effects(self.con, self.team, raw, index, target,
                                           self.seasons, self.schedules)
        if error:
            self.add_error(index, error)
        incoming_name = None
        transferred = False
        for effect in effects:
            season_key = effect.pop("season")
            detail = str(effect.get("detail") or "")
            if detail.startswith("in "):
                incoming_name = detail[3:].split(" (from ")[0]
            if incoming_name:
                if not transferred:
                    schedule = self.schedules.get(incoming_name.lower()) or {}
                    self.contracts.transfer(incoming_name, self.team, target,
                                            schedule.get("salary_by_season") or {})
                    transferred = True
                self.add_roster_row(season_key, {"player": incoming_name,
                                                 "salary": int(effect["delta"]), "option": None})
            self.add_effect(season_key, effect)

    def _waive(self, raw: dict[str, Any], index: int, target: str) -> None:
        effects, waived_name, error = _waive_effects(
            self.con, self.team, raw, index, target, self.seasons, self.schedules, self.warnings)
        if error:
            self.add_error(index, error)
            return
        self.remove_player_forward(waived_name, target, index, "waive")
        for effect in effects:
            season_key = effect.pop("season")
            self.add_effect(season_key, effect)

    def _option_decision(self, raw: dict[str, Any], index: int, target: str) -> None:
        player = str(raw.get("player") or "").strip()
        exercise = bool(raw.get("exercise", True))
        if exercise:
            return
        schedule = _schedule_for_player(self.schedules, player)
        if not schedule or canonical_team_abbr(schedule.get("team") or "") != canonical_team_abbr(self.team):
            self.add_error(index, f"could not match {player} on {self.team}")
            return
        option_key = normalize_name(schedule["player"])
        if option_key in self.declined_options:
            self.add_error(index, f"{schedule['player']} option is already declined in this scenario")
            return
        option_error = _option_decline_error(schedule, target, self.contracts)
        if option_error:
            self.add_error(index, option_error)
            return
        self.remove_player_forward(schedule["player"], target, index, "option_decision",
                                   f"{schedule['player']} option declined")
        row = self.holds.activate_option(schedule["player"], target)
        if row is not None and row.get("cap_hold"):
            amount = int(row.get("cap_hold") or 0)
            name = str(row.get("PLAYER_NAME") or row.get("player") or schedule["player"])
            self.add_effect(target, {"move": index, "kind": "option_cap_hold",
                                     "detail": f"{name} declined-option cap hold activated",
                                     "delta": amount, "roster_delta": 0,
                                     "exactness": _hold_effect_exactness(row),
                                     "player_key": option_key})
        self.declined_options.add(option_key)

    def _renounce(self, raw: dict[str, Any], index: int, target: str) -> None:
        player = str(raw.get("player") or "").strip()
        if not player:
            self.add_error(index, "renounce needs a player")
            return
        option_error = self.holds.dependency_error(player, "renouncing")
        if option_error is not None:
            self.add_error(index, option_error)
            return
        row, state_error = self.holds.renounce(player)
        if state_error is not None:
            if state_error == "already":
                message = f"{player} is already renounced in this scenario"
            elif state_error == "unknown":
                message = (f"{player}'s hold amount is unknown; the derivation could not price it, "
                           "so renouncing is honestly unavailable rather than zero-freed")
            else:
                message = (f"{player} has no active cap hold to renounce. "
                           "Renounce applies to expired contracts with retained rights")
            self.add_error(index, message)
            return
        amount = int((row or {}).get("cap_hold") or 0)
        name = str((row or {}).get("PLAYER_NAME") or (row or {}).get("player") or player)
        self.add_effect(target, {"move": index, "kind": "renounce",
                                 "detail": f"renounce {name}: cap hold released",
                                 "delta": -amount, "roster_delta": 0,
                                 "exactness": _hold_effect_exactness(row or {}),
                                 "player_key": normalize_name(player)})
