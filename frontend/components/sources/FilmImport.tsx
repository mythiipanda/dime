"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TableIcon } from "@phosphor-icons/react";
import { SelectField } from "@/components/analysis/ContractFields";
import { useSpreadsheet } from "@/components/analysis/useSpreadsheet";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { TextField } from "@/components/ds/TextField";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { finalsPlays, finalsReport } from "@/lib/example-spreadsheets";
import type { SourceSnapshot } from "@/lib/integrations";
import { notifyProjectItemsChanged } from "@/lib/project-selection";
import type { Clip } from "./film";
import { importPlays, playColumns, previewPlays, type LocalVideo, type PlayColumns, type TimeUnit } from "./film-import";
import { SourceForm } from "./SourceForm";

type Props = { projectId: string; video?: LocalVideo; clips: Clip[] };
type Controls = { busy: boolean; start: () => void; finish: (saved: Clip[], complete: boolean) => void };

const PlayList = memo(function PlayList({ rows, chosen, change, example }: {
  example: boolean;
  rows: ReturnType<typeof previewPlays>; chosen: Set<number>; change: (selection: Set<number>) => void;
}) {
  const [query, setQuery] = useState("");
  const term = query.trim().toLocaleLowerCase();
  const visible = term ? rows.filter(play => [play.title, play.timecode, play.notes].some(value => value.toLocaleLowerCase().includes(term))) : rows;
  const available = rows.filter(row => "input" in row);
  const matches = visible.filter(row => "input" in row);
  const all = matches.every(play => chosen.has(play.row));
  const count = available.filter(play => chosen.has(play.row)).length;
  const hidden = count - matches.filter(play => chosen.has(play.row)).length;
  return <>
    {rows.length > 12 && <TextField type="search" className="mb-2" aria-label="Search plays" placeholder="Search plays, times or notes"
      value={query} onChange={event => setQuery(event.target.value)} />}
    <div className="mb-1 flex items-center justify-between gap-2 text-meta">
      <span role="status">{count} of {rows.length} selected
        {hidden ? ` · ${hidden} outside this search` : term ? ` · ${visible.length} matching`
          : rows.length > available.length && ` · ${rows.length - available.length} unavailable`}</span>
      {!!matches.length && <Button size="sm" variant="quiet" onClick={() => {
        const next = new Set(chosen);
        for (const play of matches) {
          if (all) next.delete(play.row);
          else next.add(play.row);
        }
        change(next);
      }}>{all ? "Clear" : "Select"} {term ? "matches" : "all"}</Button>}
    </div>
    <div role="region" aria-label={example ? "Finals plays" : "Spreadsheet plays"} tabIndex={0}
      className="divide-y divide-line sm:max-h-[min(20rem,36dvh)] sm:overflow-y-auto border-t border-line">
      {!visible.length && <p className="py-4 text-ui text-ink-2">No matching plays</p>}
      {visible.map(play => {
        const ready = "input" in play;
        const checked = ready && chosen.has(play.row);
        return <label key={play.row} className={`group flex min-h-11 items-start gap-3 px-2 py-3 text-ui ${ready ? "cursor-pointer hover:bg-hover" : "text-ink-2"}`}>
          <Checkbox checked={checked} disabled={!ready} onChange={() => {
            const next = new Set(chosen);
            if (checked) next.delete(play.row);
            else next.add(play.row);
            change(next);
          }} />
          <span className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
            <span className={ready ? "font-medium" : "line-clamp-2 font-medium"}>{!example && <span className="mr-1 text-ink-2 tabular-nums">{play.timecode || "—"} </span>}
              <bdi>{play.title || "Untitled play"}</bdi></span>
            {ready ? <>
              <bdi className={`whitespace-pre-wrap text-ink-2 ${checked ? "" : "line-clamp-2"}`}>{play.notes}</bdi>
              {!example && "url" in play.input && <bdi className={`text-meta text-ink-2 ${checked ? "" : "truncate"}`}>{play.input.url}</bdi>}
            </> : <span className="text-meta">Row {play.row} · {play.issue}</span>}
          </span>
        </label>;
      })}
    </div>
  </>;
});

const exampleColumns = Object.keys(finalsPlays[0]);

const body = "grid min-h-0 min-w-0 content-start gap-4 overflow-y-auto p-4 sm:p-6";

function PlayPreview({ sheet, header, projectId, clips, video, busy, start, finish }: Props & Controls & {
  sheet: SourceSnapshot | "finals"; header: ReactNode;
}) {
  const example = sheet === "finals";
  const columns = example ? exampleColumns : sheet.columns;
  const data = example ? finalsPlays : sheet.rows;
  const [mapping, setMapping] = useState(() => playColumns(columns));
  const [unit, setUnit] = useState<TimeUnit>("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(0);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  const rows = useMemo(() => previewPlays({ project_id: projectId, rows: data }, mapping, clips, video, unit),
    [projectId, data, mapping, clips, video, unit]);
  const [chosen, setChosen] = useState(() => new Set(example ? rows.filter(row => "input" in row).map(row => row.row) : []));
  const selected = rows.filter(row => "input" in row).filter(row => chosen.has(row.row));
  const change = useCallback((selection: Set<number>) => {
    setChosen(selection);
    setError("");
  }, []);
  const options = columns.map(value => ({ value, label: value }));

  function field(key: keyof PlayColumns, label: string) {
    const local = key === "video" && video;
    return <SelectField label={label} value={mapping[key]} disabled={busy} placeholder="Column"
      options={local ? [{ value: "", label: "Local file" }, ...options] : options}
      onValueChange={value => {
        if (value === mapping[key]) return;
        if (key === "timecode") setUnit("");
        setMapping({ ...mapping, [key]: value });
        change(new Set());
      }} />;
  }

  async function save() {
    if (!selected.length || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    const saved: Clip[] = [];
    let complete = false;
    start();
    setError("");
    setDone(0);
    try {
      const write = () => importPlays(projectId, selected, clips, controller.signal, clip => {
        saved.push(clip);
        setDone(saved.length);
      });
      if (navigator.locks) await navigator.locks.request(`dime:film:${projectId}`, { signal: controller.signal }, write);
      else await write();
      complete = true;
    } catch (cause) {
      const reason = controller.signal.aborted ? "Import stopped." : cause instanceof Error ? cause.message : "Couldn’t finish the import.";
      setError(`${reason} Confirmed ${saved.length} of ${selected.length}. Retry skips saved plays.`);
    } finally {
      operation.current = null;
      finish(saved, complete);
    }
  }

  return <>
    <div className={body}>
      {header}
      {example ? <p className="text-ui text-ink-2">
        Boston vs. Dallas · <a href={finalsReport} target="_blank" rel="noreferrer" className="text-accent-ink underline underline-offset-4">Game 5 box score</a>.
        {" "}Each NBA.com clip starts at 0:00. Titles show the game clock.
      </p> : <div className="grid min-w-0 grid-cols-2 gap-3">
        {field("title", "Title")}
        {field("timecode", "Timecode")}
        {field("notes", "Notes")}
        {field("video", "Video")}
      </div>}
      {data.some(row => typeof row[mapping.timecode] === "number") &&
        <SelectField label="Numeric timecodes" value={unit} disabled={busy} placeholder="Choose units"
          options={[{ value: "seconds", label: "Seconds" }, { value: "excel", label: "Excel time" }]}
          onValueChange={value => {
            if (value === unit) return;
            setUnit(value === "excel" ? "excel" : "seconds");
            change(new Set());
          }} />}
      {!mapping.video && video && <p className="text-meta text-ink-2 [overflow-wrap:anywhere]">
        Using <bdi>{video.file.name}</bdi>. Dime saves the filename, size and modification time. The video stays on this device.
      </p>}
      {!rows.length ? <p className="text-ui text-ink-2">
        Choose a column for each field. Use mm:ss or h:mm:ss for timecodes.
        {!video && !mapping.video && " For a file on this device, open the video in Scouting first."}
      </p> : <fieldset className="min-w-0" disabled={busy}>
        <legend className="sr-only">Play preview</legend>
        <PlayList example={example} key={JSON.stringify(mapping)} rows={rows} chosen={chosen} change={change} />
      </fieldset>}
    </div>
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-4 sm:px-6">
      {error && <p role="alert" className="basis-full text-ui text-red [overflow-wrap:anywhere]">{error}</p>}
      {busy ? <>
        <span role="status" className="mr-auto text-meta tabular-nums">Saved {done} of {selected.length}</span>
        <Button variant="quiet" onClick={() => operation.current?.abort()}>Stop</Button>
      </> : <>
        <DialogClose asChild><Button variant="quiet">{error ? "Close" : "Cancel"}</Button></DialogClose>
        <Button variant="accent" disabled={!selected.length} onClick={save}>
          {error ? "Retry" : selected.length ? `Import ${selected.length} ${selected.length === 1 ? "play" : "plays"}` : "Import plays"}
        </Button>
      </>}
    </div>
  </>;
}

function ImportDialog({ projectId, example, ...props }: Props & Controls & { example: boolean }) {
  const sheet = useSpreadsheet(projectId, example ? { id: "sample" } : undefined);
  const finals = sheet.selected === "sample";
  const file = props.video?.file;
  const header = <>
    <div>
      <DialogTitle className="font-head text-section leading-7 font-semibold">{finals ? "2024 Finals plays" : "Import plays"}</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">
        Dime saves selected plays as film notes and can share them with your chosen model across projects.
      </DialogDescription>
    </div>
    {!!sheet.options.length && <SelectField label="Spreadsheet" disabled={props.busy}
      options={[...sheet.options, { value: "sample", label: "Example · 2024 Finals plays" }]} value={sheet.selected ?? ""} onValueChange={id => { if (id !== sheet.selected) sheet.select(id); }} />}
    {sheet.loading && <p role="status" className="text-meta text-ink-2">Loading spreadsheet…</p>}
    {sheet.error && <p role="alert" className="text-ui text-red">{sheet.error}</p>}
    {!finals && sheet.tables?.length === 0 && <p className="text-ui text-ink-2">
      Add a spreadsheet with titles, timecodes, notes and video links to this project. You can also use a local video.
    </p>}
  </>;
  const source = finals ? "finals" : sheet.source;
  if (source) {
    const key = source === "finals" ? source
      : JSON.stringify([source.id, source.revision, file?.name, file?.size, file?.lastModified, props.video?.duration]);
    return <PlayPreview {...props} key={key} header={header} projectId={projectId} sheet={source} />;
  }
  return <div className={body}>
    {header}
    <div className="flex flex-wrap justify-end gap-2">
      <DialogClose asChild><Button variant="quiet">Cancel</Button></DialogClose>
      {sheet.error && <Button onClick={sheet.retry}>Retry</Button>}
      {sheet.tables?.length === 0 && <Button onClick={() => sheet.select("sample")}>Preview Finals plays</Button>}
      {sheet.tables?.length === 0 && <SourceForm projectId={projectId} spreadsheetsOnly
        trigger={<Button variant="accent">Add spreadsheet</Button>}
        onSaved={file => { sheet.add(file); notifyProjectItemsChanged(); }} />}
    </div>
  </div>;
}

export function FilmImport({ disabled, example = false, clips, onImported, ...props }: Props & {
  disabled?: boolean; example?: boolean; onImported: (clips: Clip[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState<Clip[]>([]);
  const existing = useMemo(() => confirmed.length ? [...clips, ...confirmed] : clips, [clips, confirmed]);

  function finish(saved: Clip[], complete: boolean) {
    setBusy(false);
    const all = [...confirmed, ...saved];
    if (!complete) {
      setConfirmed(all);
      return;
    }
    setOpen(false);
    setConfirmed([]);
    if (all.length) onImported(all);
  }

  return <Dialog open={open} onOpenChange={next => {
    if (busy) return;
    if (next) setOpen(true);
    else finish([], true);
  }}>
    <DialogTrigger asChild>{example ? <Button>Preview Finals plays</Button> : <Button disabled={disabled} variant="quiet">
      <TableIcon size={20} className="@max-xs:hidden" aria-hidden="true" />Import plays
    </Button>}</DialogTrigger>
    <DialogContent className="@container grid min-w-0 grid-rows-[minmax(0,1fr)_auto]">
      <ImportDialog {...props} clips={existing} example={example} busy={busy} start={() => setBusy(true)} finish={finish} />
    </DialogContent>
  </Dialog>;
}
