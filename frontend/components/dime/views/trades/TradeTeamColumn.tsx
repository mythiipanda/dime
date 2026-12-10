import type { Dispatch, DragEvent, SetStateAction } from "react";
import type {
  Assets,
  CheckState,
  ManualEntry,
  Package,
  TpeRow,
} from "./trade-types";
import { RosterAssets } from "./RosterAssets";
import { TradeColumnFooter } from "./TradeColumnFooter";

type TradeTeamColumnProps = {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
  inventory: TpeRow[];
  manualEntry: ManualEntry | null;
  checkState: CheckState["state"];
  sharedMaxSalary: number;
  playerIds: Record<string, number>;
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
  inventory,
  manualEntry,
  checkState,
  sharedMaxSalary,
  playerIds,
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
