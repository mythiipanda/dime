import { listBoards, type BoardPin } from "./boards";
import type { ScenarioMove } from "./capsheet-fixture";
import type { MoveGroupsMap } from "./move-groups";

type CapSnapshot = {
  team: string;
  season: string;
  moves: ScenarioMove[];
  groups?: MoveGroupsMap;
  pay_after?: number | null;
  includes_illegal_moves?: boolean;
  includes_unvalidated_moves?: boolean;
};

export function pinnedCapScenario(pin: BoardPin): CapSnapshot | null {
  const item = pin.artifact as unknown as Partial<CapSnapshot> & { kind: string };
  if (item.kind !== "cap_scenario" || !item.team || !item.season || !Array.isArray(item.moves)
    || !item.moves.length || !item.moves.every(move => typeof move?.kind === "string")) return null;
  return {
    team: item.team, season: item.season, moves: item.moves,
    groups: item.groups, pay_after: item.pay_after,
    includes_illegal_moves: item.includes_illegal_moves,
    includes_unvalidated_moves: item.includes_unvalidated_moves,
  };
}

export function boardScenarios() {
  return listBoards().flatMap(board => (board.pins ?? []).slice().reverse().flatMap(pin => {
    const scenario = pinnedCapScenario(pin);
    return scenario ? [{ board: board.title, id: board.id + "/" + pin.id, scenario }] : [];
  }));
}

export type BoardScenario = ReturnType<typeof boardScenarios>[number];
