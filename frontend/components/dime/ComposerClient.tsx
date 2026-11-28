"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { loadReport, syncReport, type ReportPayload, type ReportSection } from "@/lib/report-client";
import { moveSection, removeSection, insertTextSection, updateTextSection, updatePinNote, composeReady } from "@/lib/report-compose";
import { pinShare, shareLink, readTokenFor, fetchOwnedObject } from "@/lib/objects-client";
import { copyToClipboard } from "@/components/dime/MintedLink";
import { Button } from "@/components/ds/Button";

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
  const [share, setShare] = useState<{ phase: "idle" } | { phase: "minting" } | { phase: "minted"; link: string; copied: boolean } | { phase: "error" }>({ phase: "idle" });
  const [syncNote, setSyncNote] = useState("");
  const [stalePins, setStalePins] = useState<Record<number, boolean>>({});
  const [pinTitles, setPinTitles] = useState<Record<number, string>>({});
  const dirty = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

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
      void syncReport(objectId, current.payload).then((ok) => {
        setSyncNote(ok ? "" : "sync failed. Your edits are in this browser but did not reach the server");
        if (ok) dirty.current = false;
      });
    }, 600);
    return () => clearTimeout(handle);
  }, [state, objectId]);

  useEffect(() => {
    if (state.phase !== "ready") return;
    let cancelled = false;
    const pins = state.payload.sections
      .map((section, index) => ({ section, index }))
      .filter((entry): entry is { section: ReportSection & { kind: "pin" }; index: number } => entry.section.kind === "pin" && Boolean(entry.section.since));
    void Promise.all(pins.map(async ({ section, index }) => {
      const object = await fetchOwnedObject(section.object_id);
      const stale = Boolean(object?.updated_at && section.since && object.updated_at > section.since);
      return [index, stale, object?.title ?? null] as const;
    })).then((entries) => {
      if (cancelled) return;
      setStalePins(Object.fromEntries(entries.map(([index, stale]) => [index, stale])));
      setPinTitles(Object.fromEntries(entries.filter((entry) => Boolean(entry[2])).map(([index, , objectTitle]) => [index, objectTitle as string])));
    });
    return () => {
      cancelled = true;
    };
  }, [state]);

  function commit(next: ReportPayload) {
    if (state.phase !== "ready") return;
    dirty.current = true;
    setShare((current) => current.phase === "minted" ? { phase: "idle" } : current);
    setState({ phase: "ready", title, payload: next });
  }

  async function shareReport() {
    if (state.phase !== "ready" || share.phase === "minting") return;
    setShare({ phase: "minting" });
    const synced = await syncReport(objectId, state.payload);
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
    return <main className="mx-auto max-w-[760px] px-5 py-10 text-[13px] text-ink-3">Loading the report…</main>;
  if (state.phase === "error")
    return (
      <main className="mx-auto max-w-[760px] px-5 py-10">
        <h1 className="text-[17px] font-semibold text-ink">This report can&apos;t be composed here</h1>
        <p className="mt-2 text-[13px] leading-[1.6] text-ink-2">{state.reason}</p>
        <a href="/" className="mt-4 inline-block text-[12.5px] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink">Back to the workbench</a>
      </main>
    );

  const { payload } = state;
  const sections = payload.sections;
  return (
    <main className="mx-auto max-w-[760px] px-5 py-10">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <a href="/" className="text-[15px] font-semibold tracking-tight text-ink">dime</a>
        <span className="text-[11px] uppercase tracking-[0.08em] text-ink-3">compose report</span>
      </header>

      {skipped > 0 && (
        <p className="mt-4 rounded-[10px] bg-surface px-4 py-3 text-[12px] leading-[1.55] text-ink-2 shadow-hairline">
          {skipped} board pin{skipped === 1 ? "" : "s"} could not be linked to a live workbench object and {skipped === 1 ? "is" : "are"} not in this report. Re-open the scenario in the cap sheet so it exists as a live object, then add it here.
        </p>
      )}
      <div className="mt-6">
        <label htmlFor="report-title" className="mb-1.5 block text-[11px] text-ink-3">Report title</label>
        <input
          id="report-title"
          className="w-full rounded-[7px] border border-line bg-field px-2.5 py-1.5 text-[15px] font-semibold text-ink"
          value={title}
          maxLength={200}
          onChange={(event) => {
            setTitle(event.target.value);
            dirty.current = true;
          }}
          onBlur={() => {
            const trimmed = title.trim() || "Untitled report";
            setTitle(trimmed);
            void fetchOwnedObject(objectId).then(() => {});
          }}
        />
      </div>

      <div className="mt-4">
        <label htmlFor="report-intro" className="mb-1.5 block text-[11px] text-ink-3">Introduction</label>
        <textarea
          id="report-intro"
          className="w-full rounded-[7px] border border-line bg-field px-2.5 py-1.5 text-[13px] leading-[1.6] text-ink-2"
          rows={3}
          maxLength={2000}
          placeholder="The framing a recipient reads first."
          value={payload.intro ?? ""}
          onChange={(event) => commit({ ...payload, intro: event.target.value || undefined })}
        />
      </div>

      <div className="mt-6 space-y-3">
        {sections.map((section, index) => (
          <div key={index} className={section.kind === "pin" ? "rounded-[10px] bg-surface p-4 shadow-hairline" : "px-1 py-2"}>
            <div className="flex items-start justify-between gap-3">
              <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">
                {section.kind === "pin" ? "pinned object" : "text"}
                {section.kind === "text" && section.authored === "agent" ? " · drafted by the analyst" : ""}
              </span>
              <span className="flex items-center gap-1">
                <button className="rounded px-1.5 py-0.5 text-[11px] text-ink-3 hover:bg-field disabled:opacity-40" disabled={index === 0} onClick={() => commit({ ...payload, sections: moveSection(sections, index, -1) })} aria-label="move up">↑</button>
                <button className="rounded px-1.5 py-0.5 text-[11px] text-ink-3 hover:bg-field disabled:opacity-40" disabled={index === sections.length - 1} onClick={() => commit({ ...payload, sections: moveSection(sections, index, 1) })} aria-label="move down">↓</button>
                <button className="rounded px-1.5 py-0.5 text-[11px] text-ink-3 hover:bg-field" onClick={() => commit({ ...payload, sections: removeSection(sections, index) })} aria-label="remove section">remove</button>
              </span>
            </div>
            {section.kind === "pin" ? (
              <div className="mt-2">
                <p className="text-[12.5px] font-medium text-ink">{section.captured ? section.captured.title : pinTitles[index] ?? "Shared object"}</p>
                {section.captured && (
                  <p className="mt-1 text-[11px] leading-[1.5] text-ink-3">Frozen capture from {new Date(section.captured.captured_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. The original belongs to the author, so this section always shows what you evaluated.</p>
                )}
                <input
                  className="mt-1.5 w-full rounded-[7px] border border-line bg-field px-2 py-1 text-[12px] text-ink-2"
                  placeholder="A note the recipient reads with this section"
                  maxLength={280}
                  value={section.note ?? ""}
                  onChange={(event) => commit({ ...payload, sections: updatePinNote(sections, index, event.target.value) })}
                />
                {stalePins[index] && (
                  <p className="mt-1.5 text-[11px] leading-[1.5] text-ink-3">The source has been edited since this section was added. Sharing captures its current state.</p>
                )}
              </div>
            ) : (
              <div className="mt-2 space-y-1.5">
                <input
                  className="w-full rounded-[7px] border border-line bg-field px-2 py-1 text-[12.5px] font-semibold text-ink"
                  placeholder="Heading"
                  maxLength={200}
                  value={section.heading ?? ""}
                  onChange={(event) => commit({ ...payload, sections: updateTextSection(sections, index, { heading: event.target.value }) })}
                />
                <textarea
                  className="w-full rounded-[7px] border border-line bg-field px-2 py-1.5 text-[12.5px] leading-[1.6] text-ink-2"
                  rows={3}
                  maxLength={4000}
                  placeholder="Narrative the recipient reads as prose."
                  value={section.body}
                  onChange={(event) => commit({ ...payload, sections: updateTextSection(sections, index, { body: event.target.value }) })}
                />
              </div>
            )}
            <button
              className="mt-2 text-[11px] text-ink-3 underline decoration-line underline-offset-2 hover:text-ink"
              onClick={() => commit({ ...payload, sections: insertTextSection(sections, index + 1) })}
            >
              add text below
            </button>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button variant="accent" size="sm" disabled={!composeReady(sections) || share.phase === "minting"} onClick={shareReport}>
          {share.phase === "minting" ? "Sharing…" : share.phase === "minted" ? "Share updated" : "Share report"}
        </Button>
        {!composeReady(sections) && <span className="text-[11px] text-ink-3">A report needs at least one pinned object before it can be shared.</span>}
        {share.phase === "minted" && (
          <span className="flex items-center gap-2">
            <input readOnly className="w-[300px] rounded-[7px] border border-line bg-field px-2 py-1 font-mono text-[11px] text-ink-2" value={share.link} onFocus={(event) => event.target.select()} />
            <button className="text-[11.5px] text-ink-2 underline decoration-line underline-offset-2 hover:text-ink" onClick={() => copyToClipboard(share.link, () => setShare((current) => current.phase === "minted" ? { ...current, copied: true } : current))}>
              {share.copied ? "copied" : "copy"}
            </button>
          </span>
        )}
        {share.phase === "error" && <span className="text-[11px] text-red">The share did not go through. Your edits are untouched; try again.</span>}
        {syncNote && <span className="text-[11px] text-red">{syncNote}</span>}
      </div>
    </main>
  );
}
