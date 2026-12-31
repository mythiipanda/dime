"use client";

import { useState, type FormEvent } from "react";
import { CaretDownIcon, CheckIcon, FolderIcon, PencilSimpleIcon, PlusIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import type { ProjectIndex } from "./useProjects";

export function ProjectMenu({ index, heading = false }: { index: ProjectIndex; heading?: boolean }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<"new" | "rename" | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { projects, current, save, choose } = index;
  if (!projects.length) return null;

  function start(mode: typeof edit) {
    setEdit(mode);
    setName(mode === "rename" ? current?.name ?? "" : "");
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    try {
      await save(name.trim(), edit === "rename" ? current?.id : undefined);
      setOpen(false);
    } catch {
      setError("Couldn’t save this project. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return <Popover open={open} onOpenChange={next => {
    if (saving) return;
    if (next) start(null);
    setOpen(next);
  }}>
    <PopoverTrigger asChild>
      {heading ? <button type="button" className="project-title" aria-label={`Switch project, ${current?.name ?? "unavailable"}`}>
        <FolderIcon size={24} weight="duotone" aria-hidden="true" />
        <span>{current?.name ?? "Choose project"}</span>
        <CaretDownIcon size={16} aria-hidden="true" />
      </button> : <Button size="sm" variant="quiet" className="project-switcher" aria-label={`Switch project, ${current?.name ?? 'unavailable'}`}>
        <FolderIcon size={16} aria-hidden="true" />
        <span className="truncate">{current?.name ?? "Choose project"}</span>
        <CaretDownIcon size={16} aria-hidden="true" />
      </Button>}
    </PopoverTrigger>
    <PopoverContent align="start" className="project-menu" aria-label="Projects">
      {edit ? <form className="grid gap-3 p-2" onSubmit={submit}>
        <label htmlFor="project-name" className="font-medium">{edit === "rename" ? "Rename project" : "New project"}</label>
        <TextField id="project-name" autoFocus required maxLength={120} placeholder="Project name" value={name} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} />
        {error && <p className="text-meta text-red" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="quiet" size="sm" disabled={saving} onClick={() => start(null)}>Cancel</Button>
          <Button type="submit" variant="primary" size="sm" disabled={!name.trim()} loading={saving}>{edit === "rename" ? "Save" : "Create project"}</Button>
        </div>
      </form> : <>
        <p className="px-3 pt-1 pb-1 text-meta font-medium text-ink-2">Projects</p>
        {projects.map(project => <Button key={project.id} variant="quiet" aria-current={project.id === current?.id ? "true" : undefined} onClick={() => {
          setOpen(false);
          if (current?.id !== project.id) choose(project);
        }}>
          <FolderIcon size={16} aria-hidden="true" />
          <span className="truncate">{project.name}</span>
          {current?.id === project.id && <CheckIcon size={16} aria-hidden="true" className="ml-auto" />}
        </Button>)}
        <hr className="mx-2 my-1 border-line" />
        <Button variant="quiet" onClick={() => start("new")}><PlusIcon size={16} aria-hidden="true" />New project</Button>
        {current && <Button variant="quiet" onClick={() => start("rename")}><PencilSimpleIcon size={16} aria-hidden="true" />Rename project</Button>}
      </>}
    </PopoverContent>
  </Popover>;
}
