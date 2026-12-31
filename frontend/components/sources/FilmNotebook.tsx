"use client";

import { useState, type FormEvent } from "react";
import { NotebookIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { mintObject } from "@/lib/objects-client";
import { openWorkLocation } from "@/lib/open-work";
import { selectedProjectId } from "@/lib/project-selection";
import { maxClips, scoutingCells, type Clip } from "./film";
import { fieldClass } from "./SourceFields";

type Props = { clips: Clip[]; projectId: string; title: string };

function NotebookForm({ clips, projectId, title, busy, setBusy }: Props & { busy: boolean; setBusy: (busy: boolean) => void }) {
  const [name, setName] = useState(title);
  const [chosen, setChosen] = useState(() => new Set(clips.map(clip => clip.source.id)));
  const [error, setError] = useState("");
  const count = chosen.size;
  function changeSelection(next: Set<string>) {
    setError("");
    setChosen(next);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !count || count > maxClips || !name.trim()) return;
    const form = event.currentTarget;
    setError("");
    setBusy(true);
    try {
      if (selectedProjectId() !== projectId) throw new Error("The project changed. Reopen Scouting in the original project.");
      const cells = scoutingCells(clips.filter(clip => chosen.has(clip.source.id)), new Date());
      const saved = await mintObject("notebook", name.trim(), { cells }).catch(() => {
        throw new Error("Couldn’t confirm the save. Check Notebooks before trying again.");
      });
      if (form.isConnected && selectedProjectId() === projectId) openWorkLocation("notebooks", "nb", saved.object_id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save the notebook.");
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={create} className="grid min-w-0 gap-4">
    <div>
      <DialogTitle className="font-head text-section leading-7 font-semibold">Scouting notebook</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">
        Save each note with its timecode, video link or filename, and source version.
      </DialogDescription>
    </div>
    <label className={fieldClass}>Notebook title
      <TextField required maxLength={160} value={name} readOnly={busy} onChange={event => setName(event.target.value)} />
    </label>
    <fieldset className="min-w-0" disabled={busy}>
      <legend className="sr-only">Clips to include</legend>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-meta">
        <span role="status">{count} of {clips.length} selected</span>
        <Button variant="quiet" size="sm" onClick={() => changeSelection(count === clips.length ? new Set() : new Set(clips.map(clip => clip.source.id)))}>
          {count === clips.length ? "Clear all" : "Select all"}
        </Button>
      </div>
      {count > maxClips && <p className="mb-2 text-meta text-ink-2" role="status">Choose up to {maxClips} clips per notebook.</p>}
      <div className="max-h-[min(16rem,30dvh)] divide-y divide-line overflow-y-auto overscroll-contain border-y border-line">
        {clips.map(({ source, file }) => <label key={source.id} className="flex min-h-11 items-start gap-3 px-2 py-3 text-ui hover:bg-hover">
          <Checkbox checked={chosen.has(source.id)} onChange={event => {
            const next = new Set(chosen);
            if (event.target.checked) next.add(source.id);
            else next.delete(source.id);
            changeSelection(next);
          }} />
          <span className="shrink-0 text-ink-2 tabular-nums">{source.selection}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="line-clamp-2" title={source.title}>{source.title}</span>
            {file && <bdi className="line-clamp-2 text-meta text-ink-2" title={file.file_name}>{file.file_name}</bdi>}
          </span>
        </label>)}
      </div>
    </fieldset>
    {error && <p role="alert" className="text-ui text-red">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <DialogClose asChild><Button variant="quiet" disabled={busy}>Cancel</Button></DialogClose>
      <Button variant="accent" type="submit" loading={busy} disabled={!count || count > maxClips || !name.trim()}>Create notebook</Button>
    </div>
  </form>;
}

export function FilmNotebook({ loading, ...props }: Props & { loading: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogTrigger asChild><Button disabled={loading || !props.clips.length} className="@max-sm:px-2">
      <NotebookIcon size={20} aria-hidden="true" className="@max-xs:hidden" />Create notebook
    </Button></DialogTrigger>
    <DialogContent className="p-4 sm:p-6">
      <NotebookForm {...props} busy={busy} setBusy={setBusy} />
    </DialogContent>
  </Dialog>;
}
