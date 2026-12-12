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

function packageSummary(pkg: Package, roster: Assets | undefined): string {
  const parts: string[] = [];
  const salary = outgoingSalary(pkg, roster);
  if (salary > 0) parts.push(money(salary));
  if (pkg.players.length > 0)
    parts.push(`${pkg.players.length} ${pkg.players.length === 1 ? "player" : "players"}`);
  if (pkg.picks.length > 0)
    parts.push(`${pkg.picks.length} ${pkg.picks.length === 1 ? "pick" : "picks"}`);
  return parts.join(" · ");
}

function PackageStageHeader({
  abbr,
  side,
  summary,
}: {
  abbr: string;
  side: number;
  summary: string | null;
}) {
  const Arrow = side % 2 === 0 ? ArrowRight : ArrowLeft;
  return (
    <div className="flex items-baseline justify-between gap-2 px-1 pb-1">
      <span className="flex items-center gap-1 text-meta font-medium text-ink-2">
        {abbr} sends
        <Arrow aria-hidden="true" className="size-3 text-ink-3 max-lg:rotate-90" strokeWidth={2.5} />
      </span>
      {summary ? (
        <span className="shrink-0 text-meta tabular-nums text-ink-3">{summary}</span>
      ) : null}
    </div>
  );
}

function EmptyPackageTray({ active }: { active: boolean }) {
  return (
    <div
      className={`flex h-9 items-center rounded-control border bg-material-inset px-3 text-meta transition-colors duration-150 ${
        active
          ? "border-solid border-accent text-accent-ink"
          : "border-dashed border-material-line-strong text-ink-2"
      }`}
    >
      {active ? "Release to add" : "Click or drag players and picks into the package"}
    </div>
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
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      data-drop-target
      className={`px-1 py-1.5 transition-colors duration-150 ${active ? "rounded-2xl outline outline-2 -outline-offset-2 outline-accent" : ""}`}
    >
      <PackageStageHeader abbr={abbr} side={side} summary={isEmpty ? null : packageSummary(pkg, roster)} />
      {isEmpty ? (
        <EmptyPackageTray active={active} />
      ) : (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {pkg.players.map((name) => (
            <button
              key={name}
              className={`${packageChip} inline-flex items-center gap-1.5 pl-1`}
              onClick={() => removeItem(side, "player", name)}
              title="Remove"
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
