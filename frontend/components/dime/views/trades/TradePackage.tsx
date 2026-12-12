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

function EmptyPackageSlot({ abbr, active }: { abbr: string; active: boolean }) {
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      data-drop-target
      className={`flex min-h-12 items-center rounded-lg px-3 py-2 shadow-inset-field transition-[background-color] ${
        active
          ? "bg-surface outline outline-1 -outline-offset-1 outline-accent"
          : "bg-field"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
        <span className="shrink-0 text-ui font-semibold text-ink">{placeName(abbr)} sends</span>
        <span className={`truncate text-meta ${active ? "font-medium text-accent-ink" : "text-ink-3"}`}>
          {active ? "Release to add" : "Drop players or picks"}
        </span>
      </div>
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
  if (isEmpty) return <EmptyPackageSlot abbr={abbr} active={active} />;
  const playerCount = `${pkg.players.length} ${pkg.players.length === 1 ? "player" : "players"}`;
  const pickCount = `${pkg.picks.length} ${pkg.picks.length === 1 ? "pick" : "picks"}`;
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      className="rounded-lg bg-field px-3 py-2.5"
    >
      <div className="flex items-baseline justify-between gap-2 pb-2">
        <span className="text-ui font-semibold text-ink">{placeName(abbr)} sends</span>
        <span className="shrink-0 text-meta tabular-nums text-ink-3">{playerCount} · {pickCount}</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {pkg.players.map((name) => (
          <button
            key={name}
            className={`${packageChip} inline-flex items-center gap-1 pl-0.5`}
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
