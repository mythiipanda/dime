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

function EmptyPackageSlot({ abbr, active }: { abbr: string; active: boolean }) {
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      data-drop-target
      className={`px-1 py-2 transition-colors duration-150 ${active ? "rounded-2xl outline outline-2 -outline-offset-2 outline-accent" : ""}`}
    >
      <div className="flex items-baseline justify-between gap-2 pb-1.5">
        <h2 className="font-head text-ui font-bold leading-none text-ink">Outgoing package</h2>
        {active && (
          <span className="text-ui font-medium leading-tight text-accent-ink">
            Release to add
          </span>
        )}
      </div>
      <div
        className={`flex h-9 items-center justify-center rounded-control border bg-material-inset text-meta transition-colors duration-150 ${
          active ? "border-accent text-accent-ink" : "border-material-line text-ink-3"
        }`}
      >
        Drop players or picks here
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
      className={`px-1 py-2 transition-colors duration-150 ${active ? "rounded-2xl outline outline-2 -outline-offset-2 outline-accent" : ""}`}
    >
      <div className="flex items-baseline justify-between gap-2 pb-2.5">
        <h2 className="font-head text-ui font-bold text-ink">Outgoing package</h2>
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
