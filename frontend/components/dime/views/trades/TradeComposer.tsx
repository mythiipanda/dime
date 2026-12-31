import type { Dispatch, DragEvent, ReactNode, SetStateAction } from "react";
import { Fragment, useState } from "react";
import type {
  Assets,
  CheckState,
  ManualEntry,
  Package,
  TpeRow,
} from "./trade-types";
import { emptyPackage } from "./trade-utils";
import { payrollReadout } from "./check-utils";
import { TeamColumnHeader } from "./TradeTeamColumn";
import { TradePackage } from "./TradePackage";
import { TeamDraftCapitalControl, TeamDraftCapitalDetails, TeamPayrollFooter, TeamPlayerRows, defaultRosterView, type RosterViewState } from "./RosterAssets";
import { TradeColumnFooter } from "./TradeColumnFooter";
import { PayrollCard } from "./PayrollCard";
import { LegMatchingCard } from "./LegMatchingCard";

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

function MatrixRow({
  teamCount,
  className = "",
  cellClassName = "",
  children,
}: {
  teamCount: number;
  className?: string;
  cellClassName?: string;
  children: (index: number) => ReactNode;
}) {
  return (
    <div className={`flex min-w-full ${className}`}>
      {Array.from({ length: teamCount }, (_, index) => (
        <Fragment key={index}>
          {index > 0 && (
            <div className="w-px shrink-0 self-stretch bg-material-line" aria-hidden="true" />
          )}
          <div className={`min-w-0 flex-1 ${cellClassName}`}>
            {children(index)}
          </div>
        </Fragment>
      ))}
    </div>
  );
}

function validationCell(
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
  return null;
}

function footerVisible(
  side: number,
  abbr: string,
  pkg: Package,
  inventory: TpeRow[],
  manualEntry: ManualEntry | null,
  check: CheckState,
) {
  const tradeActive = pkg.players.length > 0 || pkg.picks.length > 0;
  const entry = manualEntry?.side === side ? manualEntry : null;
  const hasExceptionWorkspace = inventory.some((row) => row.team === abbr) || entry;
  const hasIdleExceptionAction = tradeActive && !inventory.some((row) => row.team === abbr) && !entry;
  const showCapHandoff = tradeActive || check.state === "ok" || check.state === "ok-legs";
  return Boolean(hasExceptionWorkspace || hasIdleExceptionAction || showCapHandoff);
}

function PlayerLedgerRegion({
  teams,
  pkgs,
  assets,
  playerIds,
  rosterViews,
  updateRosterView,
  dropHandlers,
  loadAssets,
  onAssetDrag,
  removeItem,
  addPlayer,
}: {
  teams: string[];
  pkgs: Package[];
  assets: Record<string, Assets | undefined>;
  playerIds: Record<string, number>;
  rosterViews: Record<string, RosterViewState>;
  updateRosterView: (key: string, patch: Partial<RosterViewState>) => void;
  dropHandlers: (side: number) => {
    onDragOver: (event: DragEvent) => void;
    onDragLeave: (event: DragEvent) => void;
    onDrop: (event: DragEvent) => void;
  };
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
}) {
  return (
    <div className="relative flex min-h-0 min-w-full flex-1 flex-col lg:min-h-64">
      <div
        role="region"
        aria-label="Available players comparison"
        tabIndex={0}
        className="min-h-0 min-w-full flex-1 scroll-py-12 overflow-x-hidden overflow-y-auto bg-material-canvas lg:absolute lg:inset-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
        data-player-ledger-scroll
      >
        <div className="flex min-w-full items-stretch">
          {teams.map((abbr, index) => {
            const view = rosterViews[abbr] ?? defaultRosterView;
            return (
              <Fragment key={`${index}-${abbr}`}>
                {index > 0 && (
                  <div className="w-px shrink-0 self-stretch bg-material-line" aria-hidden="true" />
                )}
                <div className="@container min-w-0 flex-1 bg-material-inset" {...dropHandlers(index)}>
                  <TeamPlayerRows
                    side={index}
                    abbr={abbr}
                    pkg={pkgs[index] ?? emptyPackage()}
                    roster={assets[abbr]}
                    playerIds={playerIds}
                    query={view.query}
                    sort={view.sort}
                    loadAssets={loadAssets}
                    onAssetDrag={onAssetDrag}
                    removeItem={removeItem}
                    addPlayer={addPlayer}
                    setQuery={(query) => updateRosterView(abbr, { query })}
                    setSort={(sort) => updateRosterView(abbr, { sort })}
                  />
                </div>
              </Fragment>
            );
          })}
        </div>
        <div data-payroll-footer className="sticky bottom-0 z-10 flex min-w-full items-stretch bg-material-canvas">
          {teams.map((abbr, index) => {
            const view = rosterViews[abbr] ?? defaultRosterView;
            return (
              <Fragment key={`payroll-${index}-${abbr}`}>
                {index > 0 && (
                  <div className="w-px shrink-0 self-stretch bg-material-line" aria-hidden="true" />
                )}
                <div className="@container min-w-0 flex-1 border-b border-material-line bg-material-inset">
                  <TeamPayrollFooter
                    side={index}
                    roster={assets[abbr]}
                    query={view.query}
                    sort={view.sort}
                  />
                </div>
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ComposerFooterCell({
  index,
  abbr,
  pkg,
  check,
  inventory,
  manualEntry,
  setInventory,
  setManualEntry,
  sendToCapSheet,
}: {
  index: number;
  abbr: string;
  pkg: Package;
  check: CheckState;
  inventory: TpeRow[];
  manualEntry: ManualEntry | null;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setManualEntry: Dispatch<SetStateAction<ManualEntry | null>>;
  sendToCapSheet: (side: number) => void;
}) {
  const tradeActive = pkg.players.length > 0 || pkg.picks.length > 0;
  return (
    <TradeColumnFooter
      side={index}
      abbr={abbr}
      inventory={inventory}
      manualEntry={manualEntry}
      tradeActive={tradeActive}
      showCapHandoff={tradeActive || check.state === "ok" || check.state === "ok-legs"}
      setInventory={setInventory}
      setManualEntry={setManualEntry}
      sendToCapSheet={sendToCapSheet}
    />
  );
}

function makeDropHandlers(
  dragOver: number | null,
  setDragOver: Dispatch<SetStateAction<number | null>>,
  onPackageDrop: (side: number, event: DragEvent) => void,
) {
  return (side: number) => ({
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      if (dragOver !== side) setDragOver(side);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null))
        setDragOver(null);
    },
    onDrop: (event: DragEvent) => {
      setDragOver(null);
      onPackageDrop(side, event);
    },
  });
}

function AssetStripCell({
  index,
  teams,
  pkgs,
  assets,
  playerIds,
  dragOver,
  draftCapitalOpen,
  toggleDraftCapital,
  dropHandlers,
  removeItem,
  onAssetDrag,
  addPick,
}: {
  index: number;
  teams: string[];
  pkgs: Package[];
  assets: Record<string, Assets | undefined>;
  playerIds: Record<string, number>;
  dragOver: number | null;
  draftCapitalOpen: boolean;
  toggleDraftCapital: () => void;
  dropHandlers: (side: number) => {
    onDragOver: (event: DragEvent) => void;
    onDragLeave: (event: DragEvent) => void;
    onDrop: (event: DragEvent) => void;
  };
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  addPick: (side: number, id: string) => void;
}) {
  const abbr = teams[index]!;
  const pkg = pkgs[index] ?? emptyPackage();
  const roster = assets[abbr];
  const mirrored = index % 2 === 1;
  const showDraftCapital = roster?.state === "ready" && roster.picks.length > 0;
  const rail = showDraftCapital ? (
    <div className="flex shrink-0 items-start px-2 pt-2">
      <TeamDraftCapitalControl
        abbr={abbr}
        roster={roster}
        open={draftCapitalOpen}
        onToggle={toggleDraftCapital}
      />
    </div>
  ) : null;
  return (
    <div
      data-draft-picks
      role="group"
      aria-label={`${abbr} trade assets`}
      className="flex h-full min-w-0 flex-1"
      {...dropHandlers(index)}
    >
      {mirrored ? null : rail}
      <div className="flex min-w-0 flex-1 flex-col">
        <TradePackage
          side={index}
          pkg={pkg}
          abbr={abbr}
          roster={roster}
          active={dragOver === index}
          playerIds={playerIds}
          removeItem={removeItem}
        />
        {draftCapitalOpen ? (
          <TeamDraftCapitalDetails
            side={index}
            abbr={abbr}
            pkg={pkg}
            roster={roster}
            onAssetDrag={onAssetDrag}
            removeItem={removeItem}
            addPick={addPick}
          />
        ) : null}
      </div>
      {mirrored ? rail : null}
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
  const dropHandlers = makeDropHandlers(dragOver, setDragOver, onPackageDrop);
  const [rosterViews, setRosterViews] = useState<Record<string, RosterViewState>>({});
  const [draftCapitalPreference, setDraftCapitalPreference] = useState<boolean | null>(null);
  const packagesHavePicks = pkgs.some((pkg) => pkg.picks.length > 0);
  const draftCapitalOpen = draftCapitalPreference ?? packagesHavePicks;
  const toggleDraftCapital = () => setDraftCapitalPreference(!draftCapitalOpen);
  const updateRosterView = (key: string, patch: Partial<RosterViewState>) => {
    setRosterViews((current) => ({
      ...current,
      [key]: { ...(current[key] ?? defaultRosterView), ...patch },
    }));
  };
  const validationCells = teams.map((abbr, index) =>
    validationCell(check, index, abbr, setInventory),
  );
  const showValidation = validationCells.some((cell) => cell != null);
  const showFooters = teams.some((abbr, index) =>
    footerVisible(index, abbr, pkgs[index] ?? emptyPackage(), inventory, manualEntry, check),
  );
  return (
    <section aria-label="Trade transaction" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
        <div className="flex min-h-0 flex-1 flex-col" style={{ minWidth: `calc(${teams.length * 20}rem + ${teams.length - 1}px)` }}>
          <MatrixRow teamCount={teams.length} className="shrink-0 border-b border-material-line bg-material-inset">
            {(index) => (
              <TeamColumnHeader
                abbr={teams[index]!}
                side={index}
                teamsCount={teams.length}
                taken={teams}
                setTeamAt={setTeamAt}
                removeTeam={removeTeam}
              />
            )}
          </MatrixRow>

          <MatrixRow teamCount={teams.length} className="shrink-0 border-b border-material-line bg-material-panel" cellClassName="flex">
            {(index) => (
              <AssetStripCell
                index={index}
                teams={teams}
                pkgs={pkgs}
                assets={assets}
                playerIds={playerIds}
                dragOver={dragOver}
                draftCapitalOpen={draftCapitalOpen}
                toggleDraftCapital={toggleDraftCapital}
                dropHandlers={dropHandlers}
                removeItem={removeItem}
                onAssetDrag={onAssetDrag}
                addPick={addPick}
              />
            )}
          </MatrixRow>

          {showValidation && (
            <MatrixRow teamCount={teams.length} className="shrink-0 border-b border-material-line bg-material-panel">
              {(index) => validationCells[index]}
            </MatrixRow>
          )}

          <PlayerLedgerRegion
            teams={teams}
            pkgs={pkgs}
            assets={assets}
            playerIds={playerIds}
            rosterViews={rosterViews}
            updateRosterView={updateRosterView}
            dropHandlers={dropHandlers}
            loadAssets={loadAssets}
            onAssetDrag={onAssetDrag}
            removeItem={removeItem}
            addPlayer={addPlayer}
          />

          {showFooters && (
            <MatrixRow teamCount={teams.length} className="shrink-0 bg-material-inset">
              {(index) => (
                <ComposerFooterCell
                  index={index}
                  abbr={teams[index]!}
                  pkg={pkgs[index] ?? emptyPackage()}
                  check={check}
                  inventory={inventory}
                  manualEntry={manualEntry}
                  setInventory={setInventory}
                  setManualEntry={setManualEntry}
                  sendToCapSheet={sendToCapSheet}
                />
              )}
            </MatrixRow>
          )}
        </div>
      </div>
    </section>
  );
}
