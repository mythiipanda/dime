import type { Dispatch, DragEvent, SetStateAction } from "react";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
import type {
  Assets,
  CheckState,
  ManualEntry,
  Package,
  TpeRow,
} from "./trade-types";
import { tapFeedback } from "./trade-utils";
import { RosterAssets } from "./RosterAssets";
import { TradeColumnFooter } from "./TradeColumnFooter";

type TradeTeamColumnProps = {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
  multi: boolean;
  teamCount: number;
  inventory: TpeRow[];
  manualEntry: ManualEntry | null;
  checkState: CheckState["state"];
  sharedMaxSalary: number;
  playerIds: Record<string, number>;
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
  pkg,
  roster,
  multi,
  teamCount,
  inventory,
  manualEntry,
  checkState,
  sharedMaxSalary,
  playerIds,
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
  const tradeActive = pkg.players.length > 0 || pkg.picks.length > 0;
  return (
    <div className="flex-1 min-w-0 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <label
          className="flex shrink-0 items-center gap-1.5 text-meta tracking-wider text-ink-3"
          htmlFor={`trade-team-${side}`}
        >
          {teamColor(abbr) ? <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: teamColor(abbr) ?? undefined }} aria-hidden="true" /> : null}
          {multi ? `${abbr} inventory` : `team ${side === 0 ? "a" : "b"} inventory`}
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
        tradeActive={tradeActive}
        showCapHandoff={tradeActive || checkState === "ok" || checkState === "ok-legs"}
        setInventory={setInventory}
        setManualEntry={setManualEntry}
        sendToCapSheet={sendToCapSheet}
      />
    </div>
  );
}
