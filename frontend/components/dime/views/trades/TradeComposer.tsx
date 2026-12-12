import type { Dispatch, DragEvent, SetStateAction } from "react";
import { Fragment } from "react";
import type {
  Assets,
  CheckState,
  ManualEntry,
  Package,
  TpeRow,
} from "./trade-types";
import { emptyPackage } from "./trade-utils";
import { TradeTeamColumn } from "./TradeTeamColumn";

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
  inventory: TpeRow[];
  manualEntry: ManualEntry | null;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setManualEntry: Dispatch<SetStateAction<ManualEntry | null>>;
  setTeamAt: (index: number, abbr: string) => void;
  removeTeam: (index: number) => void;
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  addPlayer: (side: number, name: string) => void;
  addPick: (side: number, id: string) => void;
  sendToCapSheet: (side: number) => void;
};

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
  inventory,
  manualEntry,
  setInventory,
  setManualEntry,
  setTeamAt,
  removeTeam,
  loadAssets,
  onAssetDrag,
  addPlayer,
  addPick,
  sendToCapSheet,
}: TradeComposerProps) {
  const resting = pkgs.every((pkg) => pkg.players.length === 0 && pkg.picks.length === 0) && check.state === "idle";
  return (
    <section aria-label="Trade transaction" className="flex min-h-0 flex-1 flex-col">
      {resting && (
        <div className="shrink-0 border-b border-material-line px-5 py-2 text-meta leading-snug text-ink-2">
          Select players or picks in a roster, or drag them into a team column.
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {teams.map((abbr, index) => {
          const pkg = pkgs[index] ?? emptyPackage();
          return (
            <Fragment key={`${index}-${abbr}`}>
              {index > 0 && (
                <div className="shrink-0 self-stretch bg-material-line max-lg:h-px lg:w-px" aria-hidden="true" />
              )}
              <TradeTeamColumn
                side={index}
                abbr={abbr}
                pkg={pkg}
                roster={assets[abbr]}
                check={check}
                playerIds={playerIds}
                dragOver={dragOver}
                setDragOver={setDragOver}
                onPackageDrop={onPackageDrop}
                removeItem={removeItem}
                inventory={inventory}
                manualEntry={manualEntry}
                setInventory={setInventory}
                setManualEntry={setManualEntry}
                setTeamAt={setTeamAt}
                removeTeam={removeTeam}
                teamsCount={teams.length}
                loadAssets={loadAssets}
                onAssetDrag={onAssetDrag}
                addPlayer={addPlayer}
                addPick={addPick}
                sendToCapSheet={sendToCapSheet}
              />
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}
