"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { DataState } from "@/components/ds/DataState";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { MatchupDossierSections } from "./MatchupDossierSections";
import { NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import { buildMatchupExport, createMatchupDossier, isMatchupDossierPayload, listMatchupDossiers, loadMatchupDossier, pinMatchupDossierShare, saveMatchupDossier, type MatchupDossierData, type MatchupDossierPayload } from "@/lib/matchup-dossier";
import { fetchOwnedObject, readTokenFor, shareLink, type ObjectMetadata } from "@/lib/objects-client";
import { exportDocumentHtml, exportDocumentMarkdown } from "@/lib/export-document";
import type { ViewContext } from "@/lib/view-context";

const SEASONS = ["2025-26", "2024-25"];

function dossierTitle(payload: MatchupDossierPayload) {
  return `${payload.team_a} vs ${payload.team_b} game-prep dossier`;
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

function Selector({ label, value, onChange, options, disabled }: { label: string; value: string; onChange: (value: string) => void; options: readonly string[]; disabled?: boolean }) {
  return (
    <label className="flex min-w-[132px] flex-1 flex-col gap-1 text-meta text-ink-3 sm:flex-none">
      <span>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={event => onChange(event.target.value)}
        className="h-9 rounded-[7px] border border-line bg-field px-2 text-ui text-ink outline-none transition-colors focus-visible:border-accent disabled:opacity-60"
      >
        {options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

export function MatchupDossierWorkspace({ initialTeamA, initialTeamB, initialSeason, onAsk }: {
  initialTeamA: string;
  initialTeamB: string;
  initialSeason: string;
  onAsk?: (text: string, context?: ViewContext) => void;
}) {
  const [payload, setPayload] = useState<MatchupDossierPayload>({ team_a: initialTeamA, team_b: initialTeamB, season: initialSeason });
  const [objectId, setObjectId] = useState<string | null>(() => initialObjectParam());
  const [objectTitle, setObjectTitle] = useState("");
  const [savedObjects, setSavedObjects] = useState<ObjectMetadata[]>([]);
  const [data, setData] = useState<MatchupDossierData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [shareState, setShareState] = useState<"idle" | "working" | "ready" | "error">("idle");
  const [shareUrl, setShareUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [dirty, setDirty] = useState(false);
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
      }
    });
  }, [objectId]);

  useEffect(() => {
    if (!validPair) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadMatchupDossier(payload).then(result => {
      if (cancelled) return;
      setData(result);
      setLoading(false);
      if (!result.teamA.scout && !result.teamB.scout) setError(result.teamA.scoutError ?? result.teamB.scoutError ?? "The warehouse did not return this matchup.");
    }).catch(reason => {
      if (cancelled) return;
      setData(null);
      setLoading(false);
      setError(reason instanceof Error ? reason.message : "The matchup could not be loaded.");
    });
    return () => { cancelled = true; };
  }, [payload, validPair]);

  const provenanceContext = useMemo<ViewContext | undefined>(() => {
    if (!data) return undefined;
    return {
      kind: "matchup_dossier",
      summary: `${payload.team_a} vs ${payload.team_b} game-prep dossier for ${data.season}`,
      entities: { team_a: payload.team_a, team_b: payload.team_b, season: data.season },
      ...(objectId ? { refs: { object_id: objectId, ...(readTokenFor(objectId) ? { read_token: readTokenFor(objectId)! } : {}) } } : {}),
    };
  }, [data, objectId, payload]);

  function updatePayload(patch: Partial<MatchupDossierPayload>) {
    setPayload(current => ({ ...current, ...patch }));
    setDirty(true);
    setShareState("idle");
    setShareUrl("");
  }

  async function persist() {
    const title = objectTitle || dossierTitle(payload);
    setSaveState("saving");
    try {
      if (objectId) {
        const updated = await saveMatchupDossier(objectId, title, payload);
        if (!updated) throw new Error("save failed");
      } else {
        const minted = await createMatchupDossier(title, payload);
        setObjectId(minted.object_id);
        setObjectParam(minted.object_id);
      }
      setObjectTitle(title);
      setDirty(false);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }

  async function share() {
    setShareState("working");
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
          setObjectId(id);
          setObjectParam(id);
        }
        setObjectTitle(title);
        setDirty(false);
      }
      if (!id) throw new Error("save failed");
      const pinned = await pinMatchupDossierShare(id);
      if (!pinned) throw new Error("pin failed");
      const token = readTokenFor(id);
      if (!token) throw new Error("share token unavailable");
      setShareUrl(shareLink(token));
      setShareState("ready");
      setSaveState("saved");
    } catch {
      setShareState("error");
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

  function askDime() {
    onAsk?.(`Prepare a game-prep matchup brief for ${payload.team_a} vs ${payload.team_b} in ${payload.season}. Focus on four factors, lineup and rotation mismatches, shot-zone mismatches, key-player scouting and honest data gaps.`, provenanceContext);
  }

  function openSaved(id: string) {
    setObjectId(id);
    setObjectParam(id);
    setShareState("idle");
    setShareUrl("");
  }

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="min-w-0">
          <h2 className="text-body font-medium tracking-tight text-ink">Game-prep dossier</h2>
          <p className="mt-1 max-w-xl text-meta leading-[1.5] text-ink-3">A durable two-team workspace composed from warehouse scouting, lineup and shot-zone sources. Missing sections stay empty rather than being filled with substitute numbers.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="quiet" onClick={persist} disabled={saveState === "saving" || !validPair}>{saveState === "saving" ? "Saving…" : objectId ? dirty ? "Save changes" : "Saved" : "Save workspace"}</Button>
          <Button size="sm" variant="accent" onClick={askDime} disabled={!data}>Ask Dime</Button>
          <OverflowMenu label="Export and share actions">
            <OverflowMenuItem onSelect={share} disabled={shareState === "working" || !validPair}>{shareState === "working" ? "Preparing…" : "Share"}</OverflowMenuItem>
            <OverflowMenuItem onSelect={exportPrint} disabled={!data}>Print / PDF</OverflowMenuItem>
            <OverflowMenuItem onSelect={exportMarkdown} disabled={!data}>Markdown</OverflowMenuItem>
          </OverflowMenu>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <Selector label="Team A" value={payload.team_a} onChange={team_a => updatePayload({ team_a })} options={NBA_TEAM_ABBRS} disabled={loading} />
        <Selector label="Team B" value={payload.team_b} onChange={team_b => updatePayload({ team_b })} options={NBA_TEAM_ABBRS} disabled={loading} />
        <Selector label="Season" value={payload.season} onChange={season => updatePayload({ season })} options={SEASONS} disabled={loading} />
      </div>
      {!validPair && <DataState tone="absent" label="Choose two different teams." detail="A team cannot be scouted against itself." />}
      {saveState === "error" && <DataState tone="error" label="The workspace could not be saved." detail="The matchup remains visible, but no durable object was updated." />}
      {shareState === "error" && <DataState tone="error" label="The share link could not be prepared." detail="Save state is unchanged; try again when the object service is reachable." />}
      {shareState === "ready" && shareUrl && (
        <div className="mt-3">
          <MintedLink link={shareUrl} copied={copied} onCopy={link => copyToClipboard(link, () => setCopied(true))} note="Anyone with this link gets a read-only snapshot of the durable workspace and can fork their own copy." />
        </div>
      )}
      {savedObjects.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-meta text-ink-3">
          <span>Saved dossiers</span>
          {savedObjects.map(object => (
            <button key={object.object_id} type="button" onClick={() => openSaved(object.object_id)} className={`max-w-full [overflow-wrap:anywhere] text-left underline underline-offset-4 transition-colors ${object.object_id === objectId ? "font-semibold text-accent" : "text-ink-3 hover:text-ink"}`}>
              {object.title}
            </button>
          ))}
        </div>
      )}
      <div className="mt-4">
        {loading ? (
          <div className="rounded-[10px] border border-line p-6 text-ui text-ink-3">Loading warehouse matchup dossier…</div>
        ) : error && !data ? (
          <DataState tone="error" label="This matchup dossier cannot be loaded right now." detail={error} />
        ) : data ? (
          <MatchupDossierSections payload={payload} data={data} />
        ) : validPair ? (
          <DataState tone="absent" label="No matchup dossier is available yet." detail="Choose two teams to assemble warehouse-backed scouting data." />
        ) : null}
      </div>
    </section>
  );
}
