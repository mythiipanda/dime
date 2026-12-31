"use client";

import { Button } from "@/components/ds/Button";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { rowsCsv } from "@/lib/csv";
import { downloadText } from "@/lib/download";
import { unitizeMoves, type MoveGroupsMap } from "@/lib/move-groups";

export function ScenarioMoveExport({ team, season, moves, groups, describe }: {
  team: string;
  season: string;
  moves: ScenarioMove[];
  groups: MoveGroupsMap;
  describe: (move: ScenarioMove) => string;
}) {
  function download() {
    const columns = ["Step", "Team", "Season", "Move", "Player", "Description", "Amount (USD)", "Years", "Mechanism", "Trade partner"];
    const rows = unitizeMoves(moves).flatMap(({ entries, group }, step) => entries.map(({ move }) => [
      step + 1, team, move.season ?? season, move.kind, move.player ?? move.label, describe(move),
      move.first_year_amount ?? move.amount, move.years, move.mechanism ?? move.exception,
      group ? groups[group]?.partner : move.from,
    ]));
    downloadText(`${team}-${season}-moves.csv`, rowsCsv(columns, rows), "text/csv");
  }
  return <Button size="sm" variant="quiet" onClick={download} disabled={!moves.length}>Export moves CSV</Button>;
}
