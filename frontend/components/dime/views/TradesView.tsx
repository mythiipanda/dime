"use client";
import { mintGroupId } from "@/lib/move-groups";
import { writeCapHandoff, navigateToCap } from "@/lib/cap-handoff";

import { useCallback, useEffect, useState } from "react";
import { FolderOpen, Plus } from "lucide-react";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { SyncStatus } from "@/components/ds/SyncStatus";
import PinButton from "../PinButton";
import { AskAction } from "../AskAction";
import type {
  LegTeamRows,
  ManualEntry,
  ScenarioSnapshot,
  TpeRow,
} from "./trades/trade-types";
import {
  emptyPackage,
  TRADE_SEASON,
} from "./trades/trade-utils";
import { parsePickId, pickIdLabel, pickKey } from "./trades/pick-utils";
import { legalVerdict } from "./trades/check-utils";
import {
  useDraftRestore,
  useDraftSync,
  usePlayerIds,
  useSeedHydration,
  useTeamAssets,
  useTradeCheck,
  useTradeConstruction,
} from "./trades/trade-hooks";
import {
  buildAskText,
  buildCapMoves,
  buildPinArtifact,
  buildScenarioArtifact,
  buildTradeContext,
  findSavedScenario,
} from "./trades/trade-artifacts";
import { TradeTeamColumn } from "./trades/TradeTeamColumn";
import { TradeComposer } from "./trades/TradeComposer";
import { TradeFillers } from "./trades/TradeFillers";
import { VerdictBanner } from "./trades/VerdictBanner";

export { parsePickId, pickIdLabel, pickKey };

export function legsLegal(rows: LegTeamRows[]): boolean | null {
  if (rows.length === 0 || rows.some((row) => row.matching_ok == null))
    return null;
  return rows.every((row) => row.matching_ok === true);
}

type TradeSeed = import("@/lib/workbench-navigation").TradeConstructionSeed;

export default function TradesView({
  onAsk,
  seed,
}: {
  onAsk?: (
    text: string,
    context?: import("@/lib/view-context").ViewContext,
  ) => void;
  seed?: TradeSeed | null;
}) {
  const {
    teams,
    setTeams,
    pkgs,
    setPkgs,
    fillers,
    addPlayer,
    addPick,
    removeItem,
    setTeamAt,
    addTeam,
    removeTeam,
    suggestFillers,
  } = useTradeConstruction();
  const { assets, loadAssets } = useTeamAssets(teams);
  const [inventory, setInventory] = useState<TpeRow[]>([]);
  const multi = teams.length > 2;
  const [check, setCheck] = useTradeCheck(pkgs, teams, multi, inventory);
  const [snapshot, setSnapshot] = useState<ScenarioSnapshot | null>(null);
  const [manualEntry, setManualEntry] = useState<ManualEntry | null>(null);
  const [loadNote, setLoadNote] = useState<string | null>(null);
  const [basisNote, setBasisNote] = useState("");
  const playerIds = usePlayerIds(assets);
  const draftSyncState = useDraftSync(teams, pkgs, inventory);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === teams[0]) return;
    url.searchParams.set("team", teams[0]);
    window.history.replaceState(null, "", url);
  }, [teams]);

  useSeedHydration(seed, setTeams, setPkgs, setCheck, setSnapshot, setLoadNote);
  useDraftRestore(seed, setTeams, setPkgs, setBasisNote);

  const onAssetDrag = useCallback((event: React.DragEvent, name: string) => {
    event.dataTransfer.setData("text/plain", name);
  }, []);

  const swapSides = useCallback(() => {
    setTeams((current) => {
      const [first, second, ...rest] = current;
      return first && second ? [second, first, ...rest] : current;
    });
    setPkgs((current) => {
      const [first, second, ...rest] = current;
      return first && second ? [second, first, ...rest] : current;
    });
  }, [setTeams, setPkgs]);

  const onPackageDrop = useCallback(
    (side: number, event: React.DragEvent) => {
    event.preventDefault();
    const name = event.dataTransfer.getData("text/plain");
    if (name.startsWith("pick:")) addPick(side, name.slice(5));
    else if (name) addPlayer(side, name);
    },
    [addPlayer, addPick],
  );

  function loadScenario() {
    const saved = findSavedScenario();
    if (!saved) {
      setLoadNote("No saved trade scenario found on any board");
      return;
    }
    setTeams(saved.teams);
    setPkgs(saved.packages);
    setSnapshot({
      teams: saved.teams.slice(),
      packages: saved.packages,
      season: saved.season,
      verdict: saved.verdict,
    });
    if (saved.tpes) setInventory(saved.tpes);
    setLoadNote(`loaded "${saved.title}" from "${saved.boardTitle}"`);
  }

  function sendToCapSheet(teamIndex: number) {
    const group = mintGroupId();
    const built = buildCapMoves(teams, pkgs, assets, teamIndex, group);
    if (!built) return;
    writeCapHandoff({
      team: built.team,
      season: TRADE_SEASON,
      moves: built.moves,
      source: `${teams.join(" ↔ ")} · ${pkgs.reduce((total, pkg) => total + pkg.players.length, 0)} players in the trade`,
      groups: {
        [group]: {
          partner: built.partners,
          verdict: legalVerdict(check),
          evaluated_at: new Date().toISOString(),
        },
      },
    });
    navigateToCap();
  }

  const currentVerdict = legalVerdict(check);
  const verdictDrift =
    snapshot &&
    snapshot.verdict !== null &&
    currentVerdict !== null &&
    snapshot.verdict !== currentVerdict;

  const [dragOver, setDragOver] = useState<number | null>(null);

  const hasWork = pkgs.some(
    (pkg) => pkg.players.length > 0 || pkg.picks.length > 0,
  );
  const rosterColumns = teams.length === 2
    ? "lg:grid-cols-2"
    : teams.length === 3
      ? "lg:grid-cols-3"
      : "lg:grid-cols-4";

  return (
    <div className="flex min-h-full w-full flex-col bg-material-canvas px-3 py-3 max-lg:flex-none! max-lg:pb-8 sm:px-5 sm:py-5 lg:h-full lg:min-h-0">
      <section className="mx-auto flex w-full max-w-[1180px] flex-1 flex-col overflow-hidden rounded-3xl bg-material-panel shadow-material-panel lg:min-h-0" aria-labelledby="trade-builder-title">
        <header className={`relative flex shrink-0 flex-wrap justify-between gap-x-8 gap-y-4 border-b border-material-line px-5 sm:px-7 lg:px-8 ${hasWork ? "items-center py-3" : "items-end py-5"}`}>
          {hasWork ? (
            <div className="flex min-w-0 items-baseline gap-3">
              <h1 id="trade-builder-title" className="font-head text-title font-bold leading-none tracking-tight text-ink">Trade builder</h1>
              <div className="text-meta leading-none text-ink-3">{TRADE_SEASON}</div>
            </div>
          ) : (
            <div className="min-w-0 max-w-2xl">
              <div className="text-meta leading-none text-ink-3">{TRADE_SEASON}</div>
              <h1 id="trade-builder-title" className="mt-2 max-w-[15ch] font-head text-[clamp(1.9rem,3.4vw,3.35rem)] font-bold leading-[0.98] tracking-tight text-ink">Build a trade with its consequences in view</h1>
              <p className="mt-3 max-w-[36rem] text-body leading-relaxed text-ink-2">Legality, salary matching, payroll change, and roster impact resolve as assets move.</p>
            </div>
          )}
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-1.5 max-sm:absolute max-sm:right-4 max-sm:top-4">
            {hasWork && <SyncStatus state={draftSyncState} className="px-1" />}
            {hasWork && (
              <div className="flex items-center gap-0.5">
                <span title="Pin trade table">
                  <PinButton artifact={buildPinArtifact(teams, pkgs, assets, check, multi)} />
                </span>
                <span title="Pin re-loadable scenario">
                  <PinButton artifact={buildScenarioArtifact(teams, pkgs, check)} />
                </span>
              </div>
            )}
            <OverflowMenu label="Trade builder actions">
              {teams.length < 4 && (
                <OverflowMenuItem onSelect={addTeam}>
                  <Plus size={13} aria-hidden="true" />
                  Add team
                </OverflowMenuItem>
              )}
              <OverflowMenuItem onSelect={loadScenario}>
                <FolderOpen size={13} aria-hidden="true" />
                Load saved
              </OverflowMenuItem>
            </OverflowMenu>
            {pkgs.filter((pkg) => pkg.players.length > 0).length >= 2 && (
              <AskAction
                onAsk={onAsk}
                size="xs"
                label="Ask Dime to grade the trade"
                text={buildAskText(teams, pkgs, check)}
                context={buildTradeContext(teams, pkgs, check)}
              />
            )}
          </div>
        </header>

        {(loadNote || basisNote) && (
          <div className="shrink-0 space-y-1 border-b border-material-line px-5 py-2 sm:px-7 lg:px-8">
            {loadNote && <div className="text-meta text-ink-2">{loadNote}</div>}
            {basisNote && <p className="text-meta leading-[1.45] text-ink-3">{basisNote}</p>}
          </div>
        )}

        <div className="shrink-0 empty:hidden">
          <VerdictBanner
            check={check}
            verdictDrift={verdictDrift}
            snapshot={snapshot}
            currentVerdict={currentVerdict}
          />
          <div className="space-y-1 px-4 py-2 empty:hidden">
            <TradeFillers
              side={0}
              multi={multi}
              check={check}
              fillers={fillers}
              team={teams[0]}
              suggestFillers={suggestFillers}
              addPlayer={addPlayer}
            />
            <TradeFillers
              side={1}
              multi={multi}
              check={check}
              fillers={fillers}
              team={teams[1]}
              suggestFillers={suggestFillers}
              addPlayer={addPlayer}
            />
          </div>
        </div>

        <TradeComposer
          teams={teams}
          pkgs={pkgs}
          assets={assets}
          check={check}
          playerIds={playerIds}
          dragOver={dragOver}
          setDragOver={setDragOver}
          onPackageDrop={onPackageDrop}
          removeItem={removeItem}
          setInventory={setInventory}
          setTeamAt={setTeamAt}
          removeTeam={removeTeam}
          onSwapSides={teams.length === 2 ? swapSides : undefined}
        />

        <div className={`grid min-h-0 flex-1 grid-cols-1 divide-y divide-material-line border-t border-material-line lg:divide-x lg:divide-y-0 ${rosterColumns}`}>
          {teams.map((abbr, index) => (
            <TradeTeamColumn
              key={`${index}-${abbr}`}
              side={index}
              abbr={abbr}
              pkg={pkgs[index] ?? emptyPackage()}
              roster={assets[abbr]}
              inventory={inventory}
              manualEntry={manualEntry}
              checkState={check.state}
              playerIds={playerIds}
              setInventory={setInventory}
              setManualEntry={setManualEntry}
              loadAssets={loadAssets}
              onAssetDrag={onAssetDrag}
              removeItem={removeItem}
              addPlayer={addPlayer}
              addPick={addPick}
              sendToCapSheet={sendToCapSheet}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
