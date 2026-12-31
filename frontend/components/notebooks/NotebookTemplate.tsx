"use client";

import { useEffect, useId, useRef, useState } from "react";
import { downloadText } from "@/lib/download";
import { listSources, type SourceSummary } from "@/lib/integrations";
import { saveNotebookSelection } from "@/lib/notebook-store";
import { makeTemplate, readTemplate, templateCells, TEMPLATE_LIMIT, writeTemplate, type NotebookTemplate, type TableChoice } from "@/lib/notebook-template";
import type { Notebook } from "@/lib/notebooks";
import { notifyProjectItemsChanged, selectedProjectId } from "@/lib/project-selection";
import { Button } from "../ds/Button";
import { SourceForm } from "../sources/SourceForm";
import { Checkbox } from "../ds/Checkbox";
import { QuietDetails } from "../ds/QuietDetails";
import { Select } from "../ds/Select";
import { TextField } from "../ds/TextField";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

function ReviewCells({ template }: { template: NotebookTemplate }) {
  const tiles = template.cells.filter(cell => cell.dashboard).length;
  const count = template.cells.length;
  return <QuietDetails className="mt-0 any-pointer-coarse:[&>summary]:min-h-11" label={`Review ${count} ${count === 1 ? "cell" : "cells"}${tiles ? ` · ${tiles} ${tiles === 1 ? "tile" : "tiles"}` : ""}`}>
    <ol className="divide-y divide-line-soft">
      {template.cells.map((cell, index) => <li key={index} className="py-3 [overflow-wrap:anywhere]">
        <p className="mb-1 text-meta font-medium">
          {index + 1}. {cell.kind === "sql" ? "SQL" : cell.kind === "markdown" ? "Note" : "Question"}
          {cell.dashboard && ` · ${cell.dashboard.title}`}
        </p>
        <pre className="whitespace-pre-wrap text-meta text-ink-2">{cell.source}</pre>
      </li>)}
    </ol>
  </QuietDetails>;
}

function NameField({ title, onChange, label }: { title: string; onChange: (value: string) => void; label: string }) {
  return <label className="grid min-w-0 gap-1">
    <span className="ds-field-label">{label}</span>
    <TextField maxLength={160} value={title} onChange={event => onChange(event.target.value)} />
  </label>;
}

function prepare(book: Notebook, includeText: boolean) {
  try { return { template: makeTemplate(book, includeText) }; }
  catch (cause) { return { error: cause instanceof Error ? cause.message : "Couldn’t prepare this template." }; }
}

export function ExportTemplate({ book, onClose, returnFocus }: {
  book: Notebook; onClose: () => void; returnFocus: () => void;
}) {
  const hasSql = book.cells.some(cell => cell.kind === "sql" && cell.source.trim());
  const [includeText, setIncludeText] = useState(!hasSql);
  const [title, setTitle] = useState(book.title.trim() || "Untitled notebook");
  const [labels, setLabels] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const { template, error: problem } = prepare(book, includeText);
  const inputs = template?.inputs.map((input, index) => ({ ...input, title: labels[index] ?? input.title })) ?? [];

  function download() {
    if (!template) return;
    try {
      const text = writeTemplate({ ...template, title: title.trim(), inputs });
      downloadText(title.trim().slice(0, 80) + ".dime.json", text, "application/json");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t download the template. Try again.");
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="grid gap-4 p-4 sm:p-6" onCloseAutoFocus={event => { event.preventDefault(); returnFocus(); }}>
      <div>
        <DialogTitle className="text-body font-semibold">Download template</DialogTitle>
        <DialogDescription className="mt-1 text-ui text-ink-2">
          Check table names and query filters before sharing. The template includes your queries and layout. Files and results stay here.
        </DialogDescription>
      </div>
      <NameField label="Template name" title={title} onChange={setTitle} />
      {inputs.map((input, index) => <NameField key={index}
        label={`Table ${index + 1} name${input.revision ? ` · v${input.revision}` : ""}`}
        title={input.title} onChange={value => setLabels({ ...labels, [index]: value })} />)}
      {hasSql && book.cells.some(cell => cell.kind !== "sql" && cell.source.trim()) &&
        <label className="group flex min-h-11 cursor-pointer items-center gap-2 text-ui sm:min-h-8">
          <Checkbox checked={includeText} onChange={event => { setIncludeText(event.target.checked); setError(""); }} />
          Include notes and questions
        </label>}
      {template && <ReviewCells template={template} />}
      {(problem || error) && <p role="alert" className="text-ui text-red">{problem || error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
        <Button variant="accent" disabled={!template || !title.trim() || inputs.some(input => !input.title.trim())} onClick={download}>Download</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function SourcePicker({ label, sources, choice, onChange }: {
  label: string; sources: SourceSummary[]; choice?: TableChoice; onChange: (choice: TableChoice) => void;
}) {
  const id = useId();
  return <div className="flex min-w-0 items-end gap-2">
    <div className="grid min-w-0 flex-1 gap-1">
      <span id={id} className="ds-field-label [overflow-wrap:anywhere]">{label}</span>
      <Select aria-labelledby={id} value={choice?.source.id ?? ""} placeholder="Choose source"
        title={choice?.source.title} contentClassName="min-w-[min(24rem,calc(100vw-2rem))] [&_.truncate]:whitespace-normal [&_.truncate]:[overflow-wrap:anywhere]"
        options={sources.map(source => ({ value: source.id, label: source.revision === 1 ? `${source.title} · v1` : source.title }))}
        onValueChange={value => {
          const source = sources.find(item => item.id === value);
          if (source) onChange({ source, revision: source.revision });
        }} />
    </div>
    {choice && choice.source.revision > 1 && <label className="grid w-24 shrink-0 gap-1">
      <span className="ds-field-label">Version</span>
      <TextField aria-label={`Version for ${label}`} type="number" inputMode="numeric" min={1} max={choice.source.revision}
        value={choice.revision || ""} onChange={event => onChange({ ...choice, revision: Number(event.target.value) })} />
    </label>}
  </div>;
}

export function ImportTemplate({ projectId, projectName, onOpen, onDashboard }: {
  projectId: string; projectName?: string; onOpen: (id: string) => void; onDashboard?: (id: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [template, setTemplate] = useState<NotebookTemplate>();
  const [title, setTitle] = useState("");
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [choices, setChoices] = useState<TableChoice[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(selected: File) {
      if (selected.size > TEMPLATE_LIMIT) throw new Error("Choose a template smaller than 250 KB.");
      const value = readTemplate(await selected.text());
      signal.throwIfAborted();
      const available = value.inputs.length ? await listSources(projectId, signal) : [];
      signal.throwIfAborted();
      setSources(available.filter(source => source.project_id === projectId && source.columns.length));
      setTitle(value.title);
      setTemplate(value);
    }
    void load(file).catch(cause => {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t open this file. Choose another template.");
    });
    return () => controller.abort();
  }, [file, projectId]);

  const needsSources = !!template?.inputs.length && !sources.length;
  const hasDashboard = onDashboard && template?.cells.some(cell => cell.dashboard && cell.kind === "sql");
  async function create() {
    if (!template || saving) return;
    setSaving(true);
    setError("");
    try {
      if (selectedProjectId() !== projectId) throw new Error("The project changed. Reopen the template in your project.");
      const cells = templateCells(template, projectId, choices);
      const id = await saveNotebookSelection(title.trim(), cells);
      if (projectId === selectedProjectId()) {
        if (hasDashboard) onDashboard(id);
        else onOpen(id);
      }
    } catch (cause) {
      setSaving(false);
      setError(cause instanceof Error ? cause.message : "Couldn’t create a notebook. Try again.");
    }
  }

  return <>
    <input ref={picker} hidden type="file" accept=".json,application/json" onChange={event => {
      const current = event.target.files?.[0];
      if (!current) return;
      event.target.value = "";
      setError("");
      setChoices([]);
      setTemplate(undefined);
      setFile(current);
    }} />
    <Button ref={button} size="sm" aria-haspopup="dialog" onClick={() => picker.current?.click()}>Import template</Button>
    <Dialog open={!!file} onOpenChange={open => { if (!open && !saving) setFile(undefined); }}>
      <DialogContent className="grid gap-4 p-4 sm:p-6" onCloseAutoFocus={event => { event.preventDefault(); button.current?.focus(); }}>
        <div>
          <DialogTitle className="text-body font-semibold">Import template</DialogTitle>
          <DialogDescription className="mt-1 text-ui text-ink-2 [overflow-wrap:anywhere]">
            Create a notebook{hasDashboard && " and dashboard"} in {projectName || "this project"}. You’ll review the queries before running them.
          </DialogDescription>
        </div>
        {template ? <>
          <NameField label="Notebook name" title={title} onChange={setTitle} />
          {template.inputs.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-ui font-medium">Match sources</p>
            <SourceForm projectId={projectId} trigger={<Button size="sm" disabled={saving}>Add source</Button>}
              onSaved={source => {
                notifyProjectItemsChanged();
                setSources(current => [source, ...current]);
              }} />
          </div>}
          {needsSources ? <p className="text-ui text-ink-2">Add a table to this project to match it to the template.</p> :
            template.inputs.map((input, index) =>
              <SourcePicker key={index} label={`Table ${index + 1} · ${input.title}${input.revision ? ` (v${input.revision})` : ""}`}
                sources={sources} choice={choices[index]} onChange={choice => {
                  const next = choices.slice();
                  next[index] = choice;
                  setChoices(next);
                  setError("");
                }} />)}
          <ReviewCells template={template} />
        </> : !error && <p role="status" className="text-ui text-ink-2">Reading template…</p>}
        {error && <p role="alert" className="text-ui text-red">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" disabled={saving} onClick={() => setFile(undefined)}>Cancel</Button>
          {!template && error && <Button onClick={() => picker.current?.click()}>Choose another file</Button>}
          {template && !needsSources && <Button variant="accent" loading={saving} onClick={create}
            disabled={!title.trim() || template.inputs.some((_, index) => !choices[index])}>{hasDashboard ? "Create dashboard" : "Create notebook"}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
