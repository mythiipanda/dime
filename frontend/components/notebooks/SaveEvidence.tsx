"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { PushPinIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { ProjectIndex } from "@/components/shell/useProjects";
import { projectItems, type Project } from "@/lib/analyst-projects";
import { evidenceCells, type Evidence } from "@/lib/notebook-evidence";
import { listStoredNotebooks, loadStoredNotebook, saveNotebookSelection, type StoredNotebookRef } from "@/lib/notebook-store";
import { openWorkLocation } from "@/lib/open-work";
import type { SourceSnapshot } from "@/lib/integrations";
import type { NotebookCell } from "@/lib/notebooks";
import { evaluateAnalysis } from "@/lib/table-analysis";
import { selectedProjectId } from "@/lib/project-selection";
import { toolEvidence } from "@/lib/tool-evidence";
import type { ViewContext } from "@/lib/view-context";

type Calculation = { title: string; source: SourceSnapshot; cells: () => NotebookCell[] };
type Selection = Evidence | Calculation;
const SaveContext = createContext<((evidence: Selection) => void) | null>(null);

export function useSaveEvidence() {
  return useContext(SaveContext);
}

export function PinSelection({ selection, label }: { selection: ViewContext; label: string }) {
  const save = useSaveEvidence();
  const evidence = save && toolEvidence(selection);
  if (!save || !evidence) return null;
  return <Button size="sm" variant="quiet" aria-label="Save to notebook" title="Save to notebook" className="pin-selection"
    onClick={() => save({ ...evidence, body: evidence.body.split("\n").join("  \n"), origin: label })}>
    <PushPinIcon size={16} aria-hidden="true" /><span>Save to notebook</span>
  </Button>;
}

export function SaveAnalysis({ disabled, ...analysis }: Calculation & { disabled?: boolean }) {
  const save = useSaveEvidence();
  return <Button size="sm" variant="primary" aria-label="Save dashboard" disabled={disabled || !save}
    onClick={() => save?.(analysis)}>
    <span>Save<span className="hidden @xs:inline"> dashboard</span></span>
  </Button>;
}

export async function projectNotebooks(project: Project, projects: Project[], signal: AbortSignal) {
  const belongs = projectItems(project, projects, "object");
  return (await listStoredNotebooks({ signal })).filter(item => belongs(item.object_id));
}

export function NotebookDestination({ books, value, onChange, disabled }: {
  books: StoredNotebookRef[]; value: string; onChange: (id: string) => void; disabled: boolean;
}) {
  const id = useId();
  return <div className="grid min-w-0 gap-2 text-ui">
    <span id={id}>Notebook</span>
    <Select aria-labelledby={id} disabled={disabled} value={value} onValueChange={onChange}
      contentClassName="[&_.truncate]:whitespace-normal [&_.truncate]:[overflow-wrap:anywhere] [&_[role=option]]:shrink-0"
      options={[{ value: "", label: "New notebook" }, ...books.map(item => ({ value: item.object_id, label: item.title }))]} />
  </div>;
}

type Capture = { evidence: Selection; captured: Date; project: Project; projects: Project[] };

export function EvidenceProvider({ children, index }: { children: ReactNode; index: ProjectIndex }) {
  const [draft, setDraft] = useState<Capture>();
  const trigger = useRef<HTMLElement | null>(null);
  const project = index.current;
  const start = (evidence: Selection) => {
    if (!project) return;
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDraft({ evidence, captured: new Date(), project, projects: index.projects });
  };
  return <SaveContext.Provider value={project ? start : null}>
    {children}
    {draft && draft.project.id === project?.id && <SaveDialog draft={draft} close={() => setDraft(undefined)}
      restoreFocus={() => trigger.current?.focus()} />}
  </SaveContext.Provider>;
}

function SaveDialog({ draft, close, restoreFocus }: { draft: Capture; close: () => void; restoreFocus: () => void }) {
  const { project, projects, evidence, captured } = draft;
  const calculation = "cells" in evidence;
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const [books, setBooks] = useState<StoredNotebookRef[]>();
  const [target, setTarget] = useState("");
  const [name, setName] = useState(evidence.title.slice(0, 160));
  const [pin, setPin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void projectNotebooks(project, projects, controller.signal).then(available => {
      if (controller.signal.aborted) return;
      setBooks(available);
      setTarget(calculation ? "" : available[0]?.object_id ?? "");
    }).catch(() => { if (!controller.signal.aborted) setError("Couldn’t load notebooks."); });
    return () => controller.abort();
  }, [project, projects, retry, calculation]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!books || pending.current || (!target && !name.trim())) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const chosen = calculation ? evidence.cells() : evidenceCells(evidence, pin, captured);
      const current = target ? await loadStoredNotebook(target) : null;
      const additions = calculation ? await evaluateAnalysis(evidence.source, chosen, request.signal, setWaiting) : chosen;
      request.signal.throwIfAborted();
      if (selectedProjectId() !== project.id) throw new Error("The project changed. Reopen the selection to save it.");
      const title = current?.title ?? name.trim();
      const id = await saveNotebookSelection(title, additions, current);
      window.dispatchEvent(new Event("dime:work-changed"));
      if (request.signal.aborted) return;
      close();
      if (calculation) {
        openWorkLocation("dashboards", "nb", id);
        return;
      }
      toast.success(`Saved to ${title}`, { action: {
        label: pin ? "View dashboard" : "Open notebook",
        onClick: () => openWorkLocation(pin ? "dashboards" : "notebooks", "nb", id),
      } });
    } catch (cause) {
      if (!request.signal.aborted)
        setError(cause instanceof Error ? cause.message : "Couldn’t save this selection. Check the connection and try again.");
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="p-4 sm:p-6" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <DialogTitle className="text-body font-semibold">{calculation ? "Save dashboard" : "Save to notebook"}</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2 [overflow-wrap:anywhere]">
        {calculation
          ? <>Save the calculations in an editable notebook using {evidence.source.title}, version {evidence.source.revision}.</>
          : <>Save this snapshot in {project.name} as a dated note.</>}
      </DialogDescription>
      <form onSubmit={submit} className="mt-4 grid min-w-0 gap-4 text-ui">
        {!calculation && <div className="max-h-48 overflow-auto rounded-control bg-inset p-3" tabIndex={0} role="region" aria-label="Evidence preview">
          <strong className="block break-words font-medium">{evidence.title}</strong>
          <p className="mt-2 whitespace-pre-wrap break-words text-ink-2">{evidence.body}</p>
        </div>}
        {books && books.length > 0 && <div className="grid min-w-0 gap-2">
          <NotebookDestination books={books} value={target} onChange={setTarget} disabled={busy} />
          {calculation && target && <p className="text-meta text-ink-2">Adds the new results below the existing tiles. History keeps the previous version.</p>}
        </div>}
        {books && !target && <label className="grid gap-2">{calculation ? "Name" : "New notebook name"}
          <TextField autoFocus={calculation} onFocus={event => event.target.select()} value={name} onChange={event => setName(event.target.value)} maxLength={160} required disabled={busy} />
        </label>}
        {!calculation && <label className="flex items-center gap-2"><Checkbox checked={pin} onChange={event => setPin(event.target.checked)} disabled={busy} />Pin to dashboard</label>}
        {waiting > 0 && <p role="status" className="text-ink-2">The server is busy. Saving will resume in up to {waiting} seconds.</p>}
        {error && <p role="alert" className="text-red [overflow-wrap:anywhere]">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="quiet" onClick={() => { pending.current?.abort(); close(); }} disabled={busy && !waiting}>Cancel</Button>
          {!books && error ? <Button size="sm" onClick={() => { setError(""); setRetry(n => n + 1); }}>Retry</Button>
            : <Button size="sm" variant="primary" type="submit" disabled={!books || (!target && !name.trim())} loading={busy}>Save</Button>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
