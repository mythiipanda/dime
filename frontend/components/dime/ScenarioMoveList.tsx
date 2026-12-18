"use client";

import { useEffect, useId, useRef } from "react";
import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { humanDate } from "@/lib/provenance";

import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { describeScenarioMove } from "@/lib/capsheet-fixture";
import { unitizeMoves, removeUnitAt, ungroupAt, moveUnit, type MoveGroupsMap, type MoveUnit } from "@/lib/move-groups";

export type MoveListLabels = {
  describe: (move: ScenarioMove) => string;
  waiverBasis?: (move: ScenarioMove) => string | undefined;
};

const action = "min-h-8 rounded-control px-2.5 py-1 text-meta font-medium text-ink-2 underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink any-pointer-coarse:min-h-11";
const rowFocus = "rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink";
const reorderButton = "grid size-7 place-items-center rounded-control text-ink-3 transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-ink disabled:opacity-30 any-pointer-coarse:size-11";

export default function ScenarioMoveList({
  moves,
  groups,
  labels,
  onChange,
  reorderable = false,
  numbered = false,
  readOnly = false,
}: {
  moves: ScenarioMove[];
  groups: MoveGroupsMap;
  labels: MoveListLabels;
  onChange?: (next: ScenarioMove[]) => void;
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
      (button ?? row).focus({ preventScroll: true });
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
        const reorder = reorderable && units.length > 1 && (
          <span className="flex shrink-0 flex-col leading-none max-sm:flex-row any-pointer-coarse:flex-row max-sm:gap-2 any-pointer-coarse:gap-2">
            <button
              aria-label="Move earlier"
              data-move-action="earlier"
              disabled={unitIndex === 0}
              className={reorderButton}
              onClick={() => queueReorderFocus(unitIndex, "earlier")}
            >
              <CaretUpIcon size={14} aria-hidden="true" />
            </button>
            <button
              aria-label="Move later"
              data-move-action="later"
              disabled={unitIndex === units.length - 1}
              className={reorderButton}
              onClick={() => queueReorderFocus(unitIndex, "later")}
            >
              <CaretDownIcon size={14} aria-hidden="true" />
            </button>
          </span>
        );
        if (unit.group) {
          const meta = groups[unit.group];
          const outCount = unit.entries.filter((entry) => entry.move.kind === "trade_out").length;
          const inCount = unit.entries.filter((entry) => entry.move.kind === "trade_in").length;
          return (
            <div key={unitKeys[unitIndex]} data-scenario-move-row data-move-list-id={listId} data-unit-key={unitKeys.at(unitIndex)} tabIndex={-1} className={`${rowFocus} border border-line px-2.5 py-2`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-meta text-ink-3">
                  <span className="font-bold tracking-[0.05em] text-ink-2">
                    {numbered && <><span className="normal-case tracking-normal">{unitIndex + 1}</span>{" "}</>}Trade{meta?.partner ? ` with ${meta.partner}` : ""}
                  </span>
                  <span className="font-medium tabular-nums">{" "}{outCount} out / {inCount} in</span>
                </span>
                {!readOnly && (
                  <span className="flex shrink-0 items-center gap-2 max-sm:ml-auto">
                    {reorder}
                    <button
                      className={action}
                      title="The moves stay, but the result may no longer represent a legal trade"
                      onClick={() => queueSplitFocus(unitIndex)}
                    >
                      Split
                    </button>
                    <button className={action} onClick={() => queueRemoveFocus(unitIndex)}>
                      Remove
                    </button>
                  </span>
                )}
              </div>
              <div className="mt-1 space-y-1">
                {unit.entries.map((entry) => (
                  <p key={entry.index} className="text-meta text-ink-2">{labels.describe(entry.move)}</p>
                ))}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-meta leading-[1.4] text-ink-3">One transaction; its legs move as a unit.</span>
                {meta?.verdict != null && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-meta font-bold ${meta.verdict ? "bg-green-tint text-green" : "bg-red/10 text-red"}`}
                    title={meta.evaluated_at ? `Both teams' states frozen at evaluation, ${humanDate(meta.evaluated_at)}` : "Both teams' states frozen at evaluation"}
                  >
                    {meta.verdict ? "Legal" : "Illegal"} when imported{meta.evaluated_at ? `, ${humanDate(meta.evaluated_at)}` : ""}
                  </span>
                )}
              </div>
            </div>
          );
        }
        const entry = unit.entries[0];
        const basis = labels.waiverBasis?.(entry.move);
        return (
          <div key={unitKeys[unitIndex]} data-scenario-move-row data-move-list-id={listId} data-unit-key={unitKeys.at(unitIndex)} tabIndex={-1} className={`${rowFocus} flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-meta`}>
            <div className="min-w-0">
              <span className="text-ink-2">{numbered && <span className="mr-2 text-meta text-ink-3">{unitIndex + 1}</span>}{labels.describe(entry.move)}</span>
              {basis && (
                <span className="mt-0.5 block text-meta leading-[1.45] text-ink-2">{basis}</span>
              )}
            </div>
            {!readOnly && (
              <span className="flex shrink-0 items-center gap-2 max-sm:ml-auto">
                {reorder}
                <button className={action} onClick={() => queueRemoveFocus(unitIndex)}>
                  Remove
                </button>
              </span>
            )}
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
