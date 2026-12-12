import type { ReactNode } from "react";
import { nbaTeams } from "@/lib/dime-data-trades";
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

function placeName(abbr: string) {
  const name = nbaTeams.find((team) => team.abbr === abbr)?.name ?? abbr;
  if (name === "Portland Trail Blazers") return "Portland";
  return name.split(" ").slice(0, -1).join(" ") || name;
}

function payrollTotal(roster: Assets | undefined) {
  if (roster?.state !== "ready" || roster.players.length === 0) return null;
  return roster.players.reduce((sum, player) => sum + player.salary, 0);
}

function PreviewMeasure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta leading-none text-ink-3">{label}</dt>
      <dd className="mt-1.5 whitespace-nowrap font-head text-ui font-bold tabular-nums leading-none text-ink">{children}</dd>
    </div>
  );
}

function EmptyPackageSlot({ abbr, roster, active }: { abbr: string; roster: Assets | undefined; active: boolean }) {
  const payroll = payrollTotal(roster);
  const rosterCount = roster?.state === "ready" ? roster.players.length : null;
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      data-drop-target
      className={`flex min-h-40 flex-col px-1 py-2 transition-colors duration-150 lg:min-h-44 ${active ? "rounded-2xl outline outline-2 -outline-offset-2 outline-accent" : ""}`}
    >
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <h2 className="font-head text-title font-bold leading-none tracking-tight text-ink">{placeName(abbr)} sends</h2>
        <span className={`text-ui font-medium leading-tight sm:pt-1 sm:text-right ${active ? "text-accent-ink" : "text-ink-2"}`}>
          {active ? "Release to add" : "Select below or drag here"}
        </span>
      </div>
      <div className="my-auto flex items-end justify-between gap-4 py-5">
        <div className="min-w-0">
          <div className="text-meta leading-none text-ink-3">Roster salary</div>
          <div className="mt-1.5 font-head text-title font-bold tabular-nums leading-none text-ink">{payroll != null ? money(payroll) : "—"}</div>
        </div>
        <span className="pb-0.5 font-head text-title font-bold leading-none text-ink-3" aria-hidden="true">→</span>
        <div className="min-w-0 text-right">
          <div className="text-meta leading-none text-ink-3">After the trade</div>
          <div className="mt-1.5 font-head text-title font-bold tabular-nums leading-none text-ink-3" aria-hidden="true">—</div>
          <span className="sr-only">Pending selection</span>
        </div>
      </div>
      <dl className="mt-auto grid grid-cols-2 gap-x-3 border-t border-material-line pt-3.5">
        <PreviewMeasure label="Roster">
          {rosterCount != null ? rosterCount : "—"} <span className="text-ink-3">→ —</span>
        </PreviewMeasure>
        <PreviewMeasure label="Matching">
          <span className="text-ink-3">out — · in —</span>
        </PreviewMeasure>
      </dl>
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
  if (isEmpty) return <EmptyPackageSlot abbr={abbr} roster={roster} active={active} />;
  const playerCount = `${pkg.players.length} ${pkg.players.length === 1 ? "player" : "players"}`;
  const pickCount = `${pkg.picks.length} ${pkg.picks.length === 1 ? "pick" : "picks"}`;
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      className={`px-1 py-2 transition-colors duration-150 ${active ? "rounded-2xl outline outline-2 -outline-offset-2 outline-accent" : ""}`}
    >
      <div className="flex items-baseline justify-between gap-2 pb-2.5">
        <h2 className="font-head text-ui font-bold text-ink">{placeName(abbr)} sends</h2>
        <span className="shrink-0 text-meta tabular-nums text-ink-3">{playerCount} · {pickCount}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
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
    </div>
  );
}
