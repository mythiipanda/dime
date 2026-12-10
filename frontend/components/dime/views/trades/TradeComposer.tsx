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
  if (roster?.state !== "ready") return null;
  if (pkg.players.length === 0 && pkg.picks.length === 0) return null;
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
      <div className="px-0.5 pt-1 text-meta leading-snug text-ink-3">
        Evaluating salary matching…
      </div>
    );
  }
  return null;
}

function SwapSidesButton({ onSwapSides, orientation = "responsive" }: { onSwapSides?: () => void; orientation?: "responsive" | "horizontal" }) {
  if (!onSwapSides) return null;
  return (
    <button
      type="button"
      aria-label="Swap teams"
      title="Swap teams"
      onClick={onSwapSides}
      className="grid size-6 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink-3 transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {orientation === "horizontal" ? (
        <ArrowLeftRight className="size-3" strokeWidth={2} aria-hidden="true" />
      ) : (
        <>
          <ArrowLeftRight className="size-3 max-md:hidden" strokeWidth={2} aria-hidden="true" />
          <ArrowUpDown className="size-3 md:hidden" strokeWidth={2} aria-hidden="true" />
        </>
      )}
    </button>
  );
}

const emptyComposerHint = "Click players or picks in a roster, or drag them onto a team";

function rosterMeta(roster: Assets | undefined) {
  return roster?.state === "ready"
    ? `${roster.players.length} ${roster.players.length === 1 ? "player" : "players"} · ${roster.picks.length} ${roster.picks.length === 1 ? "pick" : "picks"}`
    : null;
}

function TeamSelect({ abbr, index, setTeamAt }: { abbr: string; index: number; setTeamAt: (index: number, abbr: string) => void }) {
  return (
    <Select
      id={`trade-team-${index}`}
      value={abbr}
      onValueChange={(value) => setTeamAt(index, value)}
      options={teamOptions}
      aria-label={`Team ${index + 1}`}
      className="h-7 w-fit min-w-0 gap-1 rounded-control border-transparent bg-transparent px-1 py-0 text-body font-semibold text-ink shadow-none hover:bg-hover"
      contentClassName="w-64"
    />
  );
}

type SlimLaneProps = {
  abbr: string;
  index: number;
  active: boolean;
  alignEnd: boolean;
  className?: string;
  rosterMeta: string | null;
  setDragOver: Dispatch<SetStateAction<number | null>>;
  onPackageDrop: (side: number, event: DragEvent) => void;
  setTeamAt: (index: number, abbr: string) => void;
};

function SlimDropLane({ abbr, index, active, alignEnd, className = "", rosterMeta, setDragOver, onPackageDrop, setTeamAt }: SlimLaneProps) {
  const color = teamColor(abbr);
  return (
    <div
      role="group"
      aria-label={`${abbr} outgoing package`}
      className={`flex min-w-0 flex-1 items-center gap-1.5 px-3 py-1 transition-colors ${alignEnd ? "md:justify-end" : ""} ${active ? "bg-accent-tint" : ""} ${className}`}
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
      {color ? (
        <span
          className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
          aria-hidden="true"
        />
      ) : null}
      <TeamSelect abbr={abbr} index={index} setTeamAt={setTeamAt} />
      {rosterMeta ? <span className="hidden shrink-0 text-meta tabular-nums text-ink-3 min-[420px]:inline">{rosterMeta}</span> : null}
      {active ? <span className="truncate text-meta font-semibold text-accent-ink">Release to add</span> : null}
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
  const allEmpty = teams.every((_, index) => {
    const pkg = pkgs[index] ?? emptyPackage();
    return pkg.players.length === 0 && pkg.picks.length === 0;
  });
  if (allEmpty && teams.length === 2) {
    const first = teams[0] ?? "";
    const second = teams[1] ?? "";
    return (
      <section
        aria-label="Trade transaction"
        className="overflow-hidden rounded-card border border-line bg-surface shadow-hairline"
      >
        <div className="flex flex-wrap md:flex-nowrap md:items-stretch">
          <SlimDropLane
            abbr={first}
            index={0}
            active={dragOver === 0}
            alignEnd={false}
            className="order-1 max-md:w-1/2 max-md:flex-none max-md:border-r max-md:border-line-soft"
            rosterMeta={rosterMeta(assets[first])}
            setDragOver={setDragOver}
            onPackageDrop={onPackageDrop}
            setTeamAt={setTeamAt}
          />
          <div className="order-2 flex items-center justify-center gap-2 border-line-soft px-3 py-1.5 max-md:order-3 max-md:w-full max-md:border-t md:border-x">
            <SwapSidesButton onSwapSides={onSwapSides} orientation="horizontal" />
            <span className="text-center text-meta leading-snug text-ink-3">
              {emptyComposerHint}
            </span>
          </div>
          <SlimDropLane
            abbr={second}
            index={1}
            active={dragOver === 1}
            alignEnd
            className="order-3 max-md:order-2 max-md:w-1/2 max-md:flex-none"
            rosterMeta={rosterMeta(assets[second])}
            setDragOver={setDragOver}
            onPackageDrop={onPackageDrop}
            setTeamAt={setTeamAt}
          />
        </div>
      </section>
    );
  }
  return (
    <section
      aria-label="Trade transaction"
      className="overflow-hidden rounded-card border border-line bg-surface shadow-hairline"
    >
      <div className="flex flex-col md:flex-row md:items-stretch">
        {teams.map((abbr, index) => {
          const pkg = pkgs[index] ?? emptyPackage();
          const roster = assets[abbr];
          const total = outgoingTotal(pkg, roster);
          const meta = rosterMeta(roster);
          const color = teamColor(abbr);
          const active = dragOver === index;
          return (
            <Fragment key={`${index}-${abbr}`}>
              {index > 0 && (
                <div className="flex items-center justify-center self-stretch bg-line-soft max-md:h-px md:w-px">
                  <SwapSidesButton onSwapSides={index === 1 && teams.length === 2 ? onSwapSides : undefined} />
                </div>
              )}
              <div
                className={`flex min-w-0 flex-1 flex-col gap-1.5 px-3 py-2.5 transition-colors ${
                  active ? "bg-accent-tint" : ""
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
                  <span className="flex min-w-0 items-center gap-1.5">
                    {color ? (
                      <span
                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                        aria-hidden="true"
                      />
                    ) : null}
                    <TeamSelect abbr={abbr} index={index} setTeamAt={setTeamAt} />
                    {meta ? <span className="hidden shrink-0 text-meta tabular-nums text-ink-3 min-[420px]:inline">{meta}</span> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {total != null && (
                      <span className="text-meta tabular-nums text-ink-2">
                        out{" "}
                        <span className="font-semibold text-ink">{money(total)}</span>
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
      {allEmpty && (
        <div className="border-t border-line-soft px-3 py-1.5 text-center text-meta leading-snug text-ink-3">
          {emptyComposerHint}
        </div>
      )}
    </section>
  );
}
