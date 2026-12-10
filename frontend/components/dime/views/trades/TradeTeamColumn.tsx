import type { Dispatch, DragEvent, SetStateAction } from "react";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
import { Select } from "@/components/ds/Select";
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

const teamOptions = nbaTeams.map((team) => ({ value: team.abbr, label: team.name }));

type TradeTeamColumnProps = {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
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
  const rosterMeta = roster?.state === "ready"
    ? `${roster.players.length} ${roster.players.length === 1 ? "player" : "players"} · ${roster.picks.length} ${roster.picks.length === 1 ? "pick" : "picks"}`
    : null;
  return (
    <div className="flex-1 min-w-0 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {teamColor(abbr) ? <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: teamColor(abbr) ?? undefined }} aria-hidden="true" /> : null}
          <Select
            id={`trade-team-${side}`}
            value={abbr}
            onValueChange={(value) => setTeamAt(side, value)}
            options={teamOptions}
            aria-label={`Team ${side + 1}`}
            className="h-7 w-fit min-w-0 gap-1 rounded-control border-transparent bg-transparent px-1 py-0 text-ui font-semibold text-ink shadow-none hover:bg-hover"
            contentClassName="w-56"
          />
          {rosterMeta ? <span className="shrink-0 text-meta tabular-nums text-ink-3">{rosterMeta}</span> : null}
        </span>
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
