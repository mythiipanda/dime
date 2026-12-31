"use client";

import { useEffect, useRef, useState } from "react";
import { CaretLeftIcon, CaretRightIcon, ClockCounterClockwiseIcon, XIcon } from "@phosphor-icons/react";
import { previewNotebookVersion, restoreNotebookVersion } from "@/lib/notebook-store";
import type { Notebook } from "@/lib/notebooks";
import { listObjectVersions, ObjectRevisionConflict, type ObjectVersion } from "@/lib/objects-client";
import { previousSave, versionName } from "@/lib/notebook-versions";
import { VersionChanges, VersionSnapshot } from "./notebooks/VersionChanges";
import { Button } from "./ds/Button";
import { SegmentedControl } from "./ds/SegmentedControl";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";
import type { NotebookEditor } from "./useNotebookEditor";

const actions = { create: "Created", edit: "Edited", share: "Shared", checkpoint: "Saved", fork: "Duplicated", migration: "Earlier save", restore: "Restored" };
const author = { user: "You", agent: "Dime", system: "Earlier history" };

function versionLabel(version: ObjectVersion, versions: ObjectVersion[]) {
  const original = version.restored_from_seq && versions.find(item => item.seq === version.restored_from_seq);
  const event = original ? "Restored " + versionName(original).toLowerCase() : actions[version.trigger];
  const captured = new Date(version.captured_at);
  const date = captured.toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    year: captured.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
  return [event, author[version.actor], date].join(" · ");
}

type VersionHistory = Awaited<ReturnType<typeof listObjectVersions>>;

function VersionList({ history, onSelect }: {
  history: VersionHistory;
  onSelect: (version: ObjectVersion, latest?: boolean) => void;
}) {
  const { versions, revision } = history;
  const previous = previousSave(versions, revision);
  return <>
    {previous && <div className="border-b border-line-soft px-4 py-3 sm:px-6">
      <Button size="sm" variant="secondary" data-return="latest" onClick={() => onSelect(previous, true)}>Review latest changes</Button>
    </div>}
    <ol className="divide-y divide-line-soft">
      {versions.map(version => <li key={version.seq}>
        <button type="button" onClick={() => onSelect(version)} data-return={version.seq}
          className="flex min-h-14 w-full items-center justify-between gap-2 px-4 py-3 text-left text-ui hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:px-6">
          <span className="min-w-0">
            <span className="block truncate font-medium">{versionName(version)} · {version.title}</span>
            <span className="mt-1 block text-meta text-ink-2">{versionLabel(version, versions)}</span>
          </span>
          {version.revision === revision && <span className="ml-auto text-meta font-semibold text-ink">Current</span>}
          <CaretRightIcon size={16} aria-hidden="true" className="shrink-0 text-ink-3" />
        </button>
      </li>)}
    </ol>
  </>;
}

export function NotebookHistory({ editor, disabled }: { editor: NotebookEditor; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<VersionHistory>();
  const [selected, setSelected] = useState<ObjectVersion>();
  const [preview, setPreview] = useState<Notebook>();
  const [mode, setMode] = useState<"Snapshot" | "Changes">("Snapshot");
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const back = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<number | "latest" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const { notebook, flushPendingSave, replaceNotebook, refresh } = editor;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError("");
    setLoading(true);
    const load = async () => {
      if (selected) {
        back.current?.focus();
        const snapshot = await previewNotebookVersion(selected.object_id, selected.seq);
        if (!cancelled) setPreview(snapshot);
      } else {
        const current = await flushPendingSave();
        const result = await listObjectVersions(current.id);
        if (!cancelled && result.revision !== current.revision) await refresh();
        if (!cancelled) setHistory(result);
      }
    };
    void load().catch(() => {
      if (!cancelled) setError("Couldn’t load this history. Check your connection and try again.");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, selected, flushPendingSave, refresh, retry]);

  useEffect(() => {
    if (!open || loading || selected || !history || returnTo.current === null) return;
    list.current?.querySelector<HTMLButtonElement>(`[data-return="${returnTo.current}"]`)?.focus();
    returnTo.current = null;
  }, [history, open, loading, selected]);

  function show(version: ObjectVersion, latest = false) {
    returnTo.current = latest ? "latest" : version.seq;
    setMode(latest ? "Changes" : "Snapshot");
    setSelected(version);
    setLoading(true);
  }

  function allVersions() {
    setSelected(undefined);
    setPreview(undefined);
    setLoading(true);
  }

  function toggle(next: boolean) {
    returnTo.current = null;
    setOpen(next);
    setHistory(undefined);
    setPreview(undefined);
    setSelected(undefined);
    setError("");
  }

  async function restore() {
    if (!selected || !history || !preview || !notebook) return;
    setRestoring(true);
    setError("");
    try {
      const restored = await restoreNotebookVersion(notebook.id, selected.seq, history.revision);
      replaceNotebook(restored);
      toggle(false);
    } catch (error) {
      setError(error instanceof ObjectRevisionConflict
        ? "A newer version was saved. Review the latest version before restoring."
        : "Couldn’t restore this version. Check your connection and try again.");
    } finally {
      setRestoring(false);
    }
  }

  if (!notebook) return null;
  const isCurrent = selected?.revision === history?.revision;
  const stale = history && !loading && notebook.revision !== history.revision;
  return <Dialog open={open} onOpenChange={next => { if (!restoring) toggle(next); }}>
    <DialogTrigger asChild>
      <Button variant="quiet" size="sm" disabled={disabled || editor.status === "conflict"}>
        <ClockCounterClockwiseIcon size={16} aria-hidden="true" />History
      </Button>
    </DialogTrigger>
    <DialogContent className="update-dialog">
      <header className="flex items-start justify-between gap-3">
        <div>
          <DialogTitle className="font-head text-body font-semibold">Version history</DialogTitle>
          <DialogDescription className="mt-1 text-meta text-ink-2">Restoring saves a new version. Later edits stay in history.</DialogDescription>
        </div>
        <DialogClose asChild><Button variant="quiet" size="icon" aria-label="Close version history" disabled={restoring}><XIcon size={16} aria-hidden="true" /></Button></DialogClose>
      </header>
      {selected && <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 sm:px-6">
        <Button ref={back} variant="quiet" className="-ml-2" size="sm" disabled={restoring} onClick={allVersions}>
          <CaretLeftIcon size={16} aria-hidden="true" />All versions
        </Button>
        {!isCurrent && !error && !stale && <SegmentedControl label="Version view" options={["Snapshot", "Changes"]}
          value={mode} onChange={setMode} disabled={restoring} />}
      </div>}
      <div ref={list} key={selected ? mode : "list"} role={selected ? "region" : undefined}
        tabIndex={selected && preview && !error && !stale ? 0 : undefined}
        aria-label={selected ? mode === "Snapshot" ? versionName(selected) : "Version changes" : undefined}
        className="min-h-0 overflow-y-auto overscroll-contain border-t border-line-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
        {loading ? <p role="status" className="p-6 text-ui text-ink-2">Loading version history…</p> :
          error || stale ? <div role="alert" className="space-y-3 p-6 text-ui">
            <p>{error || "A newer version was saved. Reload history to compare with the latest version."}</p>
            <Button size="sm" onClick={() => { allVersions(); setRetry(value => value + 1); }}>Reload history</Button>
          </div> :
          selected && preview && history ? <div className="min-w-0 px-4 sm:px-6 [overflow-wrap:anywhere]">
            {mode === "Changes" ? <VersionChanges before={preview} after={notebook} labels={[versionName(selected), "Version " + history.revision]} /> :
              <div className="space-y-2 pt-4">
                <p className="text-meta text-ink-2">{versionName(selected)} · {versionLabel(selected, history.versions)}</p>
                <VersionSnapshot book={preview} />
              </div>}
          </div> :
          history?.versions.length ? <VersionList history={history} onSelect={show} /> :
            <p className="p-6 text-ui text-ink-2">No versions yet.</p>}
      </div>
      {selected && preview && !error && !stale && !isCurrent && <footer className="border-t border-line-soft">
        <Button variant="accent" size="sm" loading={restoring} onClick={() => void restore()}>
          {mode === "Changes" ? "Restore " + versionName(selected).toLowerCase() : "Restore this version"}
        </Button>
      </footer>}
    </DialogContent>
  </Dialog>;
}
