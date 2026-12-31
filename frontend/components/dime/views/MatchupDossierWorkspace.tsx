"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { Select } from "@/components/ds/Select";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { AskAction } from "@/components/dime/AskAction";
import { MatchupDossierSections } from "./MatchupDossierSections";
import { NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import { buildMatchupExport, createMatchupDossier, factorSnapshot, isMatchupDossierPayload, listMatchupDossiers, loadMatchupDossier, pinMatchupDossierShare, saveMatchupDossier, type MatchupDossierData, type MatchupDossierPayload } from "@/lib/matchup-dossier";
import { fetchOwnedObject, readTokenFor, shareLink, type ObjectMetadata } from "@/lib/objects-client";
import { exportDocumentHtml, exportDocumentMarkdown } from "@/lib/export-document";
import type { ViewContext } from "@/lib/view-context";
import { useToolSelection } from "@/components/shell/ToolAgent";

const SEASONS = ["2025-26", "2024-25"];
const TEAM_OPTIONS = NBA_TEAM_ABBRS.map(team => ({ value: team, label: team }));
const compactSelectClass = "h-7 min-h-11 w-auto min-w-[76px] gap-1 rounded-control px-2 text-meta text-ink-2 shadow-none sm:min-h-7";

type DossierMode = "prep" | "live" | "postgame";
type WorkspaceMode = DossierMode | "compare";

type SelectedGameContext = {
  id?: string;
  date: string;
  awayAbbr: string;
  homeAbbr: string;
  awayScore: number | null;
  homeScore: number | null;
};

function dossierTitle(payload: MatchupDossierPayload) {
  return `${payload.team_a} vs ${payload.team_b} matchup`;
}

const DOSSIER_HEADING = "Season matchup evidence";

function askLabel(mode: WorkspaceMode) {
  if (mode === "postgame") return "Ask about this game";
  if (mode === "live") return "Ask about this game";
  if (mode === "compare") return "Ask about this matchup";
  return "Ask about this game";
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
    if (!validPair) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }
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
    a.download = `${payload.team_a}-${payload.team_b}-matchup.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return { persist, share, exportPrint, exportMarkdown };
}

function WorkspaceActions({ mode, hasData, validPair, dirty, objectId, saveState, shareState, onAsk, askText, askContext, persist, share, exportPrint, exportMarkdown }: {
  mode: WorkspaceMode;
  hasData: boolean;
  validPair: boolean;
  dirty: boolean;
  objectId: string | null;
  saveState: "idle" | "saving" | "saved" | "error";
  shareState: "idle" | "working" | "ready" | "error";
  onAsk?: (text: string, context?: ViewContext) => void;
  askText: string;
  askContext: ViewContext | undefined;
  persist: () => void;
  share: () => void;
  exportPrint: () => void;
  exportMarkdown: () => void;
}) {
  return (
    <div className="flex items-center gap-0">
      <AskAction onAsk={onAsk} text={askText} context={askContext} label={askLabel(mode)} disabled={!hasData} variant="quiet" size="xs" className="min-h-11 sm:min-h-7" />
      <OverflowMenu label="Matchup actions" variant="quiet" size="icon">
        <OverflowMenuItem onSelect={persist} disabled={saveState === "saving" || !validPair || Boolean(objectId && !dirty)}>{saveState === "saving" ? "Saving…" : objectId ? dirty ? "Save changes" : "Saved" : "Save matchup"}</OverflowMenuItem>
        <OverflowMenuItem onSelect={share} disabled={shareState === "working" || !validPair}>{shareState === "working" ? "Preparing…" : "Share"}</OverflowMenuItem>
        <OverflowMenuItem onSelect={exportPrint} disabled={!hasData}>Print / PDF</OverflowMenuItem>
        <OverflowMenuItem onSelect={exportMarkdown} disabled={!hasData}>Markdown</OverflowMenuItem>
      </OverflowMenu>
    </div>
  );
}

function MatchupSelectorControls({ payload, mode, loading, dirty, baselineSeason, updatePayload, resetToGame }: {
  payload: MatchupDossierPayload;
  mode: WorkspaceMode;
  loading: boolean;
  dirty: boolean;
  baselineSeason: string;
  updatePayload: (patch: Partial<MatchupDossierPayload>) => void;
  resetToGame: () => void;
}) {
  const comparisonSeason = payload.season !== baselineSeason;
  const seasonLabel = comparisonSeason ? "Comparison season" : "Season";
  return (
    <>
      <Select aria-label="Team A" value={payload.team_a} onValueChange={team_a => updatePayload({ team_a })} options={TEAM_OPTIONS} disabled={loading} className={compactSelectClass} />
      <span className="inline-flex items-center gap-x-2">
        <span className="text-meta text-ink-3">vs</span>
        <Select aria-label="Team B" value={payload.team_b} onValueChange={team_b => updatePayload({ team_b })} options={TEAM_OPTIONS} disabled={loading} className={compactSelectClass} />
      </span>
      <span className="inline-flex items-center gap-x-2">
        <span className="text-meta text-ink-3">{comparisonSeason ? "comparison season" : "season"}</span>
        <Select aria-label={seasonLabel} value={payload.season} onValueChange={season => updatePayload({ season })} options={seasonOptions(payload.season)} disabled={loading} className={`${compactSelectClass} min-w-[92px]`} />
      </span>
      {mode === "compare" ? <Button size="xs" variant="quiet" onClick={resetToGame} disabled={loading} className="min-h-11 sm:min-h-7">Use selected game</Button> : null}
      {dirty ? <span className="pl-1 text-meta leading-snug text-orange">unsaved changes</span> : null}
    </>
  );
}

function WorkspaceHeader({ payload, mode, loading, dirty, objectId, baselineSeason, updatePayload, resetToGame, actions }: {
  payload: MatchupDossierPayload;
  mode: WorkspaceMode;
  loading: boolean;
  dirty: boolean;
  objectId: string | null;
  baselineSeason: string;
  updatePayload: (patch: Partial<MatchupDossierPayload>) => void;
  resetToGame: () => void;
  actions?: ReactNode;
}) {
  const status = dirty ? "" : objectId ? "saved" : "";
  const controls = (
    <MatchupSelectorControls
      payload={payload}
      mode={mode}
      loading={loading}
      dirty={dirty}
      baselineSeason={baselineSeason}
      updatePayload={updatePayload}
      resetToGame={resetToGame}
    />
  );
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 id="matchup-dossier-heading" className="font-head text-lg font-bold leading-tight tracking-tight text-ink">{DOSSIER_HEADING}</h2>
        {actions}
      </div>
      <p className="mt-1 text-meta leading-snug text-ink-3">{payload.team_a} vs {payload.team_b}, {payload.season}</p>
      <QuietDetails className="mt-2" label="Customize matchup">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
          {controls}
          {status ? <span className="pl-1 text-meta leading-snug text-ink-3">{status}</span> : null}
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
      {saveState === "error" && <DataState tone="error" label="The workspace could not be saved." detail="The matchup remains visible. Try saving again." />}
      {shareState === "error" && <DataState tone="error" label="The share link could not be prepared." detail="Your saved workspace is unchanged. Try again in a moment." />}
      {shareState === "ready" && shareUrl && (
        <div className="mt-3">
          <MintedLink link={shareUrl} copied={copied} onCopy={link => copyToClipboard(link, onCopied)} note="Anyone with this link can view a read-only copy and fork it." />
        </div>
      )}
      {savedObjects.length > 0 && (
        <QuietDetails label="Saved matchups" className="mt-3">
          <div className="flex flex-wrap items-center gap-2 text-meta text-ink-3">
            {savedObjects.map(object => (
              <button key={object.object_id} type="button" onClick={() => openSaved(object.object_id)} className={`max-w-full [overflow-wrap:anywhere] text-left underline underline-offset-4 transition-colors ${object.object_id === objectId ? "font-semibold text-accent-ink" : "text-ink-3 hover:text-ink"}`}>
                {object.title}
              </button>
            ))}
          </div>
        </QuietDetails>
      )}
    </>
  );
}

function DossierContent({ payload, data, loading, error, validPair }: {
  payload: MatchupDossierPayload;
  data: MatchupDossierData | null;
  loading: boolean;
  error: string | null;
  validPair: boolean;
}) {
  if (loading) return (
    <div role="status" aria-label="Loading matchup evidence" className="space-y-6">
      <div>
        <Skeleton className="h-4 w-28" />
        <div className="mt-3 space-y-3">
          <Skeleton className="h-3 w-3/5" />
          <Skeleton className="h-3 w-2/5" />
        </div>
      </div>
      <div className="grid gap-x-8 gap-y-4 xl:grid-cols-2">
        {[0, 1].map(index => (
          <div key={index}>
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="mt-3 h-8 w-full max-w-[420px]" />
            <Skeleton className="mt-2 h-8 w-full max-w-[420px]" />
          </div>
        ))}
      </div>
    </div>
  );
  if (error && !data) return <DataState tone="error" label="This matchup cannot be loaded right now." detail={error} />;
  if (data) return <MatchupDossierSections payload={payload} data={data} />;
  if (validPair) return <DataState tone="absent" label="No matchup evidence is available." detail="Try another team pair or season." />
  return null;
}

function dossierAskText(mode: WorkspaceMode, payload: MatchupDossierPayload, selectedGame?: SelectedGameContext, finalDetailUnavailable = false) {
  const pair = `${payload.team_a} vs ${payload.team_b}`;
  if (mode === "postgame") {
    const result = selectedGame?.awayScore != null && selectedGame.homeScore != null
      ? ` The verified final was ${selectedGame.awayScore}–${selectedGame.homeScore} on ${gameDateLabel(selectedGame.date)}.`
      : "";
    if (finalDetailUnavailable) {
      return `Analyze what decided ${pair} in ${payload.season}.${result} The final box score is unavailable for this game, so build the answer on season-long matchup evidence: four factors, rotation and lineup mismatches, shot-zone mismatches and key-player scouting. State clearly that final-game detail is missing rather than implying it.`;
    }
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

export function MatchupDossierWorkspace({ initialTeamA, initialTeamB, initialSeason, initialMode = "prep", selectedGame, masthead, evidence, finalDetailUnavailable = false, onAsk }: {
  initialTeamA: string;
  initialTeamB: string;
  initialSeason: string;
  initialMode?: DossierMode;
  selectedGame?: SelectedGameContext;
  masthead?: ReactNode;
  evidence?: ReactNode;
  finalDetailUnavailable?: boolean;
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
    if (!validPair) return undefined;
    const current = !loading && data?.season === payload.season && data.teamA.team === payload.team_a && data.teamB.team === payload.team_b;
    return {
      kind: "matchup_dossier",
      summary: `${payload.team_a} vs ${payload.team_b} ${DOSSIER_HEADING.toLowerCase()} for ${payload.season}`,
      entities: {
        team_a: payload.team_a,
        team_b: payload.team_b,
        season: payload.season,
        mode,
        factors: current ? [data.teamA, data.teamB].map(side => {
          const section = side.scout?.sections?.four_factors;
          return { team: side.team, offense: section?.ok === false ? undefined : factorSnapshot(side)?.offense, source: section?.source, as_of: section?.as_of };
        }) : undefined,
        ...(mode !== "compare" && activeGameContext ? { game: activeGameContext } : {}),
      },
    };
  }, [validPair, payload, mode, activeGameContext, data, loading]);
  useToolSelection(provenanceContext);

  const actionsRow = (
    <WorkspaceActions
      mode={mode}
      hasData={!!data}
      validPair={validPair}
      dirty={workspace.dirty}
      objectId={workspace.objectId}
      saveState={workspace.saveState}
      shareState={workspace.shareState}
      onAsk={onAsk}
      askText={dossierAskText(mode, payload, activeGameContext, finalDetailUnavailable)}
      askContext={provenanceContext}
      persist={actions.persist}
      share={actions.share}
      exportPrint={actions.exportPrint}
      exportMarkdown={actions.exportMarkdown}
    />
  );
  const header = (
    <WorkspaceHeader
      payload={payload}
      mode={mode}
      loading={loading}
      dirty={workspace.dirty}
      objectId={workspace.objectId}
      baselineSeason={initialSeason}
      updatePayload={workspace.updatePayload}
      resetToGame={resetToGame}
      actions={actionsRow}
    />
  );
  const notices = (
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
  );
  const content = (
    <div className="mt-4">
      <DossierContent payload={payload} data={data} loading={loading} error={error} validPair={validPair} />
    </div>
  );

  if (masthead) {
    return (
      <section aria-labelledby="matchup-dossier-heading">
        <article className="mt-3 min-w-0 rounded-3xl bg-material-panel shadow-material-panel">
          <div className="border-b border-material-line px-4 py-4 sm:px-4">
            {masthead}
          </div>
          <div className="px-4 pb-4 pt-3 sm:px-4">
            {evidence}
            <div className="mt-6">
              {header}
              {notices}
              {content}
            </div>
          </div>
        </article>
      </section>
    );
  }

  return (
    <section aria-labelledby="matchup-dossier-heading">
      {header}
      {notices}
      {content}
    </section>
  );
}
