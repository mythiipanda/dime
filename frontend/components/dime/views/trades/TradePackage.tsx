import { ArrowLeft, ArrowRight } from "lucide-react";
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
  roster: Assets | undefined;
  active: boolean;
  playerIds: Record<string, number>;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
};

function outgoingSalary(pkg: Package, roster: Assets | undefined): number {
  if (pkg.players.length === 0 || roster?.state !== "ready") return 0;
  let total = 0;
  for (const name of pkg.players)
    total += roster.players.find((player) => player.name === name)?.salary ?? 0;
  return total;
}

function DirectionLabel({ abbr, side }: { abbr: string; side: number }) {
  const Arrow = side % 2 === 0 ? ArrowRight : ArrowLeft;
  return (
    <span className="flex shrink-0 items-center gap-1 text-meta font-medium text-ink-2">
      {abbr} sends
      <Arrow aria-hidden="true" className="size-3 text-ink-3 max-lg:rotate-90" strokeWidth={2.5} />
    </span>
  );
}

export function TradePackage({
  side,
  pkg,
  abbr,
  roster,
  active,
  playerIds,
  removeItem,
}: TradePackageProps) {
  const isEmpty = pkg.players.length === 0 && pkg.picks.length === 0;
  const salary = outgoingSalary(pkg, roster);
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      data-drop-target
      className={`flex min-h-10 min-w-0 flex-1 items-center gap-2 px-3 py-1 transition-colors duration-150 ${active ? "bg-accent-tint" : ""}`}
    >
      <DirectionLabel abbr={abbr} side={side} />
      {isEmpty ? (
        <span
          data-empty-drop-target
          className={`flex h-8 min-w-0 flex-1 items-center justify-center rounded-control border border-dashed px-3 text-center text-meta font-medium transition-colors duration-150 ${
            active
              ? "border-accent bg-material-panel text-accent-ink"
              : "border-material-line-strong bg-material-inset text-ink-3"
          }`}
        >
          {active ? "Release to add" : "Drop players or picks here"}
        </span>
      ) : (
        <>
          <div
            role="group"
            aria-label={`${abbr} outgoing assets`}
            className="min-w-0 flex-1"
          >
            <div className="flex flex-wrap items-center gap-1.5 pr-1">
              {pkg.players.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`${packageChip} inline-flex items-center gap-1.5 pl-1`}
                  onClick={() => removeItem(side, "player", name)}
                  aria-label={`Remove ${name}`}
                  title={`Remove ${name}`}
                >
                  <Headshot id={playerIds[normalizePlayerName(name)]} name={name} shape="chip" />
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
                  type="button"
                  className={packageChip}
                  onClick={() => removeItem(side, "pick", id)}
                  aria-label={`Remove ${pickIdLabel(id)}`}
                  title={pickIdLabel(id)}
                >
                  {pickIdLabel(id)} ×
                </button>
              ))}
            </div>
          </div>
          {salary > 0 ? (
            <span className="ds-data-sm shrink-0 text-ink-2">{money(salary)}</span>
          ) : null}
        </>
      )}
    </div>
  );
}
