"use client";
import { mintGroupId } from "@/lib/move-groups";
import { writeCapHandoff, navigateToCap } from "@/lib/cap-handoff";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowsLeftRightIcon, FolderOpenIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { SyncStatus } from "@/components/ds/SyncStatus";
import PinButton from "../PinButton";
import { sendToAsk } from "@/lib/ask-handoff";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { boundedViewContext } from "@/lib/view-context";
import { tradeDraftScope } from "@/lib/trade-draft";
import { initialTeamParam } from "@/lib/open-in-view";
import type {
  ManualEntry,
  ScenarioSnapshot,
  TpeRow,
} from "./trades/trade-types";
import { TRADE_SEASON } from "./trades/trade-utils";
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
import { TradeComposer } from "./trades/TradeComposer";
import { TradeDecision } from "./trades/TradeDecision";
import type { TradeDraft } from "./trades/trade-decision";
import { readTradeSession, writeTradeSession } from "./trades/trade-session";
import { TradeFillers } from "./trades/TradeFillers";
import { VerdictBanner } from "./trades/VerdictBanner";

export { parsePickId, pickIdLabel, pickKey };

type TradeSeed = import("@/lib/workbench-navigation").TradeConstructionSeed;

export default function TradesView({
  seed,
  projectId,
}: {
  seed?: TradeSeed | null;
  projectId?: string | null;
}) {
  const [scope] = useState(() => tradeDraftScope(projectId));
  const [requestedTeam] = useState(initialTeamParam);
  const [session] = useState(() => seed?.legs.length ? null : readTradeSession(scope, requestedTeam));
  const [season, setSeason] = useState(seed?.season ?? session?.current.season ?? TRADE_SEASON);
  const {
    teams,
    setTeams,
    pkgs,
    setPkgs,
    fillers,
    setFillers,
    addPlayer,
    addPick,
    removeItem,
    setTeamAt,
    addTeam,
    removeTeam,
    suggestFillers,
  } = useTradeConstruction(season, session?.current);
  const { assets, loadAssets } = useTeamAssets(teams, season);
  const [inventory, setInventory] = useState<TpeRow[]>(session?.current.inventory ?? []);
  const multi = teams.length > 2;
  const draft = useMemo(() => ({ teams, pkgs, season, inventory }), [teams, pkgs, season, inventory]);
  const [check, setCheck, useLegs] = useTradeCheck(draft);
  const [snapshot, setSnapshot] = useState<ScenarioSnapshot | null>(null);
  const [manualEntry, setManualEntry] = useState<ManualEntry | null>(null);
  const [loadNote, setLoadNote] = useState<string | null>(null);
  const [basisNote, setBasisNote] = useState("");
  const playerIds = usePlayerIds(assets);

  useEffect(() => {
    if (scope === null) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === teams[0]) return;
    url.searchParams.set("team", teams[0]);
    window.history.replaceState(null, "", url);
  }, [scope, teams]);

  useSeedHydration(seed, setTeams, setPkgs, setSeason, setInventory, setCheck, setSnapshot, setLoadNote);
  const restored = useDraftRestore(session ? null : scope, requestedTeam, seed, setTeams, setPkgs, setBasisNote, setSeason, setInventory);
  const { draftSyncState, flushDraft } = useDraftSync(scope, draft, restored);
  useEffect(() => {
    if (seed?.legs.length) writeTradeSession(scope, null);
  }, [scope, seed]);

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
    if (!name) return;
    const abbr = teams[side];
    const roster = abbr ? assets[abbr] : undefined;
    if (roster?.state === "ready") {
      if (name.startsWith("pick:")) {
        const id = name.slice(5);
        if (!roster.picks.some((pick) => pickKey(pick) === id)) {
          setLoadNote(`That pick isn't in the ${abbr} inventory — assets can only leave from their own team`);
          return;
        }
      } else if (!roster.players.some((player) => player.name === name)) {
        setLoadNote(`${name} isn't on the ${abbr} roster — players can only be added to their own team's package`);
        return;
      }
    }
    if (name.startsWith("pick:")) addPick(side, name.slice(5));
    else addPlayer(side, name);
    },
    [addPlayer, addPick, assets, teams],
  );

  function restoreTrade(draft: TradeDraft, verdict: boolean | null) {
    setTeams(draft.teams.slice());
    setPkgs(draft.pkgs);
    setSeason(draft.season);
    setInventory(draft.inventory);
    setCheck({ state: "idle" });
    setFillers({ state: "idle" });
    setManualEntry(null);
    setLoadNote(null);
    setBasisNote("");
    setSnapshot({ teams: draft.teams, packages: draft.pkgs, season: draft.season, verdict });
  }

  function loadScenario() {
    const saved = findSavedScenario();
    if (!saved) {
      setLoadNote("No saved trade scenarios on your boards");
      return;
    }
    restoreTrade({ teams: saved.teams, pkgs: saved.packages, season: saved.season, inventory: saved.tpes ?? [] }, saved.verdict);
    setLoadNote(`Loaded “${saved.title}” from “${saved.boardTitle}”`);
  }

  function sendToCapSheet(teamIndex: number) {
    const group = mintGroupId();
    const built = buildCapMoves(teams, pkgs, assets, teamIndex, group);
    if (!built) return;
    const transferred = writeCapHandoff({
      team: built.team,
      season,
      moves: built.moves,
      source: `${teams.join(" ↔ ")}, ${pkgs.reduce((total, pkg) => total + pkg.players.length, 0)} players in the trade`,
      groups: {
        [group]: {
          partner: built.partners,
          verdict: legalVerdict(check),
          evaluated_at: new Date().toISOString(),
        },
      },
    });
    if (!transferred) {
      setLoadNote("Could not open this trade in Cap. Check that this tab can store data and try again.");
      return;
    }
    flushDraft();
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
  const tradeContext = boundedViewContext(buildTradeContext(teams, pkgs, check, season, inventory));
  useToolSelection(tradeContext);
  return (
    <div className="flex min-h-full w-full flex-col px-3 py-3 max-lg:flex-none! max-lg:pb-8 sm:px-4 sm:py-4 lg:h-full lg:min-h-0">
      <section className="mx-auto flex w-full max-w-[1180px] flex-1 flex-col overflow-hidden rounded-card border border-line bg-page lg:min-h-0" aria-labelledby="trade-builder-title">
        <header className="relative flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-line px-3 py-3 sm:px-4 lg:px-6">
          <div className="flex min-w-0 flex-col gap-x-3 gap-y-1 sm:flex-row sm:items-baseline">
            <h1 id="trade-builder-title" className="font-head text-xl leading-tight font-medium tracking-tight text-ink sm:text-title">Trade builder</h1>
            <div className="text-meta leading-none text-ink-3">{season}</div>
          </div>
          <div className="flex max-w-full flex-wrap items-center justify-end gap-y-1 sm:gap-x-2">
            {draftSyncState === "save-failed" ? <span role="alert" className="inline-flex items-center gap-1 text-meta text-red">
              Save failed <Button variant="quiet" size="sm" onClick={() => void flushDraft()}>Retry</Button>
            </span> : hasWork && <SyncStatus state={draftSyncState} label={draftSyncState === "synced" ? "Saved" : "Saving…"} className="px-1" />}
            {teams.length === 2 && (
              <Button
                variant="quiet"
                size="xs"
                onClick={swapSides}
                title="Swap teams"
                aria-label="Swap teams"
                className="max-sm:w-8 max-sm:px-0 any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11"
              >
                <ArrowsLeftRightIcon size={20} aria-hidden="true" />
                <span className="max-sm:sr-only">Swap teams</span>
              </Button>
            )}
            {teams.length < 4 && (
              <Button
                variant="quiet"
                size="xs"
                onClick={addTeam}
                title="Add team"
                aria-label="Add team"
                className="max-sm:w-8 max-sm:px-0 any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11"
              >
                <PlusIcon size={20} aria-hidden="true" />
                <span className="max-sm:sr-only">Add team</span>
              </Button>
            )}
            <OverflowMenu label="Trade builder actions" size="icon">
              {hasWork && <>
                <PinButton label="Pin trade table" artifact={buildPinArtifact(teams, pkgs, assets, check, useLegs, season, inventory)} />
                <PinButton label="Pin editable scenario" artifact={buildScenarioArtifact(teams, pkgs, check, season, inventory)} />
              </>}
              <OverflowMenuItem onSelect={loadScenario}>
                <FolderOpenIcon size={16} aria-hidden="true" />
                Load saved
              </OverflowMenuItem>
            </OverflowMenu>
            {pkgs.filter((pkg) => pkg.players.length || pkg.picks.length).length >= 2 && (
              <Button
                variant="secondary"
                size="xs"
                data-testid="send-to-ask"
                title="Stage this trade as an editable question in your Ask chat"
                onClick={() =>
                  sendToAsk({
                    text: buildAskText(teams, pkgs, check, season, inventory),
                    source: "trade builder",
                    context: tradeContext,
                  })
                }
              >
                Send to Ask
              </Button>
            )}
          </div>
        </header>

        <TradeDecision
          scope={scope}
          session={session}
          draft={draft}
          assets={assets}
          check={check}
          onEdit={trade => restoreTrade(trade.draft, trade.verdict)}
        />

        {(loadNote || basisNote) && (
          <div className="shrink-0 space-y-1 border-b border-material-line px-4 py-2 sm:px-6 lg:px-8">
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
          inventory={inventory}
          manualEntry={manualEntry}
          setInventory={setInventory}
          setManualEntry={setManualEntry}
          setTeamAt={setTeamAt}
          removeTeam={removeTeam}
          loadAssets={loadAssets}
          onAssetDrag={onAssetDrag}
          addPlayer={addPlayer}
          addPick={addPick}
          sendToCapSheet={sendToCapSheet}
        />
      </section>
    </div>
  );
}
