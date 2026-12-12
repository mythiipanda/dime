import type { Dispatch, DragEvent, ReactNode, SetStateAction } from "react";
import { X } from "lucide-react";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import type {
  Assets,
  CheckState,
  ManualEntry,
  Package,
  TpeRow,
} from "./trade-types";
import { money } from "./trade-utils";
import { payrollReadout } from "./check-utils";
import { RosterAssets } from "./RosterAssets";
import { TradeColumnFooter } from "./TradeColumnFooter";
import { TradePackage } from "./TradePackage";
import { PayrollCard } from "./PayrollCard";
import { LegMatchingCard } from "./LegMatchingCard";

const teamOptions = nbaTeams.map((team) => ({ value: team.abbr, label: team.name }));

type TradeTeamColumnProps = {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
  check: CheckState;
  playerIds: Record<string, number>;
  dragOver: number | null;
  setDragOver: Dispatch<SetStateAction<number | null>>;
  onPackageDrop: (side: number, event: DragEvent) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  inventory: TpeRow[];
  manualEntry: ManualEntry | null;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setManualEntry: Dispatch<SetStateAction<ManualEntry | null>>;
  setTeamAt: (index: number, abbr: string) => void;
  removeTeam: (index: number) => void;
  teamsCount: number;
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  addPlayer: (side: number, name: string) => void;
  addPick: (side: number, id: string) => void;
  sendToCapSheet: (side: number) => void;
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

function TeamSelect({ abbr, index, setTeamAt }: { abbr: string; index: number; setTeamAt: (index: number, abbr: string) => void }) {
  return (
    <Select
      id={`trade-team-${index}`}
      value={abbr}
      onValueChange={(value) => setTeamAt(index, value)}
      options={teamOptions}
      aria-label={`Team ${index + 1}`}
      className="h-9 w-fit min-w-0 max-w-full gap-1.5 rounded-control border-transparent bg-transparent px-1.5 py-0 font-head text-body font-bold text-ink shadow-none transition-colors duration-150 hover:bg-material-panel"
      contentClassName="w-64"
    />
  );
}

function TeamColumnHeader({
  abbr,
  side,
  roster,
  total,
  checkState,
  teamsCount,
  setTeamAt,
  removeTeam,
}: {
  abbr: string;
  side: number;
  roster: Assets | undefined;
  total: number | null;
  checkState: CheckState["state"];
  teamsCount: number;
  setTeamAt: (index: number, abbr: string) => void;
  removeTeam: (index: number) => void;
}) {
  const color = teamColor(abbr);
  const ready = roster?.state === "ready";
  return (
    <div data-team-header className="shrink-0 border-b border-material-line px-4 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: color ?? "var(--line-strong)" }}
            aria-hidden="true"
          />
          <TeamSelect abbr={abbr} index={side} setTeamAt={setTeamAt} />
        </span>
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {total != null && checkState === "idle" && (
            <span className="whitespace-nowrap text-meta tabular-nums text-ink-2">
              out{" "}
              <span className="font-head font-bold text-ink">{money(total)}</span>
            </span>
          )}
          {ready && (
            <span className="flex items-baseline gap-1 whitespace-nowrap text-meta">
              <span className="text-ink-3">Picks</span>
              <span className="font-head font-bold tabular-nums text-ink">{roster.picks.length}</span>
            </span>
          )}
          {teamsCount > 2 && (
            <Button size="icon" variant="quiet" aria-label={`Remove team ${side + 1}`} title="Remove team" onClick={() => removeTeam(side)}>
              <X size={13} aria-hidden="true" />
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}

export function TradeTeamColumn({
  side,
  abbr,
  pkg,
  roster,
  check,
  playerIds,
  dragOver,
  setDragOver,
  onPackageDrop,
  removeItem,
  inventory,
  manualEntry,
  setInventory,
  setManualEntry,
  setTeamAt,
  removeTeam,
  teamsCount,
  loadAssets,
  onAssetDrag,
  addPlayer,
  addPick,
  sendToCapSheet,
}: TradeTeamColumnProps) {
  const tradeActive = pkg.players.length > 0 || pkg.picks.length > 0;
  const active = dragOver === side;
  const total = outgoingTotal(pkg, roster);
  return (
    <div data-team-column={abbr} className="flex h-full min-w-0 flex-1 flex-col bg-material-inset lg:min-h-0">
      <TeamColumnHeader
        abbr={abbr}
        side={side}
        roster={roster}
        total={total}
        checkState={check.state}
        teamsCount={teamsCount}
        setTeamAt={setTeamAt}
        removeTeam={removeTeam}
      />
      <div
        className="shrink-0 px-4 pb-2 pt-1"
        onDragOver={(event) => {
          event.preventDefault();
          if (!active) setDragOver(side);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDragOver(null);
        }}
        onDrop={(event) => {
          setDragOver(null);
          onPackageDrop(side, event);
        }}
      >
        <TradePackage
          side={side}
          pkg={pkg}
          abbr={abbr}
          roster={roster}
          active={active}
          playerIds={playerIds}
          removeItem={removeItem}
        />
        {validationSlot(check, side, abbr, setInventory)}
      </div>
      <RosterAssets
        side={side}
        abbr={abbr}
        pkg={pkg}
        roster={roster}
        playerIds={playerIds}
        loadAssets={loadAssets}
        onAssetDrag={onAssetDrag}
        removeItem={removeItem}
        addPlayer={addPlayer}
        addPick={addPick}
      />
      <TradeColumnFooter
        side={side}
        abbr={abbr}
        inventory={inventory}
        manualEntry={manualEntry}
        tradeActive={tradeActive}
        showCapHandoff={tradeActive || check.state === "ok" || check.state === "ok-legs"}
        setInventory={setInventory}
        setManualEntry={setManualEntry}
        sendToCapSheet={sendToCapSheet}
      />
    </div>
  );
}
