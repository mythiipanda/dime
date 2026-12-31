"use client";

import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import { createStoredNotebook, listStoredNotebooks, loadStoredNotebook, saveStoredNotebook, type StoredNotebookRef } from "@/lib/notebook-store";
import { openWorkLocation } from "@/lib/open-work";
import { selectedProjectId } from "@/lib/project-selection";
import { toolEvidence } from "@/lib/tool-evidence";
import type { ViewContext } from "@/lib/view-context";

const SaveContext = createContext<((evidence: Evidence) => void) | null>(null);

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

type Capture = { evidence: Evidence; captured: Date; project: Project; projects: Project[] };

export function EvidenceProvider({ children, index }: { children: ReactNode; index: ProjectIndex }) {
  const [draft, setDraft] = useState<Capture>();
  const trigger = useRef<HTMLElement | null>(null);
  const project = index.current;
  const start = (evidence: Evidence) => {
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
  const [books, setBooks] = useState<StoredNotebookRef[]>();
  const [target, setTarget] = useState("");
  const [name, setName] = useState(evidence.title.slice(0, 160));
  const [pin, setPin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const belongs = projectItems(project, projects, "object");
    void listStoredNotebooks().then(result => {
      if (cancelled) return;
      const available = result.filter(item => !item.archived && belongs(item.object_id));
      setBooks(available);
      setTarget(available[0]?.object_id ?? "");
    }).catch(() => { if (!cancelled) setError("Couldn’t load notebooks."); });
    return () => { cancelled = true; };
  }, [project, projects, retry]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!books || busy || (!target && !name.trim())) return;
    setBusy(true);
    setError("");
    try {
      const cells = evidenceCells(evidence, pin, captured);
      const current = target ? await loadStoredNotebook(target) : null;
      if ((current?.cells.length ?? 0) + cells.length > 40) throw new Error("This notebook has room for 40 cells. Choose another notebook.");
      if (selectedProjectId() !== project.id) throw new Error("The project changed. Reopen the selection to save it.");
      const saved = current ? await saveStoredNotebook({ ...current, cells: [...current.cells, ...cells] }) : await createStoredNotebook(name.trim(), cells);
      window.dispatchEvent(new Event("dime:work-changed"));
      close();
      toast.success(`Saved to ${saved.title}`, { action: {
        label: pin ? "View dashboard" : "Open notebook",
        onClick: () => openWorkLocation(pin ? "dashboards" : "notebooks", "nb", saved.id),
      } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save the selection.");
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="p-6" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <DialogTitle className="text-body font-semibold">Save to notebook</DialogTitle>
      <DialogDescription className="mt-1 break-words text-ui text-ink-2">Save this snapshot in {project.name} as a dated note.</DialogDescription>
      <form onSubmit={submit} className="mt-4 grid min-w-0 gap-4 text-ui">
        <div className="max-h-48 overflow-auto rounded-control bg-inset p-3" tabIndex={0} role="region" aria-label="Evidence preview">
          <strong className="block break-words font-medium">{evidence.title}</strong>
          <p className="mt-2 whitespace-pre-wrap break-words text-ink-2">{evidence.body}</p>
        </div>
        {books && books.length > 0 && <div className="grid min-w-0 gap-2">
          <span id="destination-label">Notebook</span>
          <Select id="destination-choice" aria-labelledby="destination-label destination-choice" disabled={busy} value={target} onValueChange={setTarget}
            options={[...books.map(item => ({ value: item.object_id, label: item.title })), { value: "", label: "New notebook" }]} />
        </div>}
        {books && !target && <label className="grid gap-2">New notebook name
          <TextField value={name} onChange={event => setName(event.target.value)} maxLength={160} required disabled={busy} />
        </label>}
        <label className="flex items-center gap-2"><Checkbox checked={pin} onChange={event => setPin(event.target.checked)} disabled={busy} />Pin to dashboard</label>
        {error && <p role="alert" className="text-red">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="quiet" onClick={close} disabled={busy}>Cancel</Button>
          {!books && error ? <Button size="sm" onClick={() => { setError(""); setRetry(n => n + 1); }}>Retry</Button>
            : <Button size="sm" variant="primary" type="submit" disabled={!books || (!target && !name.trim())} loading={busy}>Save</Button>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
