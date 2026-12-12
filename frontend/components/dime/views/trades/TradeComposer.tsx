import type { Dispatch, DragEvent, ReactNode, SetStateAction } from "react";
import { Fragment } from "react";
import { ArrowLeftRight, ArrowUpDown, X } from "lucide-react";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import type {
  Assets,
  CheckState,
  Package,
  TpeRow,
} from "./trade-types";
import { emptyPackage, money } from "./trade-utils";
import { payrollReadout } from "./check-utils";
import { TradePackage } from "./TradePackage";
import { PayrollCard } from "./PayrollCard";
import { LegMatchingCard } from "./LegMatchingCard";

const teamOptions = nbaTeams.map((team) => ({ value: team.abbr, label: team.name }));

type TradeComposerProps = {
  teams: string[];
  pkgs: Package[];
  assets: Record<string, Assets | undefined>;
  check: CheckState;
  playerIds: Record<string, number>;
  dragOver: number | null;
  setDragOver: Dispatch<SetStateAction<number | null>>;
  onPackageDrop: (side: number, event: DragEvent) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setTeamAt: (index: number, abbr: string) => void;
  removeTeam: (index: number) => void;
  onSwapSides?: () => void;
};

function outgoingTotal(pkg: Package, roster: Assets | undefined): number | null {
  if (pkg.players.length === 0 || roster?.state !== "ready") return null;
  let total = 0;
  for (const name of pkg.players)
    total += roster.players.find((player) => player.name === name)?.salary ?? 0;
  return total;
}

function validationSlot(
  check: CheckState,
  side: number,
  abbr: string,
  setInventory: Dispatch<SetStateAction<TpeRow[]>>,
): ReactNode {
  const payroll = payrollReadout(check, side);
  if (payroll) {
    return <PayrollCard abbr={abbr} payroll={payroll} setInventory={setInventory} />;
  }
  if (check.state === "ok-legs") {
    const leg = check.rows.find((row) => row.team === abbr) ?? null;
    if (leg) return <LegMatchingCard abbr={abbr} leg={leg} setInventory={setInventory} />;
  }
  if (check.state === "loading") {
    return (
      <div className="px-0.5 pt-2 text-meta leading-snug text-ink-3">
        Evaluating salary matching…
      </div>
    );
  }
  return null;
}

function SwapSidesButton({ onSwapSides }: { onSwapSides?: () => void }) {
  if (!onSwapSides) return null;
  return (
    <button
      type="button"
      aria-label="Swap teams"
      title="Swap teams"
      onClick={onSwapSides}
      className="grid size-9 shrink-0 place-items-center rounded-full border border-material-line-strong bg-material-raised text-ink-2 shadow-material-raised transition-[background-color,color,border-color] duration-150 hover:bg-material-panel hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <ArrowLeftRight className="size-4 max-md:hidden" strokeWidth={2} aria-hidden="true" />
      <ArrowUpDown className="size-4 md:hidden" strokeWidth={2} aria-hidden="true" />
    </button>
  );
}

function TeamSelect({ abbr, index, setTeamAt }: { abbr: string; index: number; setTeamAt: (index: number, abbr: string) => void }) {
  return (
    <Select
      id={`trade-team-${index}`}
      value={abbr}
      onValueChange={(value) => setTeamAt(index, value)}
      options={teamOptions}
      aria-label={`Team ${index + 1}`}
      className="h-10 w-fit min-w-0 gap-1.5 rounded-control border-transparent bg-transparent px-1.5 py-0 font-head text-body font-bold text-ink shadow-none transition-colors duration-150 hover:bg-material-inset"
      contentClassName="w-64"
    />
  );
}

function OutcomePreview() {
  const cells = [
    { label: "Legality", lead: "—", tail: "pending all sides" },
    { label: "Salary match", lead: "out —", tail: "allowed in —" },
    { label: "Roster impact", lead: "before —", tail: "after —" },
  ];
  return (
    <div role="group" className="grid border-t border-material-line sm:grid-cols-3" aria-label="Trade result shape">
      {cells.map((cell, index) => (
        <div key={cell.label} className={`flex items-baseline gap-3 px-5 py-3 ${index > 0 ? "border-t border-material-line sm:border-l sm:border-t-0" : ""}`}>
          <span className="w-20 shrink-0 text-meta leading-none text-ink-3">{cell.label}</span>
          <span className="flex whitespace-nowrap items-baseline gap-1.5 font-head text-ui tabular-nums leading-none">
            <span className="font-bold text-ink">{cell.lead}</span>
            <span className="font-medium text-ink-2">{cell.tail}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function TradeComposer({
  teams,
  pkgs,
  assets,
  check,
  playerIds,
  dragOver,
  setDragOver,
  onPackageDrop,
  removeItem,
  setInventory,
  setTeamAt,
  removeTeam,
  onSwapSides,
}: TradeComposerProps) {
  const resting = pkgs.every((pkg) => pkg.players.length === 0 && pkg.picks.length === 0) && check.state === "idle";
  return (
    <section aria-label="Trade transaction" className="shrink-0">
      <div className="flex flex-col md:flex-row md:items-stretch">
        {teams.map((abbr, index) => {
          const pkg = pkgs[index] ?? emptyPackage();
          const roster = assets[abbr];
          const total = outgoingTotal(pkg, roster);
          const color = teamColor(abbr);
          const active = dragOver === index;
          return (
            <Fragment key={`${index}-${abbr}`}>
              {index > 0 && (
                <div className="flex items-center justify-center self-stretch bg-material-line max-md:h-px md:w-px">
                  <SwapSidesButton onSwapSides={index === 1 && teams.length === 2 ? onSwapSides : undefined} />
                </div>
              )}
              <div
                className={`flex min-w-0 flex-1 flex-col gap-3 px-4 py-4 transition-colors duration-150 sm:px-5 ${
                  active ? "bg-accent-tint/45" : ""
                }`}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!active) setDragOver(index);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                    setDragOver(null);
                }}
                onDrop={(event) => {
                  setDragOver(null);
                  onPackageDrop(index, event);
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {color ? (
                      <span
                        className="inline-block size-3 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                        aria-hidden="true"
                      />
                    ) : null}
                    <TeamSelect abbr={abbr} index={index} setTeamAt={setTeamAt} />
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {total != null && check.state === "idle" && (
                      <span className="text-ui tabular-nums text-ink-2">
                        out{" "}
                        <span className="font-head font-bold text-ink">{money(total)}</span>
                      </span>
                    )}
                    {teams.length > 2 && (
                      <Button size="icon" variant="quiet" aria-label={`Remove team ${index + 1}`} title="Remove team" onClick={() => removeTeam(index)}>
                        <X size={13} aria-hidden="true" />
                      </Button>
                    )}
                  </span>
                </div>
                <TradePackage
                  side={index}
                  pkg={pkg}
                  abbr={abbr}
                  roster={roster}
                  active={active}
                  playerIds={playerIds}
                  removeItem={removeItem}
                />
                {validationSlot(check, index, abbr, setInventory)}
              </div>
            </Fragment>
          );
        })}
      </div>
      {resting && <OutcomePreview />}
    </section>
  );
}
