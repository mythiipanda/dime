import type { Dispatch, DragEvent, SetStateAction } from "react";
import { ArrowDownToLine } from "lucide-react";
import { teamColor } from "@/lib/team-colors";
import { Headshot } from "./Headshot";
import type { Assets, Package } from "./trade-types";
import {
  money,
  normalizePlayerName,
  packageChip,
} from "./trade-utils";
import { pickIdLabel } from "./pick-utils";

type TradePackageProps = {
  side: number;
  pkg: Package;
  abbr: string;
  sideLabel: string;
  roster: Assets | undefined;
  active: boolean;
  playerIds: Record<string, number>;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  setDragOver: Dispatch<SetStateAction<number | null>>;
  onPackageDrop: (side: number, event: DragEvent) => void;
};

export function TradePackage({
  side,
  pkg,
  abbr,
  sideLabel,
  roster,
  active,
  playerIds,
  removeItem,
  setDragOver,
  onPackageDrop,
}: TradePackageProps) {
  const isEmpty = pkg.players.length === 0 && pkg.picks.length === 0;
  const color = teamColor(abbr);
  return (
    <div
      className={`rounded-xl border px-2 transition-colors ${
        isEmpty
          ? "flex min-h-[68px] items-center justify-center py-2"
          : "py-1.5"
      } ${
        active
          ? "border-accent bg-field"
          : isEmpty
            ? "border-dashed border-line bg-inset"
            : "border-line-soft bg-inset"
      }`}
      style={
        isEmpty && !active && color
          ? {
              borderColor: `color-mix(in srgb, ${color} 30%, var(--line))`,
              backgroundColor: `color-mix(in srgb, ${color} 3%, var(--inset))`,
            }
          : undefined
      }
      onDragOver={(event) => {
        event.preventDefault();
        if (!active) setDragOver(side);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setDragOver(null);
      }}
      onDrop={(event) => {
        setDragOver(null);
        onPackageDrop(side, event);
      }}
      role="group"
      aria-label={`${abbr} outgoing package`}
    >
      {isEmpty ? (
        <div
          className={`flex items-center justify-center gap-1.5 select-none ${
            active ? "text-accent-ink" : "text-ink-3"
          }`}
          aria-hidden="true"
        >
          <ArrowDownToLine
            className="size-4 shrink-0"
            style={
              !active && color
                ? { color: `color-mix(in srgb, ${color} 55%, var(--ink-3))` }
                : undefined
            }
          />
          <span className="flex flex-col items-center gap-0.5 text-center">
            <span
              className={`text-ui leading-tight ${active ? "font-semibold" : "font-medium"}`}
            >
              {active
                ? `Release to add to ${sideLabel}`
                : "Drop players or picks here"}
            </span>
            {!active && (
              <span className="text-meta leading-tight text-ink-3">
                or select from the roster below
              </span>
            )}
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1">
          {pkg.players.map((name) => (
            <button
              key={name}
              className={`${packageChip} inline-flex items-center gap-1 pl-0.5`}
              onClick={() => removeItem(side, "player", name)}
              title="Remove"
            >
              <Headshot id={playerIds[normalizePlayerName(name)]} name={name} team={abbr} shape="chip" />
              {name}
              <span className="tabular-nums text-ink-3">
                {roster?.state === "ready"
                  ? money(roster.players.find((player) => player.name === name)?.salary ?? 0)
                  : ""}
              </span>
              ×
            </button>
          ))}
          {pkg.picks.map((id) => (
            <button
              key={id}
              className={packageChip}
              onClick={() => removeItem(side, "pick", id)}
              title="Remove"
            >
              {pickIdLabel(id)} ×
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
