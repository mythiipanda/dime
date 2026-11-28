from typing import Any

from ...contracts import normalize_name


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


class ContractLedger:
    def __init__(self) -> None:
        self._contracts: dict[str, list[dict[str, Any]]] = {}
        self._next_id = 0

    def _add_contract(self, player: str, team: str, start: str, end: str,
                      source: str, amount: int = 0,
                      salary_by_season: dict[str, Any] | None = None) -> dict[str, Any]:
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
            "terminated": None,
        }
        self._contracts.setdefault(normalize_name(player), []).append(contract)
        return contract

    def add_schedule(self, player: str, team: str,
                     salary_by_season: dict[str, Any]) -> dict[str, Any] | None:
        covered = sorted(season for season, value in salary_by_season.items()
                         if int(value or 0) > 0)
        if not covered:
            return None
        return self._add_contract(
            player, team, covered[0], covered[-1], "warehouse",
            salary_by_season=salary_by_season)

    def add_signing(self, player: str, team: str, start: str,
                    years: int, amount: int) -> dict[str, Any]:
        end = shift_season(start, max(1, int(years)) - 1) or start
        return self._add_contract(player, team, start, end, "signing", amount)

    def add_extension(self, player: str, team: str, start: str,
                      years: int, amount: int) -> dict[str, Any]:
        end = shift_season(start, max(1, int(years)) - 1) or start
        return self._add_contract(player, team, start, end, "extension", amount)

    def add_trade_contract(self, player: str, team: str, start: str,
                           salary_by_season: dict[str, Any]) -> dict[str, Any]:
        covered = sorted(season for season, value in salary_by_season.items()
                         if season >= start and int(value or 0) > 0)
        end = covered[-1] if covered else start
        return self._add_contract(
            player, team, start, end, "trade_in", salary_by_season=salary_by_season)

    @staticmethod
    def contract_key(player: object) -> str:
        return normalize_name(player)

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

    def original_contract_active(self, player: object, season: str) -> bool:
        contract = self.active_contract(player, season)
        return bool(contract and contract.get("source") == "warehouse")

    def terminate(self, player: object, season: str) -> dict[str, Any] | None:
        contract = self.active_contract(player, season)
        if contract is None:
            return None
        contract["terminated"] = season
        return contract

    def transfer(self, player: str, team: str, season: str,
                 salary_by_season: dict[str, Any]) -> dict[str, Any]:
        contract = self.active_contract(player, season)
        if contract is None:
            return self.add_trade_contract(player, team, season, salary_by_season)
        contract["team"] = str(team or "").upper()
        return contract

    @staticmethod
    def salary(contract: dict[str, Any] | None, season: str) -> int:
        if contract is None:
            return 0
        schedule = contract.get("salary_by_season") or {}
        if schedule:
            return int(schedule.get(season) or 0)
        return int(contract.get("amount") or 0)
