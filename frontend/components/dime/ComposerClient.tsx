"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { loadReport, syncReport, type ReportPayload, type ReportSection } from "@/lib/report-client";
import { composeReady } from "@/lib/report-compose";
import { desktopApp } from "@/lib/desktop";
import { exportDocumentFile } from "@/lib/export-file";
import { buildReportDraftExport } from "@/lib/report-export";
import { pinShare, shareLink, readTokenFor, fetchOwnedObject, rotateObjectShare } from "@/lib/objects-client";
import { copyToClipboard } from "@/components/dime/MintedLink";
import { ComposerSections } from "@/components/dime/ComposerSections";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { SyncStatus, type SyncStatusState } from "@/components/ds/SyncStatus";

type LoadState =
  | { phase: "loading" }
  | { phase: "ready"; title: string; payload: ReportPayload }
  | { phase: "error"; reason: string };

export function ComposerClient() {
  const params = useSearchParams();
  const objectId = params.get("id") ?? "";
  const skipped = Number(params.get("skipped") ?? "0") || 0;
  const [state, setState] = useState<LoadState>({ phase: "loading" });
  const [title, setTitle] = useState("");
  const [share, setShare] = useState<{ phase: "idle" } | { phase: "minting" } | { phase: "minted"; link: string; copied: boolean; rotating?: boolean } | { phase: "error" }>({ phase: "idle" });
  const [syncNote, setSyncNote] = useState("");
  const [syncState, setSyncState] = useState<SyncStatusState>("synced");
  const [stalePins, setStalePins] = useState<Record<number, boolean>>({});
  const [titlesById, setTitlesById] = useState<Record<string, string>>({});
  const dirty = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const titleRef = useRef(title);
  titleRef.current = title;

  useEffect(() => {
    if (!objectId) {
      setState({ phase: "error", reason: "No report id in the link. Compose starts from a board or an existing report." });
      return;
    }
    loadReport(objectId).then((loaded) => {
      if (!loaded) {
        setState({ phase: "error", reason: "This report could not be loaded. It may belong to another browser, or the link is incomplete." });
        return;
      }
      setTitle(loaded.title);
      setState({ phase: "ready", title: loaded.title, payload: loaded.payload });
    });
  }, [objectId]);

  useEffect(() => {
    if (state.phase !== "ready" || !dirty.current) return;
    const handle = setTimeout(() => {
      const current = stateRef.current;
      if (current.phase !== "ready") return;
      const payloadAtStart = current.payload;
      const titleAtStart = titleRef.current;
      setSyncState("syncing");
      void syncReport(objectId, payloadAtStart, titleAtStart).then((ok) => {
        const latest = stateRef.current;
        const unchanged = latest.phase === "ready" && latest.payload === payloadAtStart && titleRef.current === titleAtStart;
        if (ok && unchanged) dirty.current = false;
        setSyncNote(ok ? "" : "Your edits are kept in this browser only until they save.");
        if (!ok) setSyncState("save-failed");
        else setSyncState(unchanged ? "synced" : "session-only");
      });
    }, 600);
    return () => clearTimeout(handle);
  }, [state, objectId, title]);

  useEffect(() => {
    if (state.phase !== "ready") return;
    let cancelled = false;
    const pins = state.payload.sections
      .map((section, index) => ({ section, index }))
      .filter((entry): entry is { section: ReportSection & { kind: "pin" }; index: number } => entry.section.kind === "pin" && !entry.section.captured);
    void Promise.all(pins.map(async ({ section, index }) => {
      const object = await fetchOwnedObject(section.object_id);
      const stale = Boolean(object?.updated_at && section.since && object.updated_at > section.since);
      return [index, stale, section.object_id, object?.title] as const;
    })).then((entries) => {
      if (cancelled) return;
      setStalePins(Object.fromEntries(entries.map(([index, stale]) => [index, stale])));
      setTitlesById(Object.fromEntries(entries.flatMap(([, , id, name]) => name ? [[id, name]] : [])));
    });
    return () => {
      cancelled = true;
    };
  }, [state]);

  function commit(next: ReportPayload) {
    if (state.phase !== "ready") return;
    dirty.current = true;
    setSyncState("session-only");
    setShare((current) => current.phase === "minted" ? { phase: "idle" } : current);
    setState({ phase: "ready", title, payload: next });
  }

  async function rotateReportLink() {
    if (share.phase !== "minted" || share.rotating) return;
    setShare({ ...share, rotating: true });
    const pinned = await pinShare(objectId);
    const token = pinned ? await rotateObjectShare(objectId) : null;
    if (!token) {
      setShare({ phase: "error" });
      return;
    }
    const link = shareLink(token);
    void copyToClipboard(link, () => {});
    setShare({ phase: "minted", link, copied: true });
  }

  async function shareReport() {
    if (state.phase !== "ready" || share.phase === "minting") return;
    setShare({ phase: "minting" });
    const synced = await syncReport(objectId, state.payload, title);
    setSyncState(synced ? "synced" : "save-failed");
    if (synced) dirty.current = false;
    if (!synced) {
      setShare({ phase: "error" });
      return;
    }
    const pinned = await pinShare(objectId);
    if (!pinned) {
      setShare({ phase: "error" });
      return;
    }
    let token = readTokenFor(objectId);
    if (!token) {
      const owned = await fetchOwnedObject(objectId);
      token = owned?.read_token ?? null;
    }
    if (!token) {
      setShare({ phase: "error" });
      return;
    }
    setShare({ phase: "minted", link: shareLink(token), copied: false });
  }

  if (state.phase === "loading")
    return <main className="mx-auto max-w-[760px] px-4 py-12 text-ui text-ink-3">Loading the report…</main>;
  if (state.phase === "error")
    return (
      <main className="mx-auto max-w-[760px] px-4 py-12">
        <h1 className="text-body font-bold text-ink">This report can&apos;t be composed here</h1>
        <p className="mt-2 text-ui leading-[1.6] text-ink-2">{state.reason}</p>
        <a href="/" className="mt-4 inline-block text-ui text-ink-3 underline decoration-line underline-offset-2 hover:text-ink">Back to the workbench</a>
      </main>
    );

  const { payload } = state;
  const sections = payload.sections;
  const pinTitles = Object.fromEntries(sections.flatMap((section, index) =>
    section.kind === "pin" && titlesById[section.object_id] ? [[index, titlesById[section.object_id]]] : []));
  const action = desktopApp ? "exporting" : "sharing";
  function downloadReport() {
    const doc = buildReportDraftExport(title, payload, pinTitles);
    exportDocumentFile(doc, doc.title);
  }
  return (
    <main className="mx-auto max-w-[760px] px-4 py-12">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <a href="/" className="text-meta text-ink-3 transition-colors hover:text-ink">Back to the workbench</a>
        <span className="text-meta font-medium text-ink-3">Compose report</span>
      </header>

      {skipped > 0 && (
        <p className="mt-4 rounded-control bg-surface px-4 py-3 text-meta leading-[1.55] text-ink-2 shadow-hairline">
          {skipped} board pin{skipped === 1 ? "" : "s"} could not be included in this report. Check the original board before {action}.
        </p>
      )}
      <div className="mt-6">
        <label htmlFor="report-title" className="mb-2 block text-meta font-medium text-ink-3">Report title</label>
        <input
          id="report-title"
          className="w-full max-w-xl border-0 bg-transparent p-0 font-head text-[19px] font-semibold leading-tight tracking-[-0.015em] text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent-ink"
          value={title}
          maxLength={200}
          onChange={(event) => {
            setTitle(event.target.value);
            dirty.current = true;
            setSyncState("session-only");
          }}
          onBlur={() => {
            const trimmed = title.trim() || "Untitled report";
            setTitle(trimmed);
          }}
        />
      </div>

      <div className="mt-4">
        <label htmlFor="report-intro" className="mb-2 block text-meta font-medium text-ink-3">Introduction</label>
        <textarea
          id="report-intro"
          className="w-full resize-y rounded-control border border-line-soft bg-transparent px-2 py-1 text-ui leading-[19px] text-ink-2 outline-none focus-visible:border-line"
          rows={3}
          maxLength={2000}
          placeholder="The framing a recipient reads first."
          value={payload.intro ?? ""}
          onChange={(event) => commit({ ...payload, intro: event.target.value || undefined })}
        />
      </div>

      <ComposerSections sections={sections} payload={payload} pinTitles={pinTitles} stalePins={stalePins} commit={commit} />

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <SyncStatus state={syncState} />
        <Button variant="accent" size="sm" disabled={!composeReady(sections) || share.phase === "minting"} onClick={desktopApp ? downloadReport : shareReport}>
          {desktopApp ? "Download HTML" : share.phase === "minting" ? "Sharing…" : share.phase === "minted" ? "Share updated" : "Share report"}
        </Button>
        {!composeReady(sections) && <span className="text-meta text-ink-3">{sections.length ? "Complete or remove empty sections" : "Add a section"} before {action}.</span>}
        {desktopApp && sections.some(section => section.kind === "pin" && !section.captured) && (
          <span className="text-meta text-ink-3">Linked items without a saved copy include only their titles and notes.</span>
        )}
        {share.phase === "minted" && (
          <span className="flex items-center gap-2">
            <input readOnly className="w-[300px] max-w-full rounded-control border border-line-soft bg-transparent px-2 py-1 text-meta text-ink-2" value={share.link} onFocus={(event) => event.target.select()} />
            <Button variant="quiet" size="sm" onClick={() => copyToClipboard(share.link, () => setShare((current) => current.phase === "minted" ? { ...current, copied: true } : current))}>
              {share.copied ? "Copied" : "Copy"}
            </Button>
            <Button variant="quiet" size="sm" title="Retire this link and mint a new one" disabled={Boolean(share.rotating)} onClick={() => void rotateReportLink()}>
              <ArrowsClockwiseIcon size={16} aria-hidden="true" />{share.rotating ? "Rotating…" : "Rotate"}
            </Button>
          </span>
        )}
        {share.phase === "error" && <span className="text-meta text-red">The share did not go through. Your edits are untouched; try again.</span>}
        {syncNote && <span className="text-meta text-red">{syncNote}</span>}
      </div>
    </main>
  );
}
