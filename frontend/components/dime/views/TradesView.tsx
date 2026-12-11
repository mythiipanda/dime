"use client";
import { mintGroupId } from "@/lib/move-groups";
import { writeCapHandoff, navigateToCap } from "@/lib/cap-handoff";

import { useCallback, useEffect, useState } from "react";
import { FolderOpen, Plus } from "lucide-react";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { SyncStatus } from "@/components/ds/SyncStatus";
import { DataBarScale } from "@/components/ds/DataBar";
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

  let sharedMaxSalary = 0;
  for (const abbr of teams) {
    const roster = assets[abbr];
    if (roster?.state !== "ready") continue;
    for (const player of roster.players)
      if (player.salary > sharedMaxSalary) sharedMaxSalary = player.salary;
  }

  const allEmpty = pkgs.every(
    (pkg) => pkg.players.length === 0 && pkg.picks.length === 0,
  );
  const exampleReady =
    !multi &&
    allEmpty &&
    assets[teams[0]]?.state === "ready" &&
    assets[teams[1]]?.state === "ready";

  const loadExample = () => {
    const rosterA = assets[teams[0]];
    const rosterB = assets[teams[1]];
    if (rosterA?.state !== "ready" || rosterB?.state !== "ready") return;
    const poolA = rosterA.players.slice(1, 9);
    const poolB = rosterB.players.slice(1, 9);
    let best: { a: string; b: string; diff: number } | null = null;
    for (const playerA of poolA) {
      for (const playerB of poolB) {
        const diff = Math.abs(playerA.salary - playerB.salary);
        if (!best || diff < best.diff)
          best = { a: playerA.name, b: playerB.name, diff };
      }
    }
    if (!best) return;
    addPlayer(0, best.a);
    addPlayer(1, best.b);
  };

  const hasWork = pkgs.some(
    (pkg) => pkg.players.length > 0 || pkg.picks.length > 0,
  );
  const showSalaryScale =
    sharedMaxSalary > 0 &&
    teams.some((abbr) => {
      const roster = assets[abbr];
      return roster?.state === "ready" && roster.players.length > 0;
    });

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-3 px-4 py-4 max-md:flex-none! max-md:pb-20">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div>
          <h1 className="ds-page-title font-head">Trade builder</h1>
          <div className="text-meta text-ink-2">
            {TRADE_SEASON}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5">
          {hasWork && <SyncStatus state={draftSyncState} className="px-1" />}
          {exampleReady && (
            <Button
              size="xs"
              variant="secondary"
              onClick={loadExample}
            >
              Try an example trade
            </Button>
          )}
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
      </div>

      {loadNote && <div className="text-meta text-ink-2">{loadNote}</div>}
      {basisNote && (
        <p className="text-meta leading-[1.45] text-ink-3">{basisNote}</p>
      )}

      <VerdictBanner
        check={check}
        verdictDrift={verdictDrift}
        snapshot={snapshot}
        currentVerdict={currentVerdict}
      />
      <div className="space-y-1">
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

      {showSalaryScale && (
        <div data-salary-scale className="flex items-baseline justify-center gap-2">
          <span className="text-meta font-medium text-ink-2">Roster salaries</span>
          <DataBarScale
            domain={[0, sharedMaxSalary]}
            format={(v) => (v === 0 ? "$0" : `$${Math.round(v)}M`)}
            showMidpoint={false}
            className="w-28 shrink-0"
          />
        </div>
      )}
      <div className="flex flex-col gap-3 md:flex-row">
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
            sharedMaxSalary={sharedMaxSalary}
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
    </div>
  );
}
