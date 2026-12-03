from typing import Any

from ...contracts import canonical_team_abbr, normalize_name


def _season_start_year(season: str) -> int | None:
    try:
        return int(str(season)[:4])
    except (TypeError, ValueError):
        return None


def shift_season(season: str, years: int) -> str | None:
    start = _season_start_year(season)
    if start is None:
        return None
    shifted = start + int(years)
    return f"{shifted}-{str(shifted + 1)[-2:]}"


def _flat_salary_schedule(start: str, years: int, amount: int) -> dict[str, int]:
    schedule: dict[str, int] = {}
    for offset in range(max(1, int(years))):
        season = shift_season(start, offset)
        if season is None:
            break
        schedule[season] = int(amount or 0)
    return schedule


def contract_salary_schedule(contract: dict[str, Any]) -> dict[str, int]:
    schedule = {str(season): int(value or 0)
                for season, value in (contract.get("salary_by_season") or {}).items()}
    if schedule:
        return schedule
    start = str(contract.get("start") or "")
    end = str(contract.get("end") or start)
    amount = int(contract.get("amount") or 0)
    start_year = _season_start_year(start)
    end_year = _season_start_year(end)
    years = max(1, end_year - start_year + 1) if start_year is not None and end_year is not None else 1
    return _flat_salary_schedule(start, years, amount)


def _protection_copy(raw: object) -> dict[str, Any]:
    if isinstance(raw, dict):
        return dict(raw)
    if isinstance(raw, list):
        return {str(entry.get("season")): entry for entry in raw
                if isinstance(entry, dict) and entry.get("season")}
    return {}


def _scenario_protection(schedule: dict[str, int], guaranteed: object,
                         protection_schedule: object) -> dict[str, Any]:
    copied = _protection_copy(protection_schedule)
    if copied or guaranteed is not None:
        return copied
    return {season: {"amount": int(amount or 0), "unvested_amount": 0,
                     "vesting_date": None}
            for season, amount in schedule.items()}


class ContractLedger:
    def __init__(self) -> None:
        self._contracts: dict[str, list[dict[str, Any]]] = {}
        self._next_id = 0

    def _add_contract(self, player: str, team: str, start: str, end: str,
                      source: str, amount: int = 0,
                      salary_by_season: dict[str, Any] | None = None,
                      option_years: dict[str, Any] | None = None,
                      guaranteed: object = None,
                      protection_schedule: dict[str, Any] | None = None,
                      player_id: object = None) -> dict[str, Any]:
        self._next_id += 1
        contract = {
            "id": self._next_id,
            "player": str(player),
            "team": str(team or "").upper(),
            "start": start,
            "end": end,
            "source": source,
            "amount": int(amount or 0),
            "salary_by_season": dict(salary_by_season or {}),
            "option_years": dict(option_years or {}),
            "guaranteed": guaranteed,
            "protection_schedule": _protection_copy(protection_schedule),
            "player_id": player_id,
            "terminated": None,
        }
        self._contracts.setdefault(normalize_name(player), []).append(contract)
        return contract

    def add_schedule(self, player: str, team: str,
                     salary_by_season: dict[str, Any],
                     option_years: dict[str, Any] | None = None,
                     guaranteed: object = None,
                     protection_schedule: dict[str, Any] | None = None,
                     player_id: object = None) -> dict[str, Any] | None:
        covered = sorted(season for season, value in salary_by_season.items()
                         if int(value or 0) > 0)
        if not covered:
            return None
        return self._add_contract(
            player, team, covered[0], covered[-1], "warehouse",
            salary_by_season=salary_by_season, option_years=option_years,
            guaranteed=guaranteed, protection_schedule=protection_schedule,
            player_id=player_id)

    def add_signing(self, player: str, team: str, start: str,
                    years: int, amount: int,
                    guaranteed: object = None,
                    protection_schedule: dict[str, Any] | None = None) -> dict[str, Any]:
        end = shift_season(start, max(1, int(years)) - 1) or start
        schedule = _flat_salary_schedule(start, years, amount)
        return self._add_contract(
            player, team, start, end, "signing", amount,
            salary_by_season=schedule, guaranteed=guaranteed,
            protection_schedule=_scenario_protection(schedule, guaranteed, protection_schedule))

    def add_extension(self, player: str, team: str, start: str,
                      years: int, amount: int,
                      guaranteed: object = None,
                      protection_schedule: dict[str, Any] | None = None) -> dict[str, Any]:
        end = shift_season(start, max(1, int(years)) - 1) or start
        schedule = _flat_salary_schedule(start, years, amount)
        return self._add_contract(
            player, team, start, end, "extension", amount,
            salary_by_season=schedule, guaranteed=guaranteed,
            protection_schedule=_scenario_protection(schedule, guaranteed, protection_schedule))

    def add_trade_contract(self, player: str, team: str, start: str,
                           salary_by_season: dict[str, Any],
                           option_years: dict[str, Any] | None = None,
                           guaranteed: object = None,
                           protection_schedule: dict[str, Any] | None = None,
                           player_id: object = None) -> dict[str, Any]:
        covered = sorted(season for season, value in salary_by_season.items()
                         if season >= start and int(value or 0) > 0)
        end = covered[-1] if covered else start
        return self._add_contract(
            player, team, start, end, "trade_in",
            salary_by_season=salary_by_season, option_years=option_years,
            guaranteed=guaranteed, protection_schedule=protection_schedule,
            player_id=player_id)

    def _paid_in_season(self, contract: dict[str, Any], season: str) -> bool:
        schedule = contract.get("salary_by_season") or {}
        if schedule:
            return int(schedule.get(season) or 0) > 0
        return str(contract["start"]) <= season <= str(contract["end"])

    def _covers(self, contract: dict[str, Any], season: str) -> bool:
        terminated = contract.get("terminated")
        if terminated is not None and str(terminated) <= season:
            return False
        if not (str(contract["start"]) <= season <= str(contract["end"])):
            return False
        return self._paid_in_season(contract, season)

    def active_contract(self, player: object, season: str) -> dict[str, Any] | None:
        for contract in reversed(self._contracts.get(normalize_name(player), [])):
            if self._covers(contract, season):
                return contract
        return None

    def contracts_for(self, player: object) -> list[dict[str, Any]]:
        return list(self._contracts.get(normalize_name(player), []))

    def latest_contract_terminated(self, player: object) -> bool:
        contracts = self.contracts_for(player)
        if not contracts:
            return False
        latest = max(contracts, key=lambda contract: int(contract.get("id") or 0))
        return latest.get("terminated") is not None

    @staticmethod
    def _live_in_season(contract: dict[str, Any], season: str) -> bool:
        terminated = contract.get("terminated")
        return terminated is None or str(terminated) > season

    def committed_contracts(self, player: object, team: str, season: str) -> list[dict[str, Any]]:
        team_code = canonical_team_abbr(team)
        return [contract for contract in self.contracts_for(player)
                if canonical_team_abbr(contract.get("team") or "") == team_code
                and str(contract.get("end") or "") >= season
                and self._live_in_season(contract, season)]

    def active_contracts_for_team(self, team: str, season: str) -> list[dict[str, Any]]:
        team_code = canonical_team_abbr(team)
        return [contract for contracts in self._contracts.values()
                for contract in contracts
                if canonical_team_abbr(contract.get("team") or "") == team_code
                and self._covers(contract, season)]

    @staticmethod
    def _unique_active_by_player(contracts: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
        chosen: dict[str, dict[str, Any]] = {}
        for contract in contracts:
            key = normalize_name(contract.get("player"))
            current = chosen.get(key)
            if current is None or int(contract.get("id") or 0) > int(current.get("id") or 0):
                chosen[key] = contract
        return chosen

    def resolve_contract(self, player: object, team: str,
                         season: str) -> tuple[dict[str, Any] | None, str | None]:
        wanted = normalize_name(player)
        if not wanted:
            return None, None
        active = self._unique_active_by_player(self.active_contracts_for_team(team, season))
        exact = active.get(wanted)
        if exact is not None:
            return exact, None
        matches = [contract for key, contract in active.items() if key.startswith(wanted)]
        if len(matches) == 1:
            return matches[0], None
        if len(matches) > 1:
            names = ", ".join(sorted(str(contract.get("player") or "") for contract in matches))
            return None, (f"{player} is ambiguous on {team}: {names}; "
                          "use the full player name")
        return None, None

    def commitment_schedule(self, player: object, team: str,
                            season: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        committed = sorted(self.committed_contracts(player, team, season),
                           key=lambda contract: (str(contract.get("start") or ""),
                                                 int(contract.get("id") or 0)))
        salary_by_season: dict[str, int] = {}
        option_years: dict[str, Any] = {}
        protection_schedule: dict[str, Any] = {}
        guaranteed = 0
        for contract in committed:
            schedule = contract_salary_schedule(contract)
            end = str(contract.get("end") or season)
            remaining = 0
            for label, value in sorted(schedule.items()):
                if label < season or label > end or int(value or 0) <= 0:
                    continue
                amount = int(value)
                salary_by_season[label] = amount
                remaining += amount
                option = (contract.get("option_years") or {}).get(label)
                if option:
                    option_years[label] = option
                protected = (contract.get("protection_schedule") or {}).get(label)
                if protected is not None:
                    protection_schedule[label] = protected
            explicit = contract.get("guaranteed")
            if isinstance(explicit, (int, float)) and not isinstance(explicit, bool):
                guaranteed += max(0, int(explicit))
            else:
                guaranteed += remaining
        return committed, {"salary_by_season": salary_by_season,
                           "option_years": option_years,
                           "protection_schedule": protection_schedule,
                           "guaranteed": guaranteed}

    def original_contract_active(self, player: object, season: str) -> bool:
        contract = self.active_contract(player, season)
        return bool(contract and contract.get("source") == "warehouse")

    def terminate(self, player: object, season: str) -> dict[str, Any] | None:
        contract = self.active_contract(player, season)
        if contract is None:
            return None
        contract["terminated"] = season
        return contract

    def terminate_commitments(self, player: object, team: str,
                              season: str) -> list[dict[str, Any]]:
        contracts = self.committed_contracts(player, team, season)
        for contract in contracts:
            contract["terminated"] = season
        return contracts

    def transfer(self, player: str, team: str, season: str,
                 salary_by_season: dict[str, Any],
                 option_years: dict[str, Any] | None = None,
                 guaranteed: object = None,
                 protection_schedule: dict[str, Any] | None = None,
                 player_id: object = None) -> dict[str, Any]:
        contract = self.active_contract(player, season)
        team_code = canonical_team_abbr(team) or str(team or "").upper()
        if contract is None:
            return self.add_trade_contract(
                player, team_code, season, salary_by_season,
                option_years=option_years, guaranteed=guaranteed,
                protection_schedule=protection_schedule, player_id=player_id)
        for item in self.contracts_for(player):
            if (str(item.get("end") or "") >= season
                    and self._live_in_season(item, season)):
                item["team"] = team_code
        return contract

    @staticmethod
    def salary(contract: dict[str, Any] | None, season: str) -> int:
        if contract is None:
            return 0
        if not (str(contract.get("start") or "") <= season <= str(contract.get("end") or "")):
            return 0
        return int(contract_salary_schedule(contract).get(season) or 0)


def _amount_or_none(row: dict[str, Any]) -> int | None:
    value = row.get("cap_hold")
    return int(value) if value is not None else None


class CapHoldLifecycleLedger:
    def __init__(self, seasons: list[str], holds_by_season: dict[str, dict[str, Any]]) -> None:
        self.seasons = list(seasons)
        self._seeds: dict[str, dict[str, Any]] = {}
        self._states: dict[str, dict[str, Any]] = {}
        self._scheduled: list[dict[str, Any]] = []
        self._generated_effects: dict[str, list[dict[str, Any]]] = {s: [] for s in self.seasons}
        self.start_snapshots: dict[str, dict[str, Any]] = {}
        self.end_snapshots: dict[str, dict[str, Any]] = {}
        self.re_free_agency_events: list[dict[str, Any]] = []
        self._current_season: str | None = None
        for season in self.seasons:
            payload = holds_by_season.get(season) or {}
            rows = list(payload.get("all_rows") or payload.get("rows") or [])
            for row in rows:
                key = normalize_name(row.get("player") or row.get("PLAYER_NAME"))
                if not key or key in self._seeds:
                    continue
                self._seeds[key] = {"season": season, "row": dict(row)}
                dependency = str(row.get("scenario_dependency") or "")
                status = "potential" if dependency == "option_decision_required" else "pending_seed"
                self._states[key] = self._new_state(row, status, payload)

    @staticmethod
    def _new_state(row: dict[str, Any], status: str,
                   payload: dict[str, Any] | None = None) -> dict[str, Any]:
        return {
            "player": str(row.get("player") or row.get("PLAYER_NAME") or ""),
            "status": status,
            "amount": _amount_or_none(row),
            "instance": 0,
            "activation_season": None,
            "signed_end": None,
            "signing_amount": 0,
            "reactivated": False,
            "exactness": str((payload or {}).get("exactness") or "unvalidated"),
        }

    @staticmethod
    def _key(player: object) -> str:
        return normalize_name(player)

    def _seed_row(self, key: str) -> dict[str, Any]:
        seed = self._seeds.get(key) or {}
        return dict(seed.get("row") or {})

    def _active_row(self, key: str) -> dict[str, Any] | None:
        state = self._states.get(key)
        if not state or state.get("status") != "active":
            return None
        row = self._seed_row(key)
        player = state.get("player") or row.get("player") or row.get("PLAYER_NAME") or key
        row.setdefault("player", player)
        row.setdefault("PLAYER_NAME", player)
        row["cap_hold"] = state.get("amount")
        row["cap_hold_est"] = state.get("amount")
        row["active_in_baseline"] = True
        row["lifecycle_instance"] = int(state.get("instance") or 0)
        row["lifecycle_state"] = "active"
        if state.get("reactivated"):
            row["re_free_agency"] = True
            row["re_free_agency_assumption"] = state.get("re_free_agency_assumption")
        return row

    def _snapshot(self) -> dict[str, Any]:
        rows = []
        unknown = 0
        for key in sorted(self._states):
            row = self._active_row(key)
            if row is None:
                continue
            if row.get("cap_hold") is None:
                unknown += 1
            rows.append(row)
        total = sum(int(row.get("cap_hold") or 0) for row in rows)
        return {"rows": rows, "total": total, "unknown_count": unknown}

    def start_snapshot(self, season: str) -> dict[str, Any]:
        return self.start_snapshots.get(season) or {"rows": [], "total": 0, "unknown_count": 0}

    def end_snapshot(self, season: str) -> dict[str, Any]:
        return self.end_snapshots.get(season) or {"rows": [], "total": 0, "unknown_count": 0}

    def finish_season(self, season: str) -> None:
        self.end_snapshots[season] = self._snapshot()

    def advance_to(self, season: str, contracts: ContractLedger) -> None:
        self._current_season = season
        self._activate_re_free_agency(season, contracts)
        self._activate_static_seed(season)
        self.start_snapshots[season] = self._snapshot()
        due = [event for event in self._scheduled if str(event["start"]) == season]
        self._scheduled = [event for event in self._scheduled if str(event["start"]) != season]
        for event in sorted(due, key=lambda item: int(item.get("move") or 0)):
            effect = self._apply_signing(event)
            if effect is not None:
                self._generated_effects.setdefault(season, []).append(effect)

    def generated_effects(self, season: str) -> list[dict[str, Any]]:
        return list(self._generated_effects.get(season) or [])

    def _activate_static_seed(self, season: str) -> None:
        for key, seed in self._seeds.items():
            if str(seed.get("season")) != season:
                continue
            state = self._states[key]
            if state.get("status") != "pending_seed":
                continue
            state["status"] = "active"
            state["instance"] = 1
            state["activation_season"] = season

    def _activate_re_free_agency(self, season: str, contracts: ContractLedger) -> None:
        for key, state in self._states.items():
            end = state.get("signed_end")
            if state.get("status") != "signed" or not end or season <= str(end):
                continue
            player = state.get("player") or key
            if contracts.active_contract(player, season) is not None:
                continue
            if contracts.latest_contract_terminated(player):
                continue
            amount = int(state.get("signing_amount") or 0)
            assumption = ("re-free-agency hold uses the scenario contract's flat annual salary as a disclosed "
                          "proxy; rights classification, max-tier rules, raises, and service-time derivation "
                          "are not recomputed inside the scenario projection")
            state["status"] = "active"
            state["amount"] = amount
            state["instance"] = int(state.get("instance") or 0) + 1
            state["activation_season"] = season
            state["signed_end"] = None
            state["reactivated"] = True
            state["re_free_agency_assumption"] = assumption
            event = {"kind": "re_free_agency", "player": state.get("player"),
                     "season": season, "amount": amount,
                     "money_unit": "usd_dollars", "assumption": assumption}
            self.re_free_agency_events.append(event)

    def dependency_error(self, player: object, action: str) -> str | None:
        key = self._key(player)
        state = self._states.get(key)
        row = self._seed_row(key)
        if not state or not row:
            return None
        if (str(row.get("scenario_dependency") or "") == "option_decision_required"
                and state.get("status") == "potential"):
            return (f"{action} {row.get('player') or row.get('PLAYER_NAME')} requires a prior option decision decline; "
                    "the option salary is still committed")
        return None

    def activate_option(self, player: object, season: str) -> dict[str, Any] | None:
        key = self._key(player)
        state = self._states.get(key)
        if not state or key not in self._seeds or state.get("status") != "potential":
            return None
        state["status"] = "active"
        state["instance"] = int(state.get("instance") or 0) + 1
        state["activation_season"] = season
        state["reactivated"] = False
        return self._active_row(key)

    def renounce(self, player: object) -> tuple[dict[str, Any] | None, str | None]:
        key = self._key(player)
        state = self._states.get(key)
        if not state:
            return None, "inactive"
        if state.get("status") == "renounced":
            return None, "already"
        if state.get("status") != "active":
            return None, "inactive"
        row = self._active_row(key)
        if row is None or row.get("cap_hold") is None or not int(row.get("cap_hold") or 0):
            return None, "unknown"
        state["status"] = "renounced"
        state["reactivated"] = False
        return row, None

    def sign(self, player: object, start: str, end: str, amount: int,
             move_index: int, detail_prefix: str = "signing",
             exactness: str = "unvalidated",
             origin_season: str | None = None) -> dict[str, Any] | None:
        event = {"key": self._key(player), "player": str(player or ""),
                 "start": start, "end": end, "amount": int(amount or 0),
                 "move": int(move_index), "detail_prefix": detail_prefix,
                 "exactness": exactness,
                 **({"origin_season": origin_season} if origin_season is not None else {})}
        if self._current_season is not None and start <= self._current_season:
            return self._apply_signing(event)
        self._scheduled.append(event)
        return None

    def _apply_signing(self, event: dict[str, Any]) -> dict[str, Any] | None:
        key = str(event["key"])
        state = self._states.get(key)
        if state is None:
            state = self._new_state({"player": event.get("player")}, "none")
            self._states[key] = state
        active = self._active_row(key)
        extinguished_amount = (int(active.get("cap_hold") or 0)
                               if active is not None and active.get("cap_hold") is not None else 0)
        state["status"] = "signed"
        state["signed_end"] = str(event["end"])
        state["signing_amount"] = int(event.get("amount") or 0)
        state["amount"] = int(event.get("amount") or 0)
        state["reactivated"] = False
        state["player"] = state.get("player") or str(event.get("player") or "")
        if active is None or not extinguished_amount:
            return None
        name = str(active.get("PLAYER_NAME") or active.get("player") or event.get("player"))
        effect = {"move": int(event["move"]), "kind": "cap_hold_extinguished",
                  "detail": f"{event['detail_prefix']} {name}: cap hold extinguished",
                  "delta": -extinguished_amount, "roster_delta": 0,
                  "exactness": str(event.get("exactness") or state.get("exactness") or "unvalidated"),
                  "player_key": key}
        if event.get("origin_season") is not None:
            effect["_origin_season"] = str(event["origin_season"])
        return effect
