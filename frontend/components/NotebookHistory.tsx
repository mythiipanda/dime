"use client";

import { useEffect, useRef, useState } from "react";
import { CaretLeftIcon, CaretRightIcon, ClockCounterClockwiseIcon, XIcon } from "@phosphor-icons/react";
import { previewNotebookVersion, restoreNotebookVersion } from "@/lib/notebook-store";
import { notebookMarkdown, type Notebook } from "@/lib/notebooks";
import { listObjectVersions, ObjectRevisionConflict, type ObjectVersion } from "@/lib/objects-client";
import { NotebookMarkdown } from "./notebooks/NotebookMarkdown";
import { Button } from "./ds/Button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";
import type { NotebookEditor } from "./useNotebookEditor";

const actions = { create: "Created", edit: "Edited", share: "Shared", checkpoint: "Saved", fork: "Duplicated", migration: "Earlier save", restore: "Restored" };
const author = { user: "You", agent: "Dime", system: "Earlier history" };

function versionLabel(version: ObjectVersion) {
  const event = version.restored_from_seq ? "Restored version " + version.restored_from_seq : actions[version.trigger];
  const captured = new Date(version.captured_at);
  const date = captured.toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    year: captured.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
  return [event, author[version.actor], date].join(" · ");
}

export function NotebookHistory({ editor, disabled }: { editor: NotebookEditor; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof listObjectVersions>>>();
  const [selected, setSelected] = useState<ObjectVersion>();
  const [preview, setPreview] = useState<Notebook>();
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const back = useRef<HTMLButtonElement>(null);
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

  function toggle(next: boolean) {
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
  return <Dialog open={open} onOpenChange={next => { if (!restoring) toggle(next); }}>
    <DialogTrigger asChild>
      <Button variant="quiet" size="sm" disabled={disabled || editor.status === "conflict"}>
        <ClockCounterClockwiseIcon size={16} aria-hidden="true" />History
      </Button>
    </DialogTrigger>
    <DialogContent className="flex flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-line-soft p-6">
        <div>
          <DialogTitle className="font-head text-body font-bold">Version history</DialogTitle>
          <DialogDescription className="mt-1 text-meta text-ink-2">Restoring saves a new version and keeps all later edits in history.</DialogDescription>
        </div>
        <DialogClose asChild><Button variant="quiet" size="icon" aria-label="Close version history" disabled={restoring}><XIcon size={16} aria-hidden="true" /></Button></DialogClose>
      </div>
      {selected && <div className="px-3 pt-2">
        <Button ref={back} variant="quiet" size="sm" disabled={restoring} onClick={() => { setSelected(undefined); setPreview(undefined); }}>
          <CaretLeftIcon size={16} aria-hidden="true" />All versions
        </Button>
      </div>}
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        {loading ? <p role="status" className="p-6 text-ui text-ink-2">Loading version history…</p> :
          error ? <div role="alert" className="space-y-3 p-6 text-ui"><p>{error}</p>
            <Button size="sm" onClick={() => { setSelected(undefined); setPreview(undefined); setRetry(value => value + 1); }}>Reload history</Button>
          </div> :
          selected && preview ? <div className="min-w-0 space-y-3 px-4 py-4 [overflow-wrap:anywhere]">
            <p className="text-meta text-ink-3">Version {selected.seq} · {versionLabel(selected)}</p>
            <NotebookMarkdown>{notebookMarkdown(preview, "history")}</NotebookMarkdown>
          </div> :
          history?.versions.length ? <ol className="divide-y divide-line-soft">
            {history.versions.map(version => <li key={version.seq}>
              <button type="button" onClick={() => setSelected(version)} className="flex min-h-14 w-full items-center justify-between gap-2 px-4 py-3 text-left text-ui hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
                <span className="min-w-0">
                  <span className="block truncate font-medium">Version {version.seq} · {version.title}</span>
                  <span className="mt-1 block text-meta text-ink-2">{versionLabel(version)}</span>
                </span>
                {version.revision === history.revision && <span className="ml-auto text-meta font-medium text-accent-ink">Current</span>}
                <CaretRightIcon size={16} aria-hidden="true" className="shrink-0 text-ink-3" />
              </button>
            </li>)}
          </ol> : <p className="p-6 text-ui text-ink-2">No versions yet.</p>}
      </div>
      {preview && !error && !isCurrent && <div className="flex justify-end border-t border-line-soft px-4 py-3">
        <Button variant="accent" size="sm" loading={restoring} onClick={() => void restore()}>Restore this version</Button>
      </div>}
    </DialogContent>
  </Dialog>;
}
