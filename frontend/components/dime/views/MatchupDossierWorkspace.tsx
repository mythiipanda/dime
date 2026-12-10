"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { DataState } from "@/components/ds/DataState";
import { Select } from "@/components/ds/Select";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { AskAction } from "@/components/dime/AskAction";
import { MatchupDossierSections } from "./MatchupDossierSections";
import { NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import { buildMatchupExport, createMatchupDossier, isMatchupDossierPayload, listMatchupDossiers, loadMatchupDossier, pinMatchupDossierShare, saveMatchupDossier, type MatchupDossierData, type MatchupDossierPayload } from "@/lib/matchup-dossier";
import { fetchOwnedObject, readTokenFor, shareLink, type ObjectMetadata } from "@/lib/objects-client";
import { exportDocumentHtml, exportDocumentMarkdown } from "@/lib/export-document";
import type { ViewContext } from "@/lib/view-context";

const SEASONS = ["2025-26", "2024-25"];
const TEAM_OPTIONS = NBA_TEAM_ABBRS.map(team => ({ value: team, label: team }));
const compactSelectClass = "h-7 w-auto min-w-[76px] gap-1 rounded-control px-2 text-meta text-ink-2 shadow-none";

type DossierMode = "prep" | "live" | "postgame";
type WorkspaceMode = DossierMode | "compare";

type SelectedGameContext = {
  date: string;
  awayAbbr: string;
  homeAbbr: string;
  awayScore: number | null;
  homeScore: number | null;
};

function dossierTitle(payload: MatchupDossierPayload) {
  return `${payload.team_a} vs ${payload.team_b} matchup dossier`;
}

function modeHeading(mode: WorkspaceMode) {
  if (mode === "postgame") return "Postgame decision dossier";
  if (mode === "live") return "Live game dossier";
  if (mode === "compare") return "Season matchup comparison";
  return "Game-prep dossier";
}

function askLabel(mode: WorkspaceMode) {
  if (mode === "postgame") return "Ask Dime for a decision brief";
  if (mode === "live") return "Ask Dime for a live brief";
  if (mode === "compare") return "Ask Dime for a matchup brief";
  return "Ask Dime for a game-prep brief";
}

function gameDateLabel(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

function seasonOptions(season: string) {
  return [...new Set([season, ...SEASONS])].map(value => ({ value, label: value }));
}

function setObjectParam(objectId: string | null) {
  const url = new URL(window.location.href);
  if (objectId) url.searchParams.set("md", objectId);
  else url.searchParams.delete("md");
  window.history.replaceState({}, "", url);
}

function initialObjectParam() {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("md");
}

function useDossierState(initialTeamA: string, initialTeamB: string, initialSeason: string) {
  const [payload, setPayload] = useState<MatchupDossierPayload>({ team_a: initialTeamA, team_b: initialTeamB, season: initialSeason });
  const [objectId, setObjectId] = useState<string | null>(() => initialObjectParam());
  const [objectTitle, setObjectTitle] = useState("");
  const [savedObjects, setSavedObjects] = useState<ObjectMetadata[]>([]);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [shareState, setShareState] = useState<"idle" | "working" | "ready" | "error">("idle");
  const [shareUrl, setShareUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [customized, setCustomized] = useState(() => objectId !== null);
  const objectRequest = useRef(0);
  const validPair = payload.team_a !== payload.team_b;

  useEffect(() => {
    let cancelled = false;
    listMatchupDossiers().then(objects => {
      if (!cancelled) setSavedObjects(objects.slice(0, 6));
    });
    return () => { cancelled = true; };
  }, [saveState]);

  useEffect(() => {
    if (!objectId) return;
    const request = ++objectRequest.current;
    fetchOwnedObject(objectId).then(object => {
      if (request !== objectRequest.current || !object) return;
      const nextPayload = object.payload;
      if (object.kind === "matchup_dossier" && isMatchupDossierPayload(nextPayload)) {
        setPayload(current => current.team_a === nextPayload.team_a && current.team_b === nextPayload.team_b && current.season === nextPayload.season ? current : nextPayload);
        setObjectTitle(object.title);
        setDirty(false);
        setCustomized(true);
      }
    });
  }, [objectId]);

  function updatePayload(patch: Partial<MatchupDossierPayload>) {
    setPayload(current => ({ ...current, ...patch }));
    setCustomized(true);
    setDirty(true);
    setShareState("idle");
    setShareUrl("");
  }

  function openSaved(id: string) {
    setObjectId(id);
    setCustomized(true);
    setObjectParam(id);
    setShareState("idle");
    setShareUrl("");
  }

  function resetPayload(nextPayload: MatchupDossierPayload) {
    objectRequest.current += 1;
    setPayload(current => current.team_a === nextPayload.team_a && current.team_b === nextPayload.team_b && current.season === nextPayload.season ? current : nextPayload);
    setObjectId(null);
    setObjectTitle("");
    setDirty(false);
    setCustomized(false);
    setShareState("idle");
    setShareUrl("");
    setObjectParam(null);
  }

  return {
    payload, objectId, objectTitle, savedObjects, saveState, shareState, shareUrl, copied, dirty, customized, validPair,
    setObjectId, setObjectTitle, setSaveState, setShareState, setShareUrl, setCopied, setDirty, updatePayload, openSaved, resetPayload,
  };
}

function useDossierData(payload: MatchupDossierPayload, validPair: boolean) {
  const [data, setData] = useState<MatchupDossierData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!validPair) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadMatchupDossier(payload).then(result => {
      if (cancelled) return;
      setData(result);
      setLoading(false);
      if (!result.teamA.scout && !result.teamB.scout) setError(result.teamA.scoutError ?? result.teamB.scoutError ?? "No season-long evidence was returned for this matchup.");
    }).catch(reason => {
      if (cancelled) return;
      setData(null);
      setLoading(false);
      setError(reason instanceof Error ? reason.message : "The matchup could not be loaded.");
    });
    return () => { cancelled = true; };
  }, [payload, validPair]);

  return { data, loading, error };
}

function useDossierActions(workspace: ReturnType<typeof useDossierState>, data: MatchupDossierData | null) {
  const { payload, objectId, objectTitle, dirty } = workspace;

  async function persist() {
    const title = objectTitle || dossierTitle(payload);
    workspace.setSaveState("saving");
    try {
      if (objectId) {
        const updated = await saveMatchupDossier(objectId, title, payload);
        if (!updated) throw new Error("save failed");
      } else {
        const minted = await createMatchupDossier(title, payload);
        workspace.setObjectId(minted.object_id);
        setObjectParam(minted.object_id);
      }
      workspace.setObjectTitle(title);
      workspace.setDirty(false);
      workspace.setSaveState("saved");
    } catch {
      workspace.setSaveState("error");
    }
  }

  async function share() {
    workspace.setShareState("working");
    try {
      let id = objectId;
      if (!id || dirty) {
        const title = objectTitle || dossierTitle(payload);
        if (id) {
          const updated = await saveMatchupDossier(id, title, payload);
          if (!updated) throw new Error("save failed");
        } else {
          const minted = await createMatchupDossier(title, payload);
          id = minted.object_id;
          workspace.setObjectId(id);
          setObjectParam(id);
        }
        workspace.setObjectTitle(title);
        workspace.setDirty(false);
      }
      if (!id) throw new Error("save failed");
      const pinned = await pinMatchupDossierShare(id);
      if (!pinned) throw new Error("pin failed");
      const token = readTokenFor(id);
      if (!token) throw new Error("share token unavailable");
      workspace.setShareUrl(shareLink(token));
      workspace.setShareState("ready");
      workspace.setSaveState("saved");
    } catch {
      workspace.setShareState("error");
    }
  }

  function exportPrint() {
    if (!data) return;
    const win = window.open("", "_blank");
    if (!win) return;
    win.document.write(exportDocumentHtml(buildMatchupExport(objectTitle || dossierTitle(payload), payload, data)));
    win.document.close();
    win.print();
  }

  function exportMarkdown() {
    if (!data) return;
    const doc = buildMatchupExport(objectTitle || dossierTitle(payload), payload, data);
    const url = URL.createObjectURL(new Blob([exportDocumentMarkdown(doc)], { type: "text/markdown;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${payload.team_a}-${payload.team_b}-matchup-dossier.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return { persist, share, exportPrint, exportMarkdown };
}

function WorkspaceHeader({ payload, mode, selectedGame, loading, dirty, objectId, validPair, hasData, saveState, shareState, updatePayload, resetToGame, onAsk, askText, askContext, persist, share, exportPrint, exportMarkdown }: {
  payload: MatchupDossierPayload;
  mode: WorkspaceMode;
  selectedGame?: SelectedGameContext;
  loading: boolean;
  dirty: boolean;
  objectId: string | null;
  validPair: boolean;
  hasData: boolean;
  saveState: "idle" | "saving" | "saved" | "error";
  shareState: "idle" | "working" | "ready" | "error";
  updatePayload: (patch: Partial<MatchupDossierPayload>) => void;
  resetToGame: () => void;
  onAsk?: (text: string, context?: ViewContext) => void;
  askText: string;
  askContext: ViewContext | undefined;
  persist: () => void;
  share: () => void;
  exportPrint: () => void;
  exportMarkdown: () => void;
}) {
  const matchesSelected = !!selectedGame && payload.team_a === selectedGame.awayAbbr && payload.team_b === selectedGame.homeAbbr;
  const finalScore = mode === "postgame" && matchesSelected && selectedGame?.awayScore != null && selectedGame.homeScore != null
    ? `Final ${selectedGame.awayScore}–${selectedGame.homeScore} on ${gameDateLabel(selectedGame.date)}`
    : null;
  const gameDate = mode !== "compare" && matchesSelected && selectedGame?.date && !finalScore ? gameDateLabel(selectedGame.date) : null;
  return (
    <div className="border-b border-line pb-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 id="matchup-dossier-heading" className="font-head text-xl font-bold leading-tight tracking-tight text-ink">{modeHeading(mode)}</h2>
          <p className="mt-1.5 text-ui leading-snug text-ink-2">
            <span className="font-bold text-ink">{payload.team_a}</span>
            <span className="text-ink-3"> vs </span>
            <span className="font-bold text-ink">{payload.team_b}</span>
            <span className="text-meta text-ink-3"> · {payload.season} season-long context{finalScore ? <> · <span className="whitespace-nowrap">{finalScore}</span></> : gameDate ? ` · ${gameDate}` : ""}{dirty ? "" : objectId ? " · saved" : ""}</span>
            {dirty ? <span className="text-meta text-orange"> · unsaved changes</span> : null}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <AskAction onAsk={onAsk} text={askText} context={askContext} label={askLabel(mode)} disabled={!hasData} />
          <OverflowMenu label="Dossier actions">
            <OverflowMenuItem onSelect={persist} disabled={saveState === "saving" || !validPair}>{saveState === "saving" ? "Saving…" : objectId ? dirty ? "Save changes" : "Saved" : "Save dossier"}</OverflowMenuItem>
            <OverflowMenuItem onSelect={share} disabled={shareState === "working" || !validPair}>{shareState === "working" ? "Preparing…" : "Share"}</OverflowMenuItem>
            <OverflowMenuItem onSelect={exportPrint} disabled={!hasData}>Print / PDF</OverflowMenuItem>
            <OverflowMenuItem onSelect={exportMarkdown} disabled={!hasData}>Markdown</OverflowMenuItem>
          </OverflowMenu>
        </div>
      </div>
      <QuietDetails label={mode === "compare" ? "Adjust custom comparison" : "Compare teams outside this game"}>
        <div className="rounded-control bg-inset px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta text-ink-3">
            <span>Comparing</span>
            <Select aria-label="Team A" value={payload.team_a} onValueChange={team_a => updatePayload({ team_a })} options={TEAM_OPTIONS} disabled={loading} className={compactSelectClass} />
            <span>against</span>
            <Select aria-label="Team B" value={payload.team_b} onValueChange={team_b => updatePayload({ team_b })} options={TEAM_OPTIONS} disabled={loading} className={compactSelectClass} />
            <span>in</span>
            <Select aria-label="Season" value={payload.season} onValueChange={season => updatePayload({ season })} options={seasonOptions(payload.season)} disabled={loading} className={`${compactSelectClass} min-w-[92px]`} />
            {mode === "compare" ? <Button size="xs" variant="quiet" onClick={resetToGame} disabled={loading}>Use selected game</Button> : null}
          </div>
        </div>
      </QuietDetails>
    </div>
  );
}

function WorkspaceNotices({ validPair, saveState, shareState, shareUrl, copied, onCopied, savedObjects, objectId, openSaved }: {
  validPair: boolean;
  saveState: "idle" | "saving" | "saved" | "error";
  shareState: "idle" | "working" | "ready" | "error";
  shareUrl: string;
  copied: boolean;
  onCopied: () => void;
  savedObjects: ObjectMetadata[];
  objectId: string | null;
  openSaved: (id: string) => void;
}) {
  return (
    <>
      {!validPair && <DataState tone="absent" label="Choose two different teams." detail="A team cannot be scouted against itself." />}
      {saveState === "error" && <DataState tone="error" label="The workspace could not be saved." detail="The matchup remains visible, but no durable object was updated." />}
      {shareState === "error" && <DataState tone="error" label="The share link could not be prepared." detail="Your saved workspace is unchanged. Try again in a moment." />}
      {shareState === "ready" && shareUrl && (
        <div className="mt-3">
          <MintedLink link={shareUrl} copied={copied} onCopy={link => copyToClipboard(link, onCopied)} note="Anyone with this link gets a read-only snapshot of the durable workspace and can fork their own copy." />
        </div>
      )}
      {savedObjects.length > 0 && (
        <QuietDetails label="Saved dossiers" className="mt-3">
          <div className="flex flex-wrap items-center gap-2 text-meta text-ink-3">
            {savedObjects.map(object => (
              <button key={object.object_id} type="button" onClick={() => openSaved(object.object_id)} className={`max-w-full [overflow-wrap:anywhere] text-left underline underline-offset-4 transition-colors ${object.object_id === objectId ? "font-semibold text-accent" : "text-ink-3 hover:text-ink"}`}>
                {object.title}
              </button>
            ))}
          </div>
        </QuietDetails>
      )}
    </>
  );
}

function PostgameDecisionFrame({ selectedGame, payload }: { selectedGame?: SelectedGameContext; payload: MatchupDossierPayload }) {
  if (selectedGame?.awayScore == null || selectedGame.homeScore == null || selectedGame.awayScore === selectedGame.homeScore) return null;
  if (payload.team_a !== selectedGame.awayAbbr || payload.team_b !== selectedGame.homeAbbr) return null;
  const awayWon = selectedGame.awayScore > selectedGame.homeScore;
  const winner = awayWon ? selectedGame.awayAbbr : selectedGame.homeAbbr;
  const margin = Math.abs(selectedGame.awayScore - selectedGame.homeScore);
  return (
    <div className="mb-4 rounded-control bg-inset px-3 py-2.5 text-meta leading-snug text-ink-3">
      <span className="font-bold text-ink-2">{winner} won by {margin}.</span> Final-game evidence is primary; the sections below are season-long context for interpreting the result.
    </div>
  );
}

function DossierContent({ payload, data, loading, error, validPair }: {
  payload: MatchupDossierPayload;
  data: MatchupDossierData | null;
  loading: boolean;
  error: string | null;
  validPair: boolean;
}) {
  if (loading) return <div className="rounded-control border border-line p-6 text-ui text-ink-3">Loading matchup dossier…</div>;
  if (error && !data) return <DataState tone="error" label="This matchup dossier cannot be loaded right now." detail={error} />;
  if (data) return <MatchupDossierSections payload={payload} data={data} />;
  if (validPair) return <DataState tone="absent" label="No matchup dossier is available yet." detail="Choose two teams to assemble their season-long scouting evidence." />;
  return null;
}

function dossierAskText(mode: WorkspaceMode, payload: MatchupDossierPayload, selectedGame?: SelectedGameContext) {
  const pair = `${payload.team_a} vs ${payload.team_b}`;
  if (mode === "postgame") {
    const result = selectedGame?.awayScore != null && selectedGame.homeScore != null
      ? ` The verified final was ${selectedGame.awayScore}–${selectedGame.homeScore} on ${gameDateLabel(selectedGame.date)}.`
      : "";
    return `Analyze what decided ${pair} in ${payload.season}.${result} Lead with verified final-game evidence, including the decisive statistics, scoring runs and turning points, then use season-long matchup context only to explain whether the result confirmed or challenged the broader evidence.`;
  }
  if (mode === "live") {
    return `Analyze the live picture for ${pair} in ${payload.season}. Lead with the current game state and verified in-game evidence, then use season-long matchup context to explain what is confirmed, what is changing, and what decides the rest of the game.`;
  }
  if (mode === "compare") {
    return `Prepare a season matchup brief for ${pair} in ${payload.season}. Focus on four factors, lineup and rotation mismatches, shot-zone mismatches, key-player scouting and honest data gaps.`;
  }
  return `Prepare a game-prep matchup brief for ${pair} in ${payload.season}. Focus on four factors, lineup and rotation mismatches, shot-zone mismatches, key-player scouting and honest data gaps.`;
}

export function MatchupDossierWorkspace({ initialTeamA, initialTeamB, initialSeason, initialMode = "prep", selectedGame, onAsk }: {
  initialTeamA: string;
  initialTeamB: string;
  initialSeason: string;
  initialMode?: DossierMode;
  selectedGame?: SelectedGameContext;
  onAsk?: (text: string, context?: ViewContext) => void;
}) {
  const workspace = useDossierState(initialTeamA, initialTeamB, initialSeason);
  const { payload, validPair } = workspace;
  const mode: WorkspaceMode = workspace.customized ? "compare" : initialMode;
  const activeGameContext = selectedGame && payload.team_a === selectedGame.awayAbbr && payload.team_b === selectedGame.homeAbbr ? selectedGame : undefined;
  const { data, loading, error } = useDossierData(payload, validPair);
  const actions = useDossierActions(workspace, data);

  useEffect(() => {
    if (!workspace.customized) {
      workspace.resetPayload({ team_a: initialTeamA, team_b: initialTeamB, season: initialSeason });
    }
  }, [initialTeamA, initialTeamB, initialSeason]);

  function resetToGame() {
    workspace.resetPayload({ team_a: initialTeamA, team_b: initialTeamB, season: initialSeason });
  }

  const provenanceContext = useMemo<ViewContext | undefined>(() => {
    if (!data) return undefined;
    return {
      kind: "matchup_dossier",
      summary: `${payload.team_a} vs ${payload.team_b} ${modeHeading(mode).toLowerCase()} for ${data.season}`,
      entities: {
        team_a: payload.team_a,
        team_b: payload.team_b,
        season: data.season,
        mode,
        ...(mode !== "compare" && activeGameContext ? { game: activeGameContext } : {}),
      },
      ...(workspace.objectId ? { refs: { object_id: workspace.objectId, ...(readTokenFor(workspace.objectId) ? { read_token: readTokenFor(workspace.objectId)! } : {}) } } : {}),
    };
  }, [data, workspace.objectId, payload, mode, activeGameContext]);

  return (
    <section aria-labelledby="matchup-dossier-heading">
      <WorkspaceHeader
        payload={payload}
        mode={mode}
        selectedGame={activeGameContext}
        loading={loading}
        dirty={workspace.dirty}
        objectId={workspace.objectId}
        validPair={validPair}
        hasData={!!data}
        saveState={workspace.saveState}
        shareState={workspace.shareState}
        updatePayload={workspace.updatePayload}
        resetToGame={resetToGame}
        onAsk={onAsk}
        askText={dossierAskText(mode, payload, activeGameContext)}
        askContext={provenanceContext}
        persist={actions.persist}
        share={actions.share}
        exportPrint={actions.exportPrint}
        exportMarkdown={actions.exportMarkdown}
      />
      <WorkspaceNotices
        validPair={validPair}
        saveState={workspace.saveState}
        shareState={workspace.shareState}
        shareUrl={workspace.shareUrl}
        copied={workspace.copied}
        onCopied={() => workspace.setCopied(true)}
        savedObjects={workspace.savedObjects}
        objectId={workspace.objectId}
        openSaved={workspace.openSaved}
      />
      <div className="mt-4">
        {mode === "postgame" ? <PostgameDecisionFrame selectedGame={activeGameContext} payload={payload} /> : null}
        <DossierContent payload={payload} data={data} loading={loading} error={error} validPair={validPair} />
      </div>
    </section>
  );
}
