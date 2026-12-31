"use client";

import { useState, type ReactElement } from "react";
import { ArrowsClockwiseIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { encodeFile, fileKind, importSource, isLocalKind, refreshSource, sourceLabels, type RemoteKind, type SourceInput, type SourceSnapshot } from "@/lib/integrations";
import { areaClass, fieldClass, LinkFields, serviceOptions, SheetField } from "./SourceFields";

type Choice = "file" | "note" | "film" | RemoteKind;
const choices: { value: Choice; label: string }[] = [
  { value: "file", label: "Spreadsheet or document" },
  { value: "note", label: sourceLabels.note },
  { value: "film", label: sourceLabels.film },
  ...serviceOptions,
];

type Props = {
  projectId: string; current?: SourceSnapshot; onSaved: (source: SourceSnapshot) => void;
  initialKind?: "film" | "file"; trigger?: ReactElement;
};

function SourceEditor({ projectId, current, initialKind = "file", onSaved, onBusy }: Props & { onBusy: (busy: boolean) => void }) {
  const [kind, setKind] = useState<Choice>(current ? isLocalKind(current.kind) ? "file" : current.kind : initialKind);
  const [title, setTitle] = useState(current?.title ?? "");
  const [link, setLink] = useState(current?.url ?? "");
  const [timecode, setTimecode] = useState(current?.kind === "film" ? current.selection : "");
  const [notes, setNotes] = useState(current ? String(current.rows[0]?.notes ?? "") : "");
  const [file, setFile] = useState<File | null>(null);
  const [selection, setSelection] = useState(current?.selection ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isNote = kind === "film" || kind === "note";
  const remote = kind !== "file" && !isNote;
  const ready = !!title.trim() && (kind !== "file" || !!file) && (!isNote || !!notes.trim()) &&
    (kind !== "film" || !!timecode.trim()) && (kind === "note" || kind === "file" || !!link.trim()) && (kind !== "sheets" || !!selection.trim());

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      const url = link.trim();
      let source: SourceInput;
      if (kind === "file") {
        if (!file) throw new Error("Choose a file.");
        const format = fileKind(file.name);
        if (current && current.kind !== format) throw new Error("Choose the same file type as the saved source.");
        source = { kind: format, data: await encodeFile(file), selection: selection.trim() || undefined, url: url || undefined };
      } else if (kind === "note") source = { kind, notes, url: url || undefined };
      else if (kind === "film") source = { kind, notes, url, timecode: timecode.trim() };
      else source = { kind, url, selection: selection.trim() || undefined };
      const saved = current
        ? await refreshSource(current, { title: title.trim(), ...("data" in source ? { data: source.data } : "notes" in source ? { notes: source.notes } : {}) })
        : await importSource(projectId, title.trim(), source);
      onSaved(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this source.");
    } finally {
      onBusy(false);
      setBusy(false);
    }
  }

  return <form className="grid min-w-0 gap-4" onSubmit={event => { event.preventDefault(); void save(); }}>
    <div>
      <DialogTitle className="font-head text-lg font-bold">{current ? isNote ? "Edit notes" : "Refresh source" : "Add source"}</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">{current
        ? "Save a new version and keep the previous one."
        : "Dime can use saved sources in any of your projects. Relevant data may reach your chosen model."}</DialogDescription>
    </div>
    <fieldset disabled={busy} className="grid min-w-0 gap-4">
      {current ? <div className="text-ui [overflow-wrap:anywhere]">
        <strong>{sourceLabels[current.kind]}</strong>{link && <p className="mt-1 text-ink-2">{link}</p>}{selection && <p className="text-ink-2">{current.kind === "pdf" ? "PDF pages " : ""}{selection}</p>}
      </div> : <div className={fieldClass}>Source type
        <Select aria-label="Source type" value={kind} options={choices} onValueChange={value => {
          const choice = choices.find(item => item.value === value);
          if (!choice || choice.value === kind) return;
          if (title === file?.name.slice(0, 160)) setTitle("");
          setKind(choice.value); setFile(null); setLink(""); setSelection(""); setError("");
        }} />
      </div>}
      {kind === "file" && <div className="grid gap-3">
        <label className={fieldClass}>{current ? "Updated file" : "File"}
          <input className="min-h-10 w-full min-w-0 rounded-control border border-line p-2 text-ui file:mr-3 file:font-medium file:text-accent-ink"
            type="file" accept={current ? current.kind === "md" ? ".md,.markdown" : `.${current.kind}` : ".csv,.tsv,.xlsx,.pdf,.md,.markdown,.txt"} required onChange={event => {
              const next = event.target.files?.[0] ?? null;
              if (!current && (!title || title === file?.name.slice(0, 160))) setTitle(next?.name.slice(0, 160) ?? "");
              setFile(next); setError("");
              if (!current) setSelection("");
            }} />
          <span className="font-normal text-ink-3">Up to 512 KiB. {file
            ? /\.(pdf|md|markdown|txt)$/i.test(file.name) ? "Up to 32,000 characters of readable text." : "Use a header row, up to 1,000 data rows and 50 columns."
            : current ? `Choose another ${sourceLabels[current.kind]} file.` : "Choose a CSV, TSV, Excel (.xlsx), PDF, Markdown or plain text file."}</span>
        </label>
        {!current && file?.name.match(/\.xlsx$/i) && <SheetField selection={selection} setSelection={setSelection} />}
        {!current && file?.name.match(/\.pdf$/i) && <label className={fieldClass}>PDF pages (optional)
          <TextField aria-label="PDF pages" value={selection} maxLength={9} onChange={event => setSelection(event.target.value)} />
          <span className="font-normal text-ink-3">Choose up to 20 pages, such as 3 or 3-8. Leave blank for the whole PDF. Only selectable text is imported.</span>
        </label>}
      </div>}
      {!current && (remote ? <LinkFields kind={kind} link={link} setLink={setLink} selection={selection} setSelection={setSelection} />
        : <label className={fieldClass}>{kind === "film" ? "Video link" : "Original link (optional)"}
          <TextField type="url" maxLength={2048} required={kind === "film"} value={link} onChange={event => setLink(event.target.value)} />
        </label>)}
      {!current && kind === "film" && <label className={fieldClass}>Timecode
        <TextField required value={timecode} onChange={event => setTimecode(event.target.value)} maxLength={9} />
        <span className="font-normal text-ink-3">Use mm:ss or h:mm:ss. Dime reads your notes and leaves the video at its original link.</span>
      </label>}
      <label className={fieldClass}>Title<TextField required value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>
      {isNote && <label className={fieldClass}>Notes<textarea className={areaClass} rows={5} required value={notes} maxLength={16000} onChange={event => setNotes(event.target.value)} /></label>}
    </fieldset>
    {error && <p role="alert" className="text-ui text-red">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <DialogClose asChild><Button variant="quiet" disabled={busy}>Cancel</Button></DialogClose>
      <Button variant="accent" disabled={!ready} loading={busy} type="submit">{current ? isNote ? "Save version" : "Refresh" : "Save source"}</Button>
    </div>
  </form>;
}

export function SourceForm({ projectId, current, initialKind, trigger, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
    <DialogTrigger asChild>{trigger ?? <Button variant={current ? "secondary" : "accent"} size={current ? "sm" : "md"} disabled={!projectId}>
      {current ? current.kind === "note" || current.kind === "film" ? "Edit notes"
        : <><ArrowsClockwiseIcon size={20} aria-hidden="true" />Refresh</>
        : <><PlusIcon size={20} aria-hidden="true" />Add source</>}
    </Button>}</DialogTrigger>
    <DialogContent className="p-4 sm:p-6"><SourceEditor projectId={projectId} current={current} initialKind={initialKind} onBusy={setBusy} onSaved={source => { setOpen(false); onSaved(source); }} /></DialogContent>
  </Dialog>;
}
