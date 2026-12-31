"use client";

import { useEffect, useId, useRef } from "react";
import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "@/components/ds/OverflowMenu";
import { humanDate } from "@/lib/provenance";

import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { describeScenarioMove } from "@/lib/capsheet-fixture";
import { unitizeMoves, removeUnitAt, ungroupAt, moveUnit, type MoveGroupsMap, type MoveUnit } from "@/lib/move-groups";

export type MoveListLabels = {
  title?: (move: ScenarioMove) => string | undefined;
  describe: (move: ScenarioMove) => string;
  waiverBasis?: (move: ScenarioMove) => string | undefined;
};

const action = "min-h-8 rounded-control px-2 py-1 text-meta font-medium text-ink-2 underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink any-pointer-coarse:min-h-11";
const rowFocus = "rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink";
const reorderButton = "grid size-7 place-items-center rounded-control text-ink-3 transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink disabled:opacity-30 any-pointer-coarse:size-11";

export default function ScenarioMoveList({
  moves,
  groups,
  labels,
  onChange,
  onEdit,
  reorderable = false,
  numbered = false,
  readOnly = false,
}: {
  moves: ScenarioMove[];
  groups: MoveGroupsMap;
  labels: MoveListLabels;
  onChange?: (next: ScenarioMove[]) => void;
  onEdit?: (index: number) => void;
  reorderable?: boolean;
  numbered?: boolean;
  readOnly?: boolean;
}) {
  const units = unitizeMoves(moves);
  const unitKeys = stableUnitKeys(units);
  const listId = useId();
  const pendingFocus = useRef<{ type: "remove" | "split"; index: number } | { type: "reorder"; key: string | undefined; direction: "earlier" | "later" } | null>(null);
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const frame = requestAnimationFrame(() => {
      const rows = [...document.querySelectorAll<HTMLElement>(`[data-move-list-id="${listId}"]`)];
      if (!rows.length) return;
      if (pending.type !== "reorder") {
        rows[Math.min(pending.index, rows.length - 1)]?.focus({ preventScroll: true });
        return;
      }
      const row = rows.find(candidate => candidate.dataset.unitKey === pending.key);
      if (!row) return;
      const directions = pending.direction === "earlier" ? ["earlier", "later"] : ["later", "earlier"];
      const button = directions.map(direction => row.querySelector<HTMLButtonElement>(`[data-move-action="${direction}"]`)).find(candidate => candidate && !candidate.disabled);
      (button ?? row.querySelector<HTMLButtonElement>('button[aria-label^="Actions for move"]') ?? row).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [moves, listId]);
  const queueReorderFocus = (unitIndex: number, direction: "earlier" | "later") => {
    pendingFocus.current = { type: "reorder", key: unitKeys[unitIndex], direction };
    onChange?.(moveUnit(moves, unitIndex, direction === "earlier" ? -1 : 1));
  };
  const queueRemoveFocus = (unitIndex: number) => {
    pendingFocus.current = { type: "remove", index: unitIndex };
    onChange?.(removeUnitAt(moves, unitIndex));
  };
  const queueSplitFocus = (unitIndex: number) => {
    pendingFocus.current = { type: "split", index: unitIndex };
    onChange?.(ungroupAt(moves, unitIndex));
  };
  return (
    <>
      {units.map((unit, unitIndex) => {
        const reorder = !onEdit && reorderable && units.length > 1 && (
          <span className="flex shrink-0 flex-col leading-none max-sm:flex-row any-pointer-coarse:flex-row max-sm:gap-2 any-pointer-coarse:gap-2">
            <button
              aria-label="Move earlier"
              data-move-action="earlier"
              disabled={unitIndex === 0}
              className={reorderButton}
              onClick={() => queueReorderFocus(unitIndex, "earlier")}
            >
              <CaretUpIcon size={16} aria-hidden="true" />
            </button>
            <button
              aria-label="Move later"
              data-move-action="later"
              disabled={unitIndex === units.length - 1}
              className={reorderButton}
              onClick={() => queueReorderFocus(unitIndex, "later")}
            >
              <CaretDownIcon size={16} aria-hidden="true" />
            </button>
          </span>
        );
        const meta = unit.group ? groups[unit.group] : undefined;
        const entry = unit.entries[0];
        const basis = !unit.group ? labels.waiverBasis?.(entry.move) : null;
        const summary = unit.group ? `Trade${meta?.partner ? " with " + meta.partner : ""}` : labels.title?.(entry.move);
        const showDetails = unit.group || summary;
        const number = unitIndex + 1;
        const controls = readOnly ? null : onEdit ? (
          <div className="flex shrink-0 items-center">
            {summary && <Button className="text-ink-2" size="sm" variant="quiet" onClick={() => onEdit(unitIndex)}>Edit</Button>}
            <OverflowMenu label={`Actions for move ${number}`} size="icon">
              {reorderable && units.length > 1 && <>
                <OverflowMenuItem disabled={!unitIndex} onSelect={() => queueReorderFocus(unitIndex, "earlier")}>Move earlier</OverflowMenuItem>
                <OverflowMenuItem disabled={unitIndex === units.length - 1} onSelect={() => queueReorderFocus(unitIndex, "later")}>Move later</OverflowMenuItem>
                <OverflowMenuSeparator />
              </>}
              <OverflowMenuItem destructive onSelect={() => queueRemoveFocus(unitIndex)}>Remove move</OverflowMenuItem>
            </OverflowMenu>
          </div>
        ) : (
          <span className="flex shrink-0 items-center gap-2 max-sm:ml-auto">
            {reorder}
            {unit.group && <button className={action} onClick={() => queueSplitFocus(unitIndex)}
              title="Keep these players as separate moves. Dime will stop evaluating them as one trade.">
              Split
            </button>}
            <button className={action} onClick={() => queueRemoveFocus(unitIndex)}>Remove</button>
          </span>
        );
        return (
          <div key={unitKeys[unitIndex]} data-scenario-move-row data-move-list-id={listId} data-unit-key={unitKeys[unitIndex]} tabIndex={-1}
            className={`${rowFocus} text-meta ${unit.group || onEdit ? "border border-line px-3 py-2" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className={summary ? "font-semibold text-ink" : "text-ink-2"}>
                  {numbered && <span className="mr-2 font-medium tabular-nums text-ink-3">{number} </span>}
                  {summary ?? labels.describe(entry.move)}
                </span>
                {basis && <span className="block text-ink-2">{basis}</span>}
              </div>
              {controls}
            </div>
            {showDetails && <div className="mt-1 space-y-1 text-ink-2 [overflow-wrap:anywhere]">
              {unit.entries.map(({ move, index }) => <p key={index}>{labels.describe(move)}</p>)}
            </div>}
            {meta?.verdict != null && <div className="mt-1">
              <span className={`rounded px-2 text-meta font-bold ${meta.verdict ? "bg-green-tint text-green" : "bg-red/10 text-red"}`}
                title="Both teams’ positions were frozen at evaluation.">
                {meta.verdict ? "Legal" : "Illegal"} when imported{meta.evaluated_at ? `, ${humanDate(meta.evaluated_at)}` : ""}
              </span>
            </div>}
          </div>
        );
      })}
    </>
  );
}


function moveFingerprint(move: ScenarioMove): string {
  return [move.kind, move.player ?? "", move.season ?? "", move.label ?? "", String(move.amount ?? "")].join("|");
}

function stableUnitKeys(units: MoveUnit[]): (string | undefined)[] {
  const seen = new Map<string, number>();
  return units.map((unit) => {
    if (unit.group) return unit.group;
    const base = moveFingerprint(unit.entries[0].move);
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return occurrence === 0 ? base : `${base}#${occurrence}`;
  });
}

export function ReadOnlyMoveList({ moves, groups }: { moves: ScenarioMove[]; groups: MoveGroupsMap }) {
  return <ScenarioMoveList moves={moves} groups={groups} labels={{ describe: describeScenarioMove }} numbered readOnly />;
}
