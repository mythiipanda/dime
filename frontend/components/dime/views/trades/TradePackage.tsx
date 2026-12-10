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
      className={isEmpty ? "flex min-h-[40px] items-center justify-center" : undefined}
    >
      {isEmpty ? (
        <span
          className={`select-none px-2 text-center text-meta leading-snug ${
            active ? "font-semibold text-accent-ink" : "text-ink-3"
          }`}
        >
          {active
            ? `Release to add to ${abbr}`
            : "Click players or picks in the roster, or drag them here"}
        </span>
      ) : (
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
      )}
    </div>
  );
}
