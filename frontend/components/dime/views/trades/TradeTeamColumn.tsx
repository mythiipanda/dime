import type { Dispatch, DragEvent, SetStateAction } from "react";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
import type {
  Assets,
  CheckState,
  LegTeamRows,
  ManualEntry,
  Package,
  PayrollReadout,
  TpeRow,
} from "./trade-types";
import { tapFeedback } from "./trade-utils";
import { TradePackage } from "./TradePackage";
import { PayrollCard } from "./PayrollCard";
import { LegMatchingCard } from "./LegMatchingCard";
import { RosterAssets } from "./RosterAssets";
import { TradeColumnFooter } from "./TradeColumnFooter";

type TradeTeamColumnProps = {
  side: number;
  abbr: string;
  nextAbbr: string;
  pkg: Package;
  roster: Assets | undefined;
  payroll: PayrollReadout | null;
  leg: LegTeamRows | null;
  multi: boolean;
  teamCount: number;
  inventory: TpeRow[];
  manualEntry: ManualEntry | null;
  checkState: CheckState["state"];
  sharedMaxSalary: number;
  playerIds: Record<string, number>;
  dragOver: number | null;
  setDragOver: Dispatch<SetStateAction<number | null>>;
  onPackageDrop: (side: number, event: DragEvent) => void;
  setTeamAt: (index: number, abbr: string) => void;
  removeTeam: (index: number) => void;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setManualEntry: Dispatch<SetStateAction<ManualEntry | null>>;
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
  addPick: (side: number, id: string) => void;
  sendToCapSheet: (side: number) => void;
};

export function TradeTeamColumn({
  side,
  abbr,
  nextAbbr,
  pkg,
  roster,
  payroll,
  leg,
  multi,
  teamCount,
  inventory,
  manualEntry,
  checkState,
  sharedMaxSalary,
  playerIds,
  dragOver,
  setDragOver,
  onPackageDrop,
  setTeamAt,
  removeTeam,
  setInventory,
  setManualEntry,
  loadAssets,
  onAssetDrag,
  removeItem,
  addPlayer,
  addPick,
  sendToCapSheet,
}: TradeTeamColumnProps) {
  const route = `${abbr} → ${nextAbbr}`;
  const label = multi ? route : `Team ${side === 0 ? "A" : "B"} sends`;
  const packageLabel = multi ? route : `Team ${side === 0 ? "A" : "B"}`;
  return (
    <div className="flex-1 min-w-0 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <label
          className="flex shrink-0 items-center gap-1.5 font-head text-[14px] font-semibold tracking-[-0.01em] text-ink"
          htmlFor={`trade-team-${side}`}
        >
          {teamColor(abbr) ? <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: teamColor(abbr) ?? undefined }} aria-hidden="true" /> : null}
          {label}
        </label>
        <div className="flex items-center gap-1">
          <select
            id={`trade-team-${side}`}
            value={abbr}
            onChange={(event) => setTeamAt(side, event.target.value)}
            className="h-7 max-w-full touch-manipulation rounded-full border border-line bg-surface px-2.5 text-meta text-ink max-md:text-base [-webkit-tap-highlight-color:transparent]"
            aria-label={`Team ${side + 1}`}
          >
            {nbaTeams.map((team) => (
              <option key={team.abbr} value={team.abbr}>
                {team.abbr} · {team.name}
              </option>
            ))}
          </select>
          {teamCount > 2 && (
            <button
              className={`h-7 rounded-full border border-line px-2.5 text-meta text-ink-3 hover:bg-hover ${tapFeedback}`}
              onClick={() => removeTeam(side)}
              title="Remove team"
            >
              ×
            </button>
          )}
        </div>
      </div>
      <TradePackage
        side={side}
        pkg={pkg}
        abbr={abbr}
        sideLabel={packageLabel}
        roster={roster}
        active={dragOver === side}
        playerIds={playerIds}
        removeItem={removeItem}
        setDragOver={setDragOver}
        onPackageDrop={onPackageDrop}
      />
      {payroll && (
        <PayrollCard abbr={abbr} payroll={payroll} setInventory={setInventory} />
      )}
      {leg && (
        <LegMatchingCard abbr={abbr} leg={leg} setInventory={setInventory} />
      )}
      <RosterAssets
        side={side}
        abbr={abbr}
        pkg={pkg}
        roster={roster}
        sharedMaxSalary={sharedMaxSalary}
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
        showCapHandoff={Boolean(leg) || checkState === "ok"}
        setInventory={setInventory}
        setManualEntry={setManualEntry}
        sendToCapSheet={sendToCapSheet}
      />
    </div>
  );
}
