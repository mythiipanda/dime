import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/ssr/ArrowRight";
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

function outgoingSalary(pkg: Package, roster: Assets | undefined): number {
  if (pkg.players.length === 0 || roster?.state !== "ready") return 0;
  let total = 0;
  for (const name of pkg.players)
    total += roster.players.find((player) => player.name === name)?.salary ?? 0;
  return total;
}

function teamNickname(abbr: string) {
  const name = nbaTeams.find((team) => team.abbr === abbr)?.name;
  if (!name) return abbr;
  if (abbr === "POR") return "Trail Blazers";
  return name.split(" ").at(-1) ?? abbr;
}

function refocusAfterRemove(button: HTMLButtonElement, playerName?: string) {
  const well = button.closest("[data-package-well]");
  if (!well) return;
  const chips = Array.from(well.querySelectorAll("button"));
  const index = chips.indexOf(button);
  const next = chips[index + 1] ?? chips[index - 1] ?? null;
  requestAnimationFrame(() => {
    if (document.activeElement?.closest?.("[data-package-well]")) return;
    if (next && document.contains(next)) {
      next.focus();
      return;
    }
    if (playerName) {
      const row = document.querySelector(
        `[data-roster-row][data-player-name=${JSON.stringify(playerName)}]`,
      );
      if (row instanceof HTMLElement) row.focus({ preventScroll: false });
    }
  });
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
  const mirrored = side % 2 === 1;
  const salary = outgoingSalary(pkg, roster);
  const Arrow = mirrored ? ArrowLeftIcon : ArrowRightIcon;
  const flow = salary > 0 ? (
    <span
      className={`flex shrink-0 items-center gap-1 whitespace-nowrap text-meta leading-none text-ink-3 ${mirrored ? "order-1" : "order-3"}`}
    >
      <span className="sr-only">Outgoing salary {money(salary)}</span>
      <span aria-hidden="true" className="ds-data-sm font-semibold text-ink @max-[26rem]:hidden">{money(salary)}</span>
      <Arrow aria-hidden="true" className="size-3.5 text-ink-3" />
    </span>
  ) : null;
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      data-drop-target
      className="@container flex min-h-10 min-w-0 flex-1 items-center px-2 py-1"
    >
      <div
        data-package-well
        className={`flex min-h-12 min-w-0 flex-1 items-center gap-2 self-stretch rounded-control border px-2 py-1.5 transition-[border-color,background-color,box-shadow] duration-150 motion-reduce:transition-none ${
          active
            ? "border-accent border-dashed bg-accent-tint shadow-inset-field"
            : isEmpty
              ? "border-dashed border-material-line-strong bg-material-inset"
              : "border-material-line-strong bg-material-raised"
        }`}
      >
        {isEmpty ? (
          <span className="order-2 min-w-0 flex-1 text-center text-meta leading-tight text-balance text-ink-2">
            Click or drag {teamNickname(abbr)} assets
          </span>
        ) : (
          <div
            role="group"
            aria-label={`${abbr} outgoing assets`}
            className="order-2 min-w-0 flex-1"
          >
            <div className={`flex flex-wrap items-center gap-1.5 ${mirrored ? "justify-end pl-1" : "pr-1"}`}>
              {pkg.players.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`${packageChip} inline-flex items-center gap-1.5 pl-1`}
                  onClick={(event) => {
                    refocusAfterRemove(event.currentTarget, name);
                    removeItem(side, "player", name);
                  }}
                  aria-label={`Remove ${name}`}
                  title={`Remove ${name}`}
                >
                  <Headshot id={playerIds[normalizePlayerName(name)]} name={name} team={abbr} shape="chip" />
                  <span className="min-w-0 max-w-40 truncate">{name}</span>
                  ×
                </button>
              ))}
              {pkg.picks.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={packageChip}
                  onClick={(event) => {
                    refocusAfterRemove(event.currentTarget);
                    removeItem(side, "pick", id);
                  }}
                  aria-label={`Remove ${pickIdLabel(id)}`}
                  title={pickIdLabel(id)}
                >
                  {pickIdLabel(id)} ×
                </button>
              ))}
            </div>
          </div>
        )}
        {flow}
      </div>
    </div>
  );
}
