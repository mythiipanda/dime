"use client";

import { useId, useRef, useState, type ReactElement } from "react";
import { ArrowsClockwiseIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { encodeFile, fileKind, getSource, importSource, isLocalKind, refreshSource, sourceLabels, type RemoteKind, type SourceInput, type SourceSnapshot } from "@/lib/integrations";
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
  initialKind?: "film" | "file"; initialVideo?: string; trigger?: ReactElement;
};

function FilmLink({ link, timecode, setLink, setTimecode }: {
  link: string; timecode: string; setLink: (value: string) => void; setTimecode: (value: string) => void;
}) {
  const id = useId();
  const [invalid, setInvalid] = useState(false);
  return <div className="grid min-w-0 gap-4 @md/editor:grid-cols-[minmax(0,1fr)_9rem]">
    <div className={fieldClass}>
      <label htmlFor={id + "-video"}>Video link</label>
      <TextField id={id + "-video"} type="url" maxLength={2048} required value={link} onChange={event => setLink(event.target.value)} aria-describedby={id + "-url-hint"} />
      <span id={id + "-url-hint"} className="font-normal text-ink-2">Use a timestamped HTTPS link to cue the play.</span>
    </div>
    <div className={fieldClass}>
      <label htmlFor={id + "-time"}>Timecode</label>
      <TextField id={id + "-time"} name="timecode" required value={timecode} onChange={event => { setTimecode(event.target.value.trim()); setInvalid(false); }}
        maxLength={9} className="tabular-nums" pattern="(?:[0-9]{1,3}:)?[0-5]?[0-9]:[0-5][0-9]" aria-describedby={id + "-time-hint"} aria-invalid={invalid}
        onBlur={event => setInvalid(event.target.validity.patternMismatch)} onInvalid={() => setInvalid(true)} />
      <span id={id + "-time-hint"} className={invalid ? "font-normal text-red" : "font-normal text-ink-2"}>
        {invalid ? "Use mm:ss or h:mm:ss, with minutes and seconds below 60." : "mm:ss or h:mm:ss"}
      </span>
    </div>
  </div>;
}

function SourceEditor({ projectId, current, initialKind = "file", initialVideo, onSaved, onBusy, inline }: Props & {
  onBusy?: (busy: boolean) => void; inline?: boolean;
}) {
  const [kind, setKind] = useState<Choice>(current ? isLocalKind(current.kind) ? "file" : current.kind : initialKind);
  const [title, setTitle] = useState(current?.title ?? "");
  const [link, setLink] = useState(current?.url ?? initialVideo ?? "");
  const [timecode, setTimecode] = useState(current?.kind === "film" ? current.selection : "");
  const [notes, setNotes] = useState(current ? String(current.rows[0]?.notes ?? "") : "");
  const [file, setFile] = useState<File | null>(null);
  const [selection, setSelection] = useState(current?.selection ?? "");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<SourceSnapshot>();
  const [busy, setBusy] = useState(false);
  const submit = useRef<HTMLButtonElement>(null);
  const isNote = kind === "film" || kind === "note";
  const loggingFilm = !current && initialKind === "film";
  const sourceNotice = loggingFilm ? "Dime can use these notes across projects and send them to your chosen model."
    : "Dime can use saved sources in any of your projects. Relevant data may reach your chosen model.";
  const remote = kind !== "file" && !isNote;
  const ready = !!title.trim() && (kind !== "file" || !!file) && (!isNote || !!notes.trim()) &&
    (kind !== "film" || !!timecode.trim()) && (kind === "note" || kind === "file" || !!link.trim()) && (kind !== "sheets" || !!selection.trim());

  async function save() {
    if (!ready || busy) return;
    submit.current?.focus();
    setBusy(true);
    onBusy?.(true);
    setError("");
    const base = conflict ?? current;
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
      const saved = base
        ? await refreshSource(base, { title: title.trim(), ...("data" in source ? { data: source.data } : "notes" in source ? { notes: source.notes } : {}) })
        : await importSource(projectId, title.trim(), source);
      onSaved(saved);
    } catch (cause) {
      if (base?.kind === "film") {
        const latest = await getSource(base.id).catch(() => null);
        if (latest?.id === base.id && latest.project_id === projectId && latest.kind === "film" &&
          latest.url === base.url && latest.selection === base.selection && latest.revision > base.revision) {
          if (latest.title === title.trim() && latest.rows[0]?.notes === notes) onSaved(latest);
          else setConflict(latest);
          return;
        }
      }
      setError(cause instanceof Error ? cause.message : "Could not save this source.");
    } finally {
      onBusy?.(false);
      setBusy(false);
    }
  }

  return <form className="@container/editor grid min-w-0 gap-4" onSubmit={event => { event.preventDefault(); void save(); }}>
    {!inline && <div>
      <DialogTitle className="font-head text-section leading-7 font-semibold">{current ? isNote ? "Edit notes" : "Refresh source" : loggingFilm ? "Film note" : "Add source"}</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">{current
        ? "Save a new version and keep the previous one."
        : sourceNotice}</DialogDescription>
    </div>}
    <fieldset disabled={busy} className="grid min-w-0 gap-4">
      {current ? <div className="text-ui [overflow-wrap:anywhere]">
        <strong>{sourceLabels[current.kind]}</strong>{link && <p className="mt-1 text-ink-2">{link}</p>}{selection && <p className="text-ink-2">{current.kind === "pdf" ? "PDF pages " : ""}{selection}</p>}
      </div> : !loggingFilm && <div className={fieldClass}>Source type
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
        : kind === "film" ? <FilmLink link={link} setLink={setLink} timecode={timecode} setTimecode={setTimecode} />
        : <label className={fieldClass}>Original link (optional)
          <TextField type="url" maxLength={2048} value={link} onChange={event => setLink(event.target.value)} />
        </label>)}
      <label className={fieldClass}>Title<TextField required value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>
      {isNote && <label className={fieldClass}>Notes<textarea className={areaClass}
        rows={loggingFilm ? 3 : 5} required value={notes} maxLength={16000} onChange={event => setNotes(event.target.value)} /></label>}
    </fieldset>
    {conflict && <div className="grid min-w-0 gap-2 text-ui" role="alert">
      <p>A newer version was saved. Compare it with your draft above before saving another version.</p>
      <div className="max-h-40 overflow-y-auto rounded-control bg-inset p-3 [overflow-wrap:anywhere]" role="region" aria-label="Latest saved note" tabIndex={0}>
        <p className="font-medium">Version {conflict.revision} · {conflict.title}</p>
        <p className="mt-1 whitespace-pre-wrap text-ink-2">{conflict.rows[0]?.notes}</p>
      </div>
    </div>}
    {error && <p role="alert" className="text-ui text-red">{error}</p>}
    <div className="flex flex-wrap items-center justify-end gap-3">
      {inline ? <p className="min-w-0 flex-1 basis-64 text-meta text-ink-2">{sourceNotice}</p>
        : <DialogClose asChild><Button variant="quiet" disabled={busy}>Cancel</Button></DialogClose>}
      <Button ref={submit} variant="accent" disabled={!ready} loading={busy} type="submit">
        {conflict ? `Save as version ${conflict.revision + 1}` : current ? isNote ? "Save version" : "Refresh" : loggingFilm ? "Save clip" : "Save source"}
      </Button>
    </div>
  </form>;
}

export function FirstClipForm(props: Pick<Props, "projectId" | "onSaved">) {
  return <SourceEditor {...props} inline initialKind="film" />;
}

export function SourceForm({ projectId, current, initialKind, initialVideo, trigger, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
    <DialogTrigger asChild>{trigger ?? <Button variant={current ? "secondary" : "accent"} size={current ? "sm" : "md"} disabled={!projectId}>
      {current ? current.kind === "note" || current.kind === "film" ? "Edit notes"
        : <><ArrowsClockwiseIcon size={20} aria-hidden="true" />Refresh</>
        : <><PlusIcon size={20} aria-hidden="true" />Add source</>}
    </Button>}</DialogTrigger>
    <DialogContent className="p-4 sm:p-6" onOpenAutoFocus={event => {
      if (!initialVideo || !(event.target instanceof HTMLElement)) return;
      const timecode = event.target.querySelector<HTMLInputElement>('[name="timecode"]');
      if (timecode) { event.preventDefault(); timecode.focus(); }
    }}>
      <SourceEditor projectId={projectId} current={current} initialKind={initialKind} initialVideo={initialVideo} onBusy={setBusy}
        onSaved={source => { setOpen(false); onSaved(source); }} />
    </DialogContent>
  </Dialog>;
}
