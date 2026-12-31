"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { NotebookIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { NotebookDestination, projectNotebooks } from "@/components/notebooks/SaveEvidence";
import type { Project } from "@/lib/analyst-projects";
import type { Notebook } from "@/lib/notebooks";
import { loadStoredNotebook, saveNotebookSelection, type StoredNotebookRef } from "@/lib/notebook-store";
import { ObjectRevisionConflict } from "@/lib/objects-client";
import { openWorkLocation } from "@/lib/open-work";
import { selectedProjectId } from "@/lib/project-selection";
import { filmReference, maxClips, scoutingCells, type Clip } from "./film";
import { fieldClass } from "./SourceFields";

type Props = { clips: Clip[]; projectId: string; projects?: Project[]; title: string };

function NotebookForm({ clips, projectId, projects, title, busy, setBusy }: Props & { busy: boolean; setBusy: (busy: boolean) => void }) {
  const [name, setName] = useState(title);
  const [chosen, setChosen] = useState(() => new Set(clips.map(clip => clip.source.id)));
  const [error, setError] = useState("");
  const [books, setBooks] = useState<StoredNotebookRef[]>();
  const [target, setTarget] = useState("");
  const [book, setBook] = useState<Notebook>();
  const [attempt, setAttempt] = useState(0);
  const [stale, setStale] = useState(false);
  const loading = !books || (!!target && (!book || stale));

  useEffect(() => {
    if (books) return;
    const project = projects?.find(item => item.id === projectId);
    if (!project || !projects) { setBooks([]); return; }
    const controller = new AbortController();
    const { signal } = controller;
    projectNotebooks(project, projects, signal).then(list => {
      if (!signal.aborted) setBooks(list);
    }).catch(() => { if (!signal.aborted) setError("Couldn’t load this project’s notebooks."); });
    return () => controller.abort();
  }, [projectId, projects, books, attempt]);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    loadStoredNotebook(target).then(current => {
      if (cancelled) return;
      if (current.id !== target || !current.revision) throw new Error("Couldn’t verify this notebook’s version.");
      setBooks(list => list?.map(item => item.object_id === target ? { ...item, title: current.title } : item));
      setBook(current);
      setStale(false);
    }).catch(cause => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : "Couldn’t open this notebook.");
    });
    return () => { cancelled = true; };
  }, [target, attempt]);

  const saved = useMemo(() => {
    const included = new Set<string>();
    if (book) for (const { source } of clips) {
      const link = filmReference(source);
      if (book.cells.some(cell => cell.kind === "markdown" && cell.source.includes(link))) included.add(source.id);
    }
    return included;
  }, [book, clips]);
  const available = clips.filter(clip => !saved.has(clip.source.id));
  const selected = available.filter(clip => chosen.has(clip.source.id));
  const count = selected.length;
  const remaining = maxClips - (book?.cells.length ?? 0);
  function changeSelection(next: Set<string>) {
    setError("");
    setChosen(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || loading || !count || count > remaining || (!target && !name.trim())) return;
    const form = event.currentTarget;
    setError("");
    setBusy(true);
    try {
      if (selectedProjectId() !== projectId) throw new Error("The project changed. Reopen Scouting in the original project.");
      const cells = scoutingCells(selected, new Date());
      const id = await saveNotebookSelection(book?.title ?? name.trim(), cells, book).catch(cause => {
        if (book) throw cause;
        throw new Error("Couldn’t confirm the save. Check Notebooks before trying again.");
      });
      window.dispatchEvent(new Event("dime:work-changed"));
      if (form.isConnected && selectedProjectId() === projectId) openWorkLocation("notebooks", "nb", id);
    } catch (cause) {
      if (cause instanceof ObjectRevisionConflict) {
        setStale(true);
        setError("The notebook changed. Reload it to review which clips to add.");
      } else setError(cause instanceof Error ? cause.message : "Couldn’t save the notebook.");
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={save} className="grid min-w-0 gap-4">
    <div>
      <DialogTitle className="font-head text-section leading-7 font-semibold">Scouting notebook</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">
        Save each note with its timecode, video link or filename, and source version.
        {clips.some(clip => clip.file) && " Local videos aren’t included."}
      </DialogDescription>
    </div>
    {!!books?.length && <NotebookDestination books={books} disabled={busy} value={target} onChange={id => {
      if (id === target) return;
      setTarget(id);
      setBook(undefined);
      setStale(false);
      setError("");
    }} />}
    {!target && <label className={fieldClass}>Notebook title
      <TextField required maxLength={160} value={name} readOnly={busy} onChange={event => setName(event.target.value)} />
    </label>}
    {loading && !error && <p role="status" className="text-meta text-ink-2">Loading {target ? "notebook" : "notebooks"}…</p>}
    {book && !stale && <p role="status" className="text-meta text-ink-2">New clips go after the existing notes. History keeps version {book.revision}.</p>}
    <fieldset className="min-w-0" disabled={busy || loading}>
      <legend className="sr-only">Clips to include</legend>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-meta">
        <span role="status">{available.length ? `${count} of ${available.length} selected` : "All clips already included"}</span>
        {!!available.length && <Button variant="quiet" size="sm" onClick={() =>
          changeSelection(count === available.length ? new Set() : new Set(available.map(clip => clip.source.id)))}>
          {count === available.length ? "Clear all" : "Select all"}
        </Button>}
      </div>
      {count > remaining && <p className="mb-2 text-meta text-ink-2" role="status">{remaining
        ? `Choose up to ${remaining} ${remaining === 1 ? "clip" : "clips"} for this notebook.`
        : "This notebook is full. Choose another notebook."}</p>}
      <div className="max-h-[min(16rem,30dvh)] divide-y divide-line overflow-y-auto overscroll-contain border-y border-line">
        {clips.map(({ source, file }) => <label key={source.id} className="flex min-h-11 items-start gap-3 px-2 py-3 text-ui hover:bg-hover">
          <Checkbox disabled={saved.has(source.id)} checked={!saved.has(source.id) && chosen.has(source.id)} onChange={event => {
            const next = new Set(chosen);
            if (event.target.checked) next.add(source.id);
            else next.delete(source.id);
            changeSelection(next);
          }} />
          <span className="shrink-0 text-ink-2 tabular-nums">{source.selection}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="line-clamp-2" title={source.title}>{source.title}</span>
            <span className="line-clamp-2 text-meta text-ink-2">
              {saved.has(source.id) && "Already included · "}v{source.revision}
              {file && <> · <bdi title={file.file_name}>{file.file_name}</bdi></>}
            </span>
          </span>
        </label>)}
      </div>
    </fieldset>
    {error && <p role="alert" className="text-ui text-red">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <DialogClose asChild><Button variant="quiet" disabled={busy}>Cancel</Button></DialogClose>
      {loading && error ? <Button onClick={() => { setError(""); setAttempt(n => n + 1); }}>
        {target ? "Reload notebook" : "Retry"}
      </Button> : <Button variant="accent" type="submit" loading={busy}
        disabled={loading || !count || count > remaining || (!target && !name.trim())}>
        {target ? "Add to notebook" : "Create notebook"}
      </Button>}
    </div>
  </form>;
}

export function FilmNotebook({ loading, ...props }: Props & { loading: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogTrigger asChild><Button disabled={loading || !props.clips.length} className="@max-sm:px-2">
      <NotebookIcon size={20} aria-hidden="true" className="@max-xs:hidden" />Save to notebook
    </Button></DialogTrigger>
    <DialogContent className="p-4 sm:p-6">
      <NotebookForm {...props} busy={busy} setBusy={setBusy} />
    </DialogContent>
  </Dialog>;
}
