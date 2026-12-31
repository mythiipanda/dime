"use client";

import { useState, type FormEvent } from "react";
import { CaretDownIcon, CheckIcon, FolderIcon, PencilSimpleIcon, PlusIcon } from "@phosphor-icons/react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@ui-sdk/react/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import type { ProjectIndex } from "./useProjects";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function ProjectMenu({ index, heading = false }: { index: ProjectIndex; heading?: boolean }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<"new" | "rename" | null>(null);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { projects, current, save, choose } = index;
  if (!projects.length) return null;

  const searchable = projects.length > 6;
  const choices = searchable && open ? [...projects].sort((a, b) =>
    Number(b.id === current?.id) - Number(a.id === current?.id) || collator.compare(a.name, b.name)) : projects;

  function select(id: string) {
    const project = projects.find(item => item.id === id);
    if (!project) return;
    setOpen(false);
    if (current?.id !== id) choose(project);
  }

  function projectLabel(project: ProjectIndex["projects"][number]) {
    return <>
      <FolderIcon size={16} aria-hidden="true" />
      <span className={searchable ? "min-w-0 line-clamp-2 [overflow-wrap:anywhere]" : "truncate"}>{project.name}</span>
      {current?.id === project.id && <CheckIcon size={16} aria-hidden="true" className="ml-auto" />}
    </>;
  }

  function start(mode: typeof edit) {
    setEdit(mode);
    setName(mode === "rename" ? current?.name ?? "" : mode === "new" ? query.trim().slice(0, 120) : "");
    setQuery("");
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
      {heading ? <button type="button" className="project-title" title={current?.name} aria-label={`Switch project, ${current?.name ?? "unavailable"}`}>
        <FolderIcon size={24} weight="duotone" aria-hidden="true" />
        <span className="line-clamp-2">{current?.name ?? "Choose project"}</span>
        <CaretDownIcon size={16} aria-hidden="true" />
      </button> : <Button size="sm" variant="quiet" className="project-switcher" aria-label={`Switch project, ${current?.name ?? 'unavailable'}`}>
        <FolderIcon size={16} aria-hidden="true" />
        <span className="truncate">{current?.name ?? "Choose project"}</span>
        <CaretDownIcon size={16} aria-hidden="true" />
      </Button>}
    </PopoverTrigger>
    <PopoverContent align="start" className="project-menu" aria-label="Projects" onOpenAutoFocus={event => {
      if (searchable && window.matchMedia("(pointer: coarse)").matches && event.target instanceof HTMLElement) {
        event.preventDefault();
        event.target.focus({ preventScroll: true });
      }
    }}>
      {edit ? <form className="grid gap-3 p-2" onSubmit={submit}>
        <label htmlFor="project-name" className="font-medium">{edit === "rename" ? "Rename project" : "New project"}</label>
        <TextField id="project-name" autoFocus required maxLength={120} placeholder="Project name" value={name} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} />
        {error && <p className="text-meta text-red" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="quiet" size="sm" disabled={saving} onClick={() => start(null)}>Cancel</Button>
          <Button type="submit" variant="primary" size="sm" disabled={!name.trim()} loading={saving}>{edit === "rename" ? "Save" : "Create project"}</Button>
        </div>
      </form> : <>
        {searchable ? <Command className="flex min-h-0 flex-col" filter="contains" query={query}
          onQueryChange={setQuery} onAction={select} autoHighlight loop>
          <CommandInput render={<TextField />} placeholder="Find a project" aria-label="Find a project" className="shrink-0" />
          <CommandList className="mt-2 max-h-64 min-h-0 overflow-y-auto overscroll-contain" aria-label="Projects">
            {choices.map(project => <CommandItem
              key={project.id} value={project.id} label={project.name} title={project.name}
              aria-current={project.id === current?.id || undefined} tabIndex={-1} render={<button type="button" />}
              className={state => `project-choice${state.highlighted ? " bg-hover" : ""}`}>
              {projectLabel(project)}
            </CommandItem>)}
          </CommandList>
          <CommandEmpty className="empty:hidden p-3 text-meta text-ink-2">No matching projects</CommandEmpty>
        </Command> : <>
          <p className="px-3 py-1 text-meta font-medium text-ink-2">Projects</p>
          {projects.map(project => <Button key={project.id} variant="quiet" title={project.name}
            aria-current={project.id === current?.id || undefined} onClick={() => select(project.id)}>
            {projectLabel(project)}
          </Button>)}
        </>}
        <hr className="mx-2 my-1 border-line" />
        <Button variant="quiet" onClick={() => start("new")}><PlusIcon size={16} aria-hidden="true" />New project</Button>
        {current && <Button variant="quiet" onClick={() => start("rename")}><PencilSimpleIcon size={16} aria-hidden="true" />Rename project</Button>}
      </>}
    </PopoverContent>
  </Popover>;
}
