from typing import Any

from ...contracts import canonical_team_abbr, normalize_name
from ..signing_rules import EXCEPTION_RULES
from .cap_projection_rules import (compensation_map, equal_installments,
                                   extension_maximum, normalize_protection_schedule,
                                   protection_allocation, row_protection_schedule,
                                   service_years_at_termination, setoff_amount)
from .cap_projection_state import CapHoldLifecycleLedger, ContractLedger, shift_season
from .cap_sheet import cap_lines_for_season
from .cba_cap import _locate_player_team
from .waivers import resolve_waiver_timing

_EXCEPTION_ALIASES = {
    "mle": "ntmle", "midlevel": "ntmle", "mid_level": "ntmle",
    "mid_level_exception": "ntmle", "nt_mle": "ntmle",
    "non_taxpayer_mle": "ntmle", "non_taxpayer_mid_level": "ntmle",
    "non_taxpayer_mid_level_exception": "ntmle",
    "non_taxpayer_midlevel": "ntmle", "ntml": "ntmle",
    "taxpayer_mle": "tmle", "taxpayer_mid_level": "tmle",
    "taxpayer_mid_level_exception": "tmle",
    "taxpayer_midlevel": "tmle", "tp_mle": "tmle",
    "room": "room_exception", "room_mle": "room_exception",
    "room_mid_level": "room_exception", "room_mid_level_exception": "room_exception",
    "bi_annual": "bae", "biannual": "bae", "biennial": "bae",
}
_ACCEPTED_EXCEPTIONS = (("cap_room", "minimum", "bird")
                        + tuple(EXCEPTION_RULES) + tuple(_EXCEPTION_ALIASES))


def _canonical_exception(name: str) -> str:
    normalized = str(name or "cap_room").strip().lower().replace("-", "_").replace(" ", "_")
    return _EXCEPTION_ALIASES.get(normalized, normalized)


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


def _declared_protection(raw: dict[str, Any], schedule: dict[str, Any]) -> dict[str, dict[str, Any]]:
    declared = normalize_protection_schedule(raw.get("protection_schedule")
                                             or raw.get("protection")
                                             or raw.get("guarantee_schedule"))
    if declared:
        return declared
    stored = schedule.get("protection_schedule") or {}
    if stored:
        return normalize_protection_schedule(stored)
    return row_protection_schedule(schedule.get("source_row") or {})


def _waiver_timing_error(con, team: str, target: str, raw: dict[str, Any]) -> tuple[str, str | None]:
    waiver_date = raw.get("waiver_date") or raw.get("date")
    timing, error = resolve_waiver_timing(waiver_date, target)
    if error:
        return "pre_sep1", str(error)
    return str((timing or {}).get("window") or "pre_sep1"), None


def _stretch_installment_effects(name: str, index: int, target: str, seasons: list[str],
                                 allocation: dict[str, int], counted: list[str],
                                 window: str, exactness: str,
                                 disclosure: str) -> tuple[list[dict[str, Any]], int]:
    future_counted = [season for season in counted if season > target]
    if window == "post_sep1":
        pool = sum(int(allocation.get(season) or 0) for season in future_counted)
        stretch_years = 2 * len(future_counted) + 1 if future_counted else 0
        current = int(allocation.get(target) or 0)
    else:
        pool = sum(int(allocation.get(season) or 0) for season in counted)
        stretch_years = 2 * len(counted) + 1 if counted else 0
        current = 0
    if not stretch_years:
        return [], current
    installment = equal_installments(pool, stretch_years)
    effects = []
    first_delta = installment if window != "post_sep1" else current
    if first_delta:
        effects.append({"move": index, "kind": "waive", "detail": f"{name} stretched dead money",
                        "delta": first_delta, "roster_delta": 0,
                        "exactness": exactness, "season": target,
                        "disclosure": disclosure})
    remaining_count = stretch_years - (1 if window != "post_sep1" else 0)
    spread = [season for season in seasons if season > target][:remaining_count]
    for season in spread:
        effects.append({"move": index, "kind": "waive_stretch",
                        "detail": f"{name} stretched installment",
                        "delta": installment, "roster_delta": 0,
                        "exactness": exactness, "season": season,
                        "disclosure": disclosure})
    return effects, remaining_count - len(spread)


def _waive_effects(con, team: str, raw: dict[str, Any], index: int, target: str,
                   seasons: list[str], contracts: ContractLedger,
                   warnings: list[str]) -> tuple[list[dict[str, Any]], str | None, str | None, dict[str, int], dict[str, Any]]:
    player = str(raw.get("player") or "").strip()
    stretch = bool(raw.get("stretch"))
    contract, resolution_error = contracts.resolve_contract(player, team, target)
    if resolution_error:
        return [], None, resolution_error, {}, {}
    if contract is None:
        return [], None, f"could not match {player} on {team}", {}, {}
    name = str(contract.get("player") or player)
    _committed, schedule = contracts.commitment_schedule(name, team, target)
    window, timing_error = _waiver_timing_error(con, team, target, raw)
    if timing_error:
        return [], None, timing_error, {}, {}
    declared = _declared_protection(raw, schedule)
    result = protection_allocation(schedule.get("salary_by_season") or {},
                                   schedule.get("option_years") or {},
                                   schedule.get("guaranteed"), target,
                                   declared, raw.get("waiver_date") or raw.get("date"))
    allocation = {str(season): int(amount) for season, amount in result["allocation"].items()}
    exactness = "exact" if result["exact"] else "proxy"
    disclosure = str(result["basis"])
    counted = list(result["counted_seasons"])
    effects: list[dict[str, Any]] = []
    if stretch:
        effects, missing = _stretch_installment_effects(
            name, index, target, seasons, allocation, counted, window, exactness, disclosure)
        if missing > 0:
            warnings.append(f"{name}'s stretch installments continue beyond the projection horizon")
    else:
        effects.append({"move": index, "kind": "waive", "detail": f"{name} dead money",
                        "delta": int(allocation.get(target) or 0), "roster_delta": 0,
                        "exactness": exactness, "season": target,
                        "disclosure": disclosure})
        for season in counted:
            if season <= target or season not in seasons:
                continue
            amount = int(allocation.get(season) or 0)
            if not amount:
                continue
            effects.append({"move": index, "kind": "waive_dead",
                            "detail": f"{name} dead money",
                            "delta": amount, "roster_delta": 0,
                            "exactness": exactness, "season": season,
                            "disclosure": disclosure})
    details = {"counted_seasons": counted, "waiver_window": window, "stretch": stretch}
    return effects, name, None, allocation, details


def _trade_in_effects(con, team: str, raw: dict[str, Any], index: int, target: str,
                      seasons: list[str], schedules: dict[str, dict[str, Any]]
                      ) -> tuple[list[dict[str, Any]], dict[str, Any] | None, str | None]:
    player = str(raw.get("player") or "").strip()
    found = _locate_player_team(player, con, target)
    if found is None:
        return [], None, f"could not locate {player}"
    cname, cteam, csal = found
    if canonical_team_abbr(str(cteam)) == canonical_team_abbr(team):
        return [], None, f"{cname} is already on {team}"
    schedule = schedules.get(cname.lower())
    if not schedule or not schedule.get("salary_by_season"):
        salary_by_season = {target: int(csal or 0)} if int(csal or 0) else {}
        acquisition = {"player": cname, "from": cteam,
                       "salary_by_season": salary_by_season}
        return [{"move": index, "kind": "trade_in", "detail": f"in {cname}",
                 "delta": int(csal or 0), "roster_delta": 1, "exactness": "unresolved",
                 "season": target,
                 "disclosure": "no contract schedule; first-season salary only"}], acquisition, None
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
    acquisition = {"player": cname, "from": cteam,
                   "salary_by_season": dict(schedule["salary_by_season"])}
    return effects, acquisition, None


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


def _extend_effects(con, raw: dict[str, Any], index: int, target: str,
                    seasons: list[str], contracts: ContractLedger,
                    team: str, schedule: dict[str, Any] | None = None) -> tuple[dict[str, Any] | None, str | None]:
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
    validation = extension_maximum(con, raw, base, start, target,
                                   (schedule or {}).get("contract_type"))
    if validation.get("error"):
        return None, str(validation["error"])
    maximum = int(validation.get("maximum") or 0)
    if maximum and first_amount > maximum:
        family = "rookie-scale" if validation.get("family") == "rookie_scale" else "veteran"
        return None, (f"{canonical} {family} extension first-year salary ${first_amount:,} "
                      f"exceeds the maximum ${maximum:,} for {start} "
                      f"by ${first_amount - maximum:,}")
    exactness = "exact" if validation.get("cap_lines_exact") else "derived"
    disclosure = (f"first-year maximum validated as ${maximum:,} ({validation.get('basis')}); "
                  "extension years are flat; eligibility windows, timing, raises, and incentive "
                  "treatment remain outside projection validation")
    effects = []
    for offset in range(years):
        season = shift_season(start, offset)
        if not season or season not in seasons:
            continue
        effects.append({"move": index, "kind": "extend",
                        "detail": f"{canonical} extension year {offset + 1}",
                        "player": canonical,
                        "delta": first_amount, "roster_delta": 1 if season == start else 0,
                        "exactness": exactness, "season": season,
                        "disclosure": disclosure})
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


def _installment_shares(amount: int, count: int) -> list[int]:
    if count <= 0:
        return []
    base, remainder = divmod(int(amount), count)
    first_extra = count - remainder
    return [base + (1 if index >= first_extra else 0)
            for index in range(count)]


def _setoff_original_allocation(record: dict[str, Any]) -> dict[str, int]:
    return {str(season): int(amount) for season, amount in
            (record.get("original_allocation") or record.get("allocation") or {}).items()}


def _setoff_record_seasons(record: dict[str, Any], start_season: str,
                           term_years: object) -> list[str]:
    termination = str(record.get("termination_season") or "")
    original = _setoff_original_allocation(record)
    original_end = str(record.get("original_end") or max(original or [termination]))
    seasons = sorted(season for season in original
                     if season >= max(termination, start_season) and season <= original_end)
    if isinstance(term_years, int) and term_years > 0:
        return seasons[:term_years]
    return seasons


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
        self.exercised_options: set[str] = set()
        self.waiver_allocations: dict[str, list[dict[str, Any]]] = {}
        self.setoff_applied: dict[tuple[int, str], int] = {}
        self._waiver_record_sequence = 0
        self._processing_season: str | None = None

    def register_waiver_record(self, player_key: str, record: dict[str, Any]) -> dict[str, Any]:
        self._waiver_record_sequence += 1
        stored = dict(record)
        stored["record_id"] = self._waiver_record_sequence
        self.waiver_allocations.setdefault(player_key, []).append(stored)
        return stored

    def add_error(self, index: int, error: str) -> None:
        self.errors.append({"move": str(index), "error": error})

    def add_effect(self, season: str, effect: dict[str, Any]) -> None:
        if season in self.carried:
            stored = dict(effect)
            if self._processing_season is not None:
                stored.setdefault("_origin_season", self._processing_season)
            self.carried[season].append(stored)

    def add_roster_row(self, season: str, row: dict[str, Any]) -> None:
        if season in self.row_additions:
            self.row_additions[season].append(row)

    def remove_roster_row(self, name: str, from_season: str, contract_id: int) -> None:
        self.removals.append((name.lower(), from_season, contract_id))

    def remove_player_forward(self, name: str, from_season: str, move_index: int, kind: str,
                              detail: str | None = None) -> None:
        contracts = self.contracts.terminate_commitments(name, self.team, from_season)
        if not contracts:
            return
        removal_salaries: dict[str, int] = {}
        exact_by_season: dict[str, bool] = {}
        for contract in contracts:
            self.remove_roster_row(name, from_season, int(contract["id"]))
            schedule = self.schedules.get(str(contract.get("player") or name).lower())
            for season in self.seasons:
                if season < from_season:
                    continue
                salary = self.contracts.salary(contract, season)
                if not salary and contract.get("source") == "warehouse":
                    salary = int((schedule or {}).get("salary_by_season", {}).get(season) or 0)
                if not salary:
                    continue
                removal_salaries[season] = int(removal_salaries.get(season) or 0) + salary
                exact = bool(contract.get("salary_by_season") or (schedule or {}).get("salary_by_season"))
                exact_by_season[season] = exact_by_season.get(season, True) and exact
        for season, salary in sorted(removal_salaries.items()):
            self.add_effect(season, {"move": move_index, "kind": kind,
                                     "detail": detail or f"{name} off the books",
                                     "delta": -salary, "roster_delta": -1,
                                     "exactness": "exact" if exact_by_season.get(season) else "unresolved"})

    def process(self, moves_by_season: dict[str, list[tuple[int, dict[str, Any]]]]) -> None:
        for season in self.seasons:
            self.holds.advance_to(season, self.contracts)
            for effect in self.holds.generated_effects(season):
                self.add_effect(season, effect)
            for index, raw in moves_by_season.get(season, []):
                self._processing_season = season
                try:
                    self.process_move(index, raw, season)
                finally:
                    self._processing_season = None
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
        elif kind in ("setoff", "set_off"):
            self._setoff(raw, index, target)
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
        normalized = exception.replace("-", "_").replace(" ", "_")
        canonical = _canonical_exception(exception)
        if error is None and normalized not in _ACCEPTED_EXCEPTIONS and canonical not in _ACCEPTED_EXCEPTIONS:
            error = f"unknown exception '{exception}'"
        return error, canonical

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
                                      index, "signing", origin_season=target)
        if hold_effect is not None:
            self.add_effect(target, hold_effect)
        contract = self.contracts.add_signing(
            signed_name, self.team, target, term_len, int(effect["delta"]),
            guaranteed=raw.get("guaranteed"),
            protection_schedule=(raw.get("protection_schedule") or raw.get("protection")
                                 or raw.get("guarantee_schedule")))
        self._add_signing_contract_rows(effect, target, term_len, int(contract["id"]))
        self._add_signing_continuations(effect, target, term_years)

    def _extend(self, raw: dict[str, Any], index: int, target: str) -> None:
        player = str(raw.get("player") or "").strip()
        schedule = _schedule_for_player(self.schedules, player)
        plan, error = _extend_effects(self.con, raw, index, target, self.seasons,
                                      self.contracts, self.team, schedule)
        if error or plan is None:
            self.add_error(index, str(error))
            return
        extended_player = str(plan["player"])
        extension_start = str(plan["start"])
        extension_end = str(plan["end"])
        years = int(raw.get("years") or 1)
        amount = int(raw.get("first_year_amount") or 0)
        contract = self.contracts.add_extension(
            extended_player, self.team, extension_start, years, amount,
            guaranteed=raw.get("guaranteed"),
            protection_schedule=(raw.get("protection_schedule") or raw.get("protection")
                                 or raw.get("guarantee_schedule")))
        self.holds.sign(extended_player, extension_start, extension_end, amount,
                        index, "extension", origin_season=target)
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
        contract, resolution_error = self.contracts.resolve_contract(player, self.team, target)
        if resolution_error:
            self.add_error(index, resolution_error)
            return
        if contract is None:
            self.add_error(index, f"could not match {player} on {self.team}")
            return
        self.remove_player_forward(str(contract.get("player") or player), target, index, "trade_out")

    def _trade_in(self, raw: dict[str, Any], index: int, target: str) -> None:
        effects, acquisition, error = _trade_in_effects(
            self.con, self.team, raw, index, target, self.seasons, self.schedules)
        if error or acquisition is None:
            self.add_error(index, str(error or "could not locate incoming player"))
            return
        incoming_name = str(acquisition["player"])
        schedule = self.schedules.get(incoming_name.lower()) or {}
        contract = self.contracts.transfer(
            incoming_name, self.team, target,
            acquisition.get("salary_by_season") or {},
            option_years=schedule.get("option_years"),
            guaranteed=schedule.get("guaranteed"),
            protection_schedule=schedule.get("protection_schedule"),
            player_id=(schedule.get("source_row") or {}).get("PLAYER_ID"))
        for effect in effects:
            season_key = effect.pop("season")
            self.add_roster_row(season_key, {"player": incoming_name,
                                             "salary": int(effect["delta"]), "option": None,
                                             "contract_id": int(contract["id"])})
            self.add_effect(season_key, effect)

    def _waive(self, raw: dict[str, Any], index: int, target: str) -> None:
        effects, waived_name, error, allocation, waiver_details = _waive_effects(
            self.con, self.team, raw, index, target, self.seasons, self.contracts, self.warnings)
        if error:
            self.add_error(index, error)
            return
        self.remove_player_forward(waived_name, target, index, "waive")
        player_key = normalize_name(waived_name)
        charge_allocation: dict[str, int] = {}
        for effect in effects:
            if str(effect.get("kind") or "").startswith("waive") and int(effect.get("delta") or 0) > 0:
                season_key = str(effect.get("season") or "")
                charge_allocation[season_key] = (int(charge_allocation.get(season_key) or 0)
                                                 + int(effect["delta"]))
        counted = list(waiver_details.get("counted_seasons") or [])
        stretched = bool(waiver_details.get("stretch"))
        post_september = waiver_details.get("waiver_window") == "post_sep1"
        stretch_pool = ([season for season in counted if season > target]
                        if stretched and post_september else counted)
        stretch_count = 2 * len(stretch_pool) + 1 if stretched and stretch_pool else 0
        stretch_start_offset = 1 if post_september else 0
        stretch_charge_seasons = [shift_season(target, offset + stretch_start_offset)
                                  for offset in range(stretch_count)]
        self.register_waiver_record(player_key, {
            "player": waived_name, "termination_season": target,
            "allocation": charge_allocation or dict(allocation),
            "original_allocation": dict(allocation),
            "original_end": str(raw.get("original_contract_end") or max(counted or [target])),
            "stretched": stretched, "waiver_window": waiver_details.get("waiver_window"),
            "stretch_pool_seasons": stretch_pool,
            "stretch_charge_seasons": [season for season in stretch_charge_seasons if season],
            "direct_charge_seasons": [target] if stretched and post_september else []})
        for effect in effects:
            season_key = effect.pop("season")
            self.add_effect(season_key, effect)
        self._apply_setoff(raw, index, player_key, target)

    def _service_years(self, raw: dict[str, Any], player: str, target: str) -> tuple[int, bool]:
        for key in ("years_of_service_at_termination", "years_of_service",
                    "service_years_at_termination"):
            value = raw.get(key)
            if isinstance(value, int) and value >= 0:
                return value, False
        derived = service_years_at_termination(self.con, player, target)
        if derived is not None:
            return derived, False
        return 1, True

    def _setoff_effect(self, raw: dict[str, Any], index: int, player: str,
                       reduction: int, amount: int, minimum: int, years: int,
                       service_assumed: bool, season: str, distribution_note: str) -> dict[str, Any]:
        service_note = ("years of service were not derivable and are treated as one or more; "
                        if service_assumed else "")
        return {"move": index, "kind": "setoff",
                "detail": f"{player} set-off reduction",
                "delta": -reduction, "roster_delta": 0,
                "exactness": "derived" if service_assumed else "exact",
                "season": season,
                "disclosure": (f"50% of subsequent compensation ${amount:,} above the "
                               f"termination-season minimum-salary offset ${minimum:,}; "
                               f"{service_note}the offset uses the {'zero' if years == 0 else 'one'}-year "
                               f"minimum for the termination season and is capped by the original "
                               f"terminated-contract allocation{distribution_note}")}

    def _stretched_installment_setoffs(self, raw: dict[str, Any], index: int, player: str,
                                       pool_total: int, installment_seasons: list[str],
                                       amount: int, minimum: int, years: int,
                                       service_assumed: bool, start_season: str) -> list[dict[str, Any]]:
        shares = _installment_shares(pool_total, len(installment_seasons))
        effects = []
        for season, reduction in zip(installment_seasons, shares):
            if season not in self.seasons or season < start_season or not reduction:
                continue
            effects.append(self._setoff_effect(
                raw, index, player, reduction, amount, minimum, years,
                service_assumed, season,
                "; the pre-stretch reduction is allocated across the full stretched installment series"))
        return effects

    def _stretched_setoff_parts(self, raw: dict[str, Any], index: int, player: str,
                                record: dict[str, Any], start_season: str,
                                reductions: dict[str, tuple[int, int, int]], years: int,
                                service_assumed: bool) -> tuple[list[dict[str, Any]], dict[str, tuple[int, int, int]]]:
        original = _setoff_original_allocation(record)
        pool_seasons = set(record.get("stretch_pool_seasons") or original)
        pool_total = sum(value[0] for season, value in reductions.items() if season in pool_seasons)
        installment_seasons = [str(season) for season in (record.get("stretch_charge_seasons") or [])
                               if season]
        effects: list[dict[str, Any]] = []
        if pool_total and installment_seasons:
            amount = sum(value[1] for season, value in reductions.items() if season in pool_seasons)
            minimum = min((value[2] for season, value in reductions.items() if season in pool_seasons),
                          default=0)
            effects = self._stretched_installment_setoffs(
                raw, index, player, pool_total, installment_seasons, amount, minimum,
                years, service_assumed, start_season)
        direct = {season: value for season, value in reductions.items() if season not in pool_seasons}
        return effects, direct

    def _setoff_effects(self, raw: dict[str, Any], index: int, player_key: str,
                        record: dict[str, Any], start_season: str,
                        reductions: dict[str, tuple[int, int, int]]) -> list[dict[str, Any]]:
        if not reductions:
            return []
        player = str(record.get("player") or player_key)
        termination = str(record.get("termination_season") or "")
        years, service_assumed = self._service_years(raw, player, termination)
        if record.get("stretched"):
            effects, direct = self._stretched_setoff_parts(
                raw, index, player, record, start_season, reductions, years, service_assumed)
        else:
            effects = []
            direct = dict(reductions)
        for season, (reduction, amount, minimum) in sorted(direct.items()):
            effects.append(self._setoff_effect(raw, index, player, reduction, amount, minimum,
                                               years, service_assumed, season, ""))
        return effects

    def _record_remaining(self, record: dict[str, Any], season: str) -> int:
        original = _setoff_original_allocation(record)
        record_id = int(record.get("record_id") or 0)
        return max(0, int(original.get(season) or 0)
                   - int(self.setoff_applied.get((record_id, season)) or 0))

    def _consume_setoff(self, record: dict[str, Any], season: str, amount: int) -> None:
        record_id = int(record.get("record_id") or 0)
        key = (record_id, season)
        self.setoff_applied[key] = int(self.setoff_applied.get(key) or 0) + int(amount)

    def _setoff_calculation_context(self, raw: dict[str, Any], player: str, termination: str,
                                    contexts: dict[str, tuple[int, dict[str, Any] | None]]) -> tuple[int, dict[str, Any] | None]:
        if termination not in contexts:
            years, _service_assumed = self._service_years(raw, player, termination)
            lines_result = cap_lines_for_season(self.con, termination)
            lines = lines_result.get("lines") if lines_result.get("ok") else None
            contexts[termination] = (years, lines)
        return contexts[termination]

    def _cascading_setoff_applications(self, raw: dict[str, Any], player_key: str,
                                       records: list[dict[str, Any]], start_season: str
                                       ) -> dict[int, dict[str, tuple[int, int, int]]]:
        term_years = raw.get("subsequent_contract_years", raw.get("years"))
        seasons_by_position = {
            position: _setoff_record_seasons(record, start_season, term_years)
            for position, record in enumerate(records)
        }
        compensation_seasons = sorted({season for seasons in seasons_by_position.values()
                                       for season in seasons})
        compensation = compensation_map(raw, compensation_seasons)
        applications: dict[int, dict[str, tuple[int, int, int]]] = {}
        contexts: dict[str, tuple[int, dict[str, Any] | None]] = {}
        player = str((records[0] if records else {}).get("player") or player_key)
        for season in sorted(compensation):
            amount = int(compensation.get(season) or 0)
            if not amount:
                continue
            candidates = [
                (position, record) for position, record in enumerate(records)
                if season in seasons_by_position.get(position, [])
                and self._record_remaining(record, season) > 0
            ]
            if not candidates:
                continue
            termination = str(candidates[0][1].get("termination_season") or "")
            years, lines = self._setoff_calculation_context(raw, player, termination, contexts)
            credit, minimum = setoff_amount(amount, years, termination, lines)
            for position, record in candidates:
                if credit <= 0:
                    break
                reduction = min(credit, self._record_remaining(record, season))
                if reduction <= 0:
                    continue
                self._consume_setoff(record, season, reduction)
                applications.setdefault(position, {})[season] = (reduction, amount, minimum)
                credit -= reduction
        return applications

    def _record_open(self, record: dict[str, Any]) -> bool:
        original = _setoff_original_allocation(record)
        return any(self._record_remaining(record, str(season)) > 0 for season in original)

    def _apply_setoff(self, raw: dict[str, Any], index: int, player_key: str,
                      start_season: str) -> None:
        records = list(self.waiver_allocations.get(player_key) or [])
        if not records:
            return
        ordered = sorted(records, key=lambda record: (str(record.get("termination_season") or ""),
                                                      int(record.get("record_id") or 0)))
        if raw.get("termination_season"):
            wanted = str(raw.get("termination_season"))
            selected = [record for record in ordered
                        if str(record.get("termination_season") or "") == wanted]
        else:
            selected = [record for record in ordered if self._record_open(record)]
            if not selected:
                selected = ordered[-1:]
        applications = self._cascading_setoff_applications(raw, player_key, selected, start_season)
        for position, record in enumerate(selected):
            reductions = applications.get(position) or {}
            for effect in self._setoff_effects(raw, index, player_key, record, start_season, reductions):
                season = effect.pop("season")
                self.add_effect(season, effect)

    def _setoff(self, raw: dict[str, Any], index: int, target: str) -> None:
        player = str(raw.get("player") or "").strip()
        player_key = normalize_name(player)
        if player_key not in self.waiver_allocations:
            self.add_error(index, f"{player} has no in-scenario waiver allocation to set off")
            return
        self._apply_setoff(raw, index, player_key, target)

    def _option_decision(self, raw: dict[str, Any], index: int, target: str) -> None:
        player = str(raw.get("player") or "").strip()
        exercise = bool(raw.get("exercise", True))
        schedule = _schedule_for_player(self.schedules, player)
        if not schedule or canonical_team_abbr(schedule.get("team") or "") != canonical_team_abbr(self.team):
            self.add_error(index, f"could not match {player} on {self.team}")
            return
        option_key = normalize_name(schedule["player"])
        if exercise:
            if option_key in self.declined_options:
                self.add_error(index, f"{schedule['player']} option is already declined in this scenario")
                return
            if option_key in self.exercised_options:
                self.add_error(index, f"{schedule['player']} option is already exercised in this scenario")
                return
            option_error = _option_decline_error(schedule, target, self.contracts)
            if option_error:
                self.add_error(index, option_error)
                return
            option_kind = str((schedule.get("option_years") or {}).get(target) or "").lower()
            if option_kind == "early-termination":
                self.remove_player_forward(schedule["player"], target, index, "option_decision",
                                           f"{schedule['player']} early-termination option exercised")
                row = self.holds.activate_option(schedule["player"], target)
                if row is not None and row.get("cap_hold"):
                    amount = int(row.get("cap_hold") or 0)
                    name = str(row.get("PLAYER_NAME") or row.get("player") or schedule["player"])
                    self.add_effect(target, {"move": index, "kind": "option_cap_hold",
                                             "detail": f"{name} early-termination cap hold activated",
                                             "delta": amount, "roster_delta": 0,
                                             "exactness": _hold_effect_exactness(row),
                                             "player_key": option_key})
                self.exercised_options.add(option_key)
                return
            salary = int((schedule.get("salary_by_season") or {}).get(target) or 0)
            self.add_effect(target, {"move": index, "kind": "option_exercised",
                                     "detail": f"{schedule['player']} {option_kind or 'player'} option exercised for {target} at {salary:,}",
                                     "delta": 0, "roster_delta": 0,
                                     "exactness": "exact",
                                     "player_key": option_key})
            self.exercised_options.add(option_key)
            return
        if option_key in self.exercised_options:
            self.add_error(index, f"{schedule['player']} option is already exercised in this scenario")
            return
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
