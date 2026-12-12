import type { ReactNode } from "react";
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
  accessory?: ReactNode;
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
    <span className="flex shrink-0 items-center gap-1 text-meta font-medium text-ink-2 @max-[26rem]:hidden">
      {abbr} sends
      <Arrow aria-hidden="true" className="size-3 text-ink-3" strokeWidth={2.5} />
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
  accessory,
}: TradePackageProps) {
  const isEmpty = pkg.players.length === 0 && pkg.picks.length === 0;
  const salary = outgoingSalary(pkg, roster);
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      data-drop-target
      className="@container flex min-h-9 min-w-0 flex-1 items-center gap-1 px-2 py-0.5"
    >
      {accessory}
      <div
        data-package-well
        className={`flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-control border px-2.5 py-0.5 transition-[border-color,background-color,box-shadow] duration-150 motion-reduce:transition-none ${
          active
            ? "border-accent border-dashed bg-accent-tint shadow-inset-field"
            : isEmpty
              ? "border-material-line-strong border-dashed bg-material-inset shadow-inset-field"
              : "border-material-line bg-material-inset"
        }`}
      >
        <DirectionLabel abbr={abbr} side={side} />
        {isEmpty ? (
          <span className="min-w-0 flex-1 truncate text-meta text-ink-3">
            Drop players or picks here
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
                    <span className="flex shrink-0 @max-[24rem]:hidden">
                      <Headshot id={playerIds[normalizePlayerName(name)]} name={name} shape="chip" />
                    </span>
                    <span className="min-w-0 max-w-40 truncate">{name}</span>
                    <span className="shrink-0 tabular-nums text-ink-3">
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
                {salary > 0 ? (
                  <>
                    <span className="sr-only">Outgoing salary {money(salary)}</span>
                    <span aria-hidden="true" className="ml-auto flex shrink-0 items-baseline gap-1.5 whitespace-nowrap text-meta leading-none text-ink-3 @max-[26rem]:hidden">
                      <span>Outgoing salary</span>
                      <span className="ds-data-sm text-ink-2">{money(salary)}</span>
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
