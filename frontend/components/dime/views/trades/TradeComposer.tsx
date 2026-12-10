import type { Dispatch, DragEvent, ReactNode, SetStateAction } from "react";
import { Fragment } from "react";
import { ArrowLeftRight, ArrowUpDown, ChevronDown, X } from "lucide-react";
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

function EvaluationFramework({ check }: { check: CheckState }) {
  const lines = check.capLines;
  const target = lines
    ? [
        `cap ${money(lines.cap / 1_000_000)}`,
        `tax ${money(lines.tax / 1_000_000)}`,
        `apron 1 ${money(lines.apron1 / 1_000_000)}`,
        `apron 2 ${money(lines.apron2 / 1_000_000)}`,
      ].join(" · ")
    : "cap, tax and apron lines";
  const projected = lines && check.capLinesProjected ? " · projected lines" : "";
  return (
    <details className="group border-t border-line-soft">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 px-3 py-1.5 text-meta font-medium text-ink-3 transition-colors duration-100 hover:text-ink-2 [&::-webkit-details-marker]:hidden">
        <ChevronDown
          width={11}
          height={11}
          strokeWidth={2.2}
          aria-hidden="true"
          className="-rotate-90 transition-transform duration-150 group-open:rotate-0"
        />
        Evaluation framework
      </summary>
      <div className="px-3 pb-2 pl-[26px] text-meta leading-snug text-ink-3">
        Above apron 1 matching is dollar-for-dollar; above apron 2 aggregation is disallowed. Payroll context: {target}{projected}.
      </div>
    </details>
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
}: TradeComposerProps) {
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
          const rosterMeta = roster?.state === "ready"
            ? `${roster.players.length} ${roster.players.length === 1 ? "player" : "players"} · ${roster.picks.length} ${roster.picks.length === 1 ? "pick" : "picks"}`
            : null;
          const color = teamColor(abbr);
          const active = dragOver === index;
          return (
            <Fragment key={`${index}-${abbr}`}>
              {index > 0 && (
                <div
                  aria-hidden="true"
                  className="flex items-center justify-center self-stretch bg-line-soft max-md:h-px md:w-px"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line-soft bg-surface text-ink-3">
                    <ArrowLeftRight className="size-3 max-md:hidden" strokeWidth={2} />
                    <ArrowUpDown className="size-3 md:hidden" strokeWidth={2} />
                  </span>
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
                    <Select
                      id={`trade-team-${index}`}
                      value={abbr}
                      onValueChange={(value) => setTeamAt(index, value)}
                      options={teamOptions}
                      aria-label={`Team ${index + 1}`}
                      className="h-7 w-fit min-w-0 gap-1 rounded-control border-transparent bg-transparent px-1 py-0 text-body font-semibold text-ink shadow-none hover:bg-hover"
                      contentClassName="w-64"
                    />
                    {rosterMeta ? <span className="hidden shrink-0 text-meta tabular-nums text-ink-3 min-[420px]:inline">{rosterMeta}</span> : null}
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
      <EvaluationFramework check={check} />
    </section>
  );
}
