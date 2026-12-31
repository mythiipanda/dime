"use client";

import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { ArrowsClockwiseIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { encodeFile, fileKind, importSource, isLocalKind, refreshSource, SourceChangedError, sourceLabels, type LocalFilmFile, type RemoteKind, type SourceInput, type SourceSnapshot } from "@/lib/integrations";
import { ConnectionSetup, useConnection } from "./ConnectionSetup";
import { FileReplacement, newerSource, useFileReplacement } from "./FileReplacement";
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
  initialKind?: "film" | "file"; initialVideo?: string; trigger?: ReactElement; onConflictCancel?: () => void;
  localFilm?: LocalFilmFile & { timecode: string };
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

function SourceEditor({ projectId, current, initialKind = "file", initialVideo, localFilm, onSaved, onBusy, inline, conflict, onConflict }: Props & {
  onBusy?: (busy: boolean) => void; inline?: boolean;
  conflict?: SourceSnapshot; onConflict?: (source: SourceSnapshot) => void;
}) {
  const typeLabel = useId();
  const [kind, setKind] = useState<Choice>(current ? isLocalKind(current.kind) ? "file" : current.kind : initialKind);
  const [editedTitle, setTitle] = useState<string>();
  const [link, setLink] = useState(current?.url ?? initialVideo ?? "");
  const [timecode, setTimecode] = useState(current?.kind === "film" ? current.selection : localFilm?.timecode ?? "");
  const [notes, setNotes] = useState(current ? String(current.rows[0]?.notes ?? "") : "");
  const [file, setFile] = useState<File | null>(null);
  const [selection, setSelection] = useState(current?.selection ?? "");
  const [error, setError] = useState("");
  const base = conflict ?? current;
  const title = editedTitle ?? base?.title ?? "";
  const replacement = useFileReplacement(file, base, onConflict);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const conflictNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (conflict) conflictNotice.current?.focus();
  }, [conflict]);
  const isNote = kind === "film" || kind === "note";
  const loggingFilm = !current && initialKind === "film";
  const sourceNotice = localFilm ? "Dime saves the filename, size and modification time with your notes. Your chosen model may see these details. The video stays on this device."
    : loggingFilm ? "Dime can use these notes across projects and send them to your chosen model."
    : "Dime can use saved sources in any of your projects. Relevant data may reach your chosen model.";
  const remote = kind !== "file" && !isNote;
  const connection = useConnection(remote ? kind : null, "read");
  const available = connection.status === "ready";
  const needsLink = remote || (kind === "film" && !current && !localFilm);
  const ready = available && (!replacement.table || !!replacement.checked) && !!title.trim() && (kind !== "file" || !!file) && (!isNote || !!notes.trim()) &&
    (kind !== "film" || !!timecode.trim()) && (!needsLink || !!link.trim()) && (kind !== "sheets" || !!selection.trim());

  async function save() {
    if (!ready || busy) return;
    submit.current?.focus();
    setBusy(true);
    onBusy?.(true);
    setError("");
    try {
      if (base && isNote) {
        onSaved(await refreshSource(base, { title: title.trim(), notes }));
        return;
      }
      const url = link.trim();
      let source: SourceInput;
      if (kind === "file") {
        if (!file) throw new Error("Choose a file.");
        const format = fileKind(file.name);
        if (current && current.kind !== format) throw new Error("Choose the same file type as the saved source.");
        source = { kind: format, data: replacement.checked?.data ?? await encodeFile(file), selection: selection.trim() || undefined, url: url || undefined };
      } else if (kind === "note") source = { kind, notes, url: url || undefined };
      else if (kind === "film") {
        if (!localFilm && !/^https:\/\//i.test(url)) throw new Error("Use an HTTPS link, or open a local video in Film notes.");
        source = localFilm ? { kind, notes, ...localFilm } : { kind, notes, url, timecode: timecode.trim() };
      }
      else source = { kind, url, selection: selection.trim() || undefined };
      const saved = base
        ? await refreshSource(base, { title: title.trim(), ...("data" in source ? { data: source.data } : {}) })
        : await importSource(projectId, title.trim(), source);
      onSaved(saved);
    } catch (cause) {
      if (base && base.project_id === projectId && onConflict && (isNote || cause instanceof SourceChangedError)) {
        const latest = await newerSource(base);
        if (latest) {
          if (isNote && latest.title === title.trim() && latest.rows[0]?.notes === notes) onSaved(latest);
          else onConflict(latest);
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
      <DialogDescription className="mt-1 text-ui text-ink-2">{!current ? sourceNotice : replacement.table
        ? "Dime checks the file when you select it. Refresh saves a new version."
        : "Save a new version and keep the previous one."}</DialogDescription>
    </div>}
    <fieldset disabled={busy} className="grid min-w-0 gap-4">
      {current && (!replacement.table || link || selection) && <div className="text-ui [overflow-wrap:anywhere]">
        {!replacement.table && <strong>{sourceLabels[current.kind]}</strong>}
        {current.kind === "film" && typeof current.rows[0]?.file_name === "string" && <p><bdi>{current.rows[0].file_name}</bdi></p>}
        {link && <p className="text-ink-2">{link}</p>}
        {selection && <p className="text-ink-2">{current.kind === "pdf" ? "PDF pages " : current.kind === "xlsx" ? "Using " : ""}{selection}</p>}
      </div>}
      {!current && !loggingFilm && <div className={fieldClass}><span id={typeLabel}>Source type</span>
        <Select aria-labelledby={typeLabel} value={kind} options={choices} onValueChange={value => {
          const choice = choices.find(item => item.value === value);
          if (!choice || choice.value === kind) return;
          if (title === file?.name.slice(0, 160)) setTitle("");
          setKind(choice.value); setFile(null); setLink(""); setSelection(""); setError("");
        }} />
      </div>}
      {kind === "file" && <div className="grid gap-3">
        <label className={fieldClass}>{current ? replacement.table ? `Updated ${sourceLabels[current.kind]} file` : "Updated file" : "File"}
          <input ref={fileInput} className="min-h-10 w-full min-w-0 rounded-control border border-line p-2 text-ui file:mr-3 file:font-medium file:text-accent-ink any-pointer-coarse:min-h-11!"
            type="file" accept={current ? current.kind === "md" ? ".md,.markdown" : `.${current.kind}` : ".csv,.tsv,.xlsx,.pdf,.md,.markdown,.txt"} required onChange={event => {
              const next = event.target.files?.[0] ?? null;
              if (!current && (!title || title === file?.name.slice(0, 160))) setTitle(next?.name.slice(0, 160) ?? "");
              setFile(next); setError("");
              if (!current) setSelection("");
            }} />
          <span className="font-normal text-ink-3">512 KiB max. {replacement.table
            ? "Up to 1,000 rows, 50 columns and 20,000 cells."
            : file ? /\.(pdf|md|markdown|txt)$/i.test(file.name) ? "Up to 32,000 characters of readable text." : "Use a header row, up to 1,000 data rows and 50 columns."
            : current ? `Choose another ${sourceLabels[current.kind]} file.` : "Choose a CSV, TSV, Excel (.xlsx), PDF, Markdown or plain text file."}</span>
        </label>
        <FileReplacement {...replacement} retry={() => { fileInput.current?.focus(); replacement.retry(); }} />
        {!current && file?.name.match(/\.xlsx$/i) && <SheetField selection={selection} setSelection={setSelection} />}
        {!current && file?.name.match(/\.pdf$/i) && <label className={fieldClass}>PDF pages (optional)
          <TextField aria-label="PDF pages" value={selection} maxLength={9} onChange={event => setSelection(event.target.value)} />
          <span className="font-normal text-ink-3">Choose up to 20 pages, such as 3 or 3-8. Leave blank for the whole PDF. Only selectable text is imported.</span>
        </label>}
      </div>}
      {localFilm && <p className="text-ui [overflow-wrap:anywhere]">
        <strong className="tabular-nums">{timecode}</strong> · <bdi>{localFilm.file_name}</bdi>
      </p>}
      {remote && !available && <ConnectionSetup kind={kind} {...connection} />}
      {available && !current && !localFilm && (remote ? <LinkFields kind={kind} link={link} setLink={setLink} selection={selection} setSelection={setSelection} />
        : kind === "film" ? <FilmLink link={link} setLink={setLink} timecode={timecode} setTimecode={setTimecode} />
        : <label className={fieldClass}>Original link (optional)
          <TextField type="url" maxLength={2048} value={link} onChange={event => setLink(event.target.value)} />
        </label>)}
      {available && <label className={fieldClass}>Title<TextField required value={title} onChange={event => setTitle(event.target.value)} maxLength={160} /></label>}
      {isNote && <label className={fieldClass}>Notes<textarea className={areaClass}
        rows={loggingFilm ? 3 : 5} required value={notes} maxLength={16000} onChange={event => setNotes(event.target.value)} /></label>}
    </fieldset>
    {conflict && !isNote && <div ref={conflictNotice} tabIndex={-1} className="grid min-w-0 gap-1 rounded-control text-ui [overflow-wrap:anywhere]" role="alert">
      <p className="font-medium">A newer version was saved.</p>
      <p>Version {conflict.revision} · {conflict.title}</p>
      <p className="text-ink-2">Cancel to return to the source, or save your changes as another version.</p>
    </div>}
    {conflict && isNote && <div className="grid min-w-0 gap-2 text-ui" role="alert">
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
      {available && <Button ref={submit} variant="accent" disabled={!ready} loading={busy} type="submit">
        {conflict ? `Save as version ${conflict.revision + 1}` : current ? isNote ? "Save version" : "Refresh" : loggingFilm ? "Save clip" : "Save source"}
      </Button>}
    </div>
  </form>;
}

export function FirstClipForm(props: Pick<Props, "projectId" | "onSaved">) {
  return <SourceEditor {...props} inline initialKind="film" />;
}

export function SourceForm({ projectId, current, initialKind, initialVideo, localFilm, trigger, onSaved, onConflictCancel }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<SourceSnapshot>();
  return <Dialog open={open} onOpenChange={value => {
    if (busy) return;
    if (!value && conflict) onConflictCancel?.();
    setConflict(undefined);
    setOpen(value);
  }}>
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
      <SourceEditor projectId={projectId} current={current} initialKind={initialKind} initialVideo={initialVideo} localFilm={localFilm} onBusy={setBusy}
        conflict={conflict} onConflict={setConflict}
        onSaved={source => { setOpen(false); onSaved(source); }} />
    </DialogContent>
  </Dialog>;
}
