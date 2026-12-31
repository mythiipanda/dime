"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRightIcon, CaretDownIcon, CaretUpIcon, FilmStripIcon, FolderOpenIcon, LinkIcon, MagnifyingGlassIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { TextField } from "@/components/ds/TextField";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { sourceContext, type SourceSnapshot } from "@/lib/integrations";
import { notifyProjectItemsChanged } from "@/lib/project-selection";
import { filmClip, filterClips, loadFilm, matchesFile, noteExcerpt, sourcePath, type Clip } from "./film";
import { FilmNotebook } from "./FilmNotebook";
import { FilmPlayer, type VideoSelection } from "./FilmPlayer";
import { FirstClipForm, SourceForm } from "./SourceForm";

type RoomProps = { projectId: string };
type OnSave = (source: SourceSnapshot) => void;

function ClipRow({ clip, query, expanded, toggle, onSaved, video, openVideo }: {
  clip: Clip; query: string; expanded: boolean; toggle: () => void; onSaved: OnSave;
  video?: VideoSelection; openVideo: (clip: Clip) => void;
}) {
  const id = useId();
  const { source, notes, url, file } = clip;
  const Caret = expanded ? CaretUpIcon : CaretDownIcon;
  const date = new Date(source.updated_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const long = notes.length > 500 || notes.split("\n", 9).length > 8;
  const body = useRef<HTMLDivElement>(null);
  const { before, hit, rest } = noteExcerpt(notes, query, expanded);
  const text = <>{before}{hit && <mark className="bg-accent-tint font-medium text-accent-ink">{hit}</mark>}{rest}</>;
  useLayoutEffect(() => {
    const area = body.current;
    if (!area || !long) return;
    const match = area.querySelector("mark");
    area.scrollTop = match ? Math.max(0, match.offsetTop - area.clientHeight / 3) : 0;
  }, [long, expanded, query, notes]);
  return <li className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-3 @md:grid-cols-[7rem_minmax(0,1fr)]">
    <button id={`clip-${source.id}`} className="group col-span-full grid min-h-11 grid-cols-subgrid items-start gap-y-1 rounded-control py-4 text-left"
      type="button" aria-expanded={expanded} aria-controls={id} onClick={toggle}>
      <span className={`inline-flex items-center gap-2 text-ui font-medium leading-6 tabular-nums ${expanded ? "text-accent-ink" : "text-ink-2"}`}>
        <FilmStripIcon size={16} aria-hidden="true" className="hidden @md:block" />{source.selection}
      </span>
      <span className="flex min-w-0 items-start justify-between gap-2 text-body font-semibold">
        <span className="line-clamp-2 [overflow-wrap:anywhere] group-hover:text-accent-ink group-aria-expanded:line-clamp-none">{source.title}</span>
        <Caret size={16} className="mt-1 shrink-0 text-ink-2" aria-hidden="true" />
      </span>
      {!expanded && <span className="col-span-full line-clamp-2 text-ui text-ink-2 [overflow-wrap:anywhere] @md:col-start-2">{text}</span>}
    </button>
    <div id={id} hidden={!expanded} className="col-span-full min-w-0 pb-4 @md:col-start-2">
      {expanded && <>
        <div ref={body} className={`relative -mt-3 max-w-prose whitespace-pre-wrap text-body [overflow-wrap:anywhere] ${long ? "max-h-64 overflow-y-auto" : ""}`}
          {...(long && { role: "region", "aria-label": "Full notes", tabIndex: 0 })}>
          {text}
        </div>
        <p className="mt-2 text-meta text-ink-2 [overflow-wrap:anywhere]">
          {file ? <>Local video · <bdi>{file.file_name}</bdi></> : new URL(url).hostname} · {date}
        </p>
        <div className="mt-2 -ml-3 flex flex-wrap gap-x-1">
          <div className="flex flex-wrap gap-1">
            {file ? <Button size="sm" variant="quiet" className="text-accent-ink hover:bg-accent-tint" onClick={() => openVideo(clip)}>
              {video && matchesFile(video.file, file) ? "Go to " + source.selection : "Locate video"}
            </Button> : <Button size="sm" variant="quiet" asChild className="text-accent-ink hover:bg-accent-tint">
              <a href={url} target="_blank" rel="noopener noreferrer">Open video<ArrowUpRightIcon size={16} aria-hidden="true" /></a>
            </Button>}
            <Button size="sm" variant="quiet" asChild><a href={sourcePath(source)}>Source v{source.revision}</a></Button>
          </div>
          <div className="flex flex-wrap gap-1">
            <SourceForm projectId={source.project_id} current={source} onSaved={onSaved} trigger={<Button variant="quiet" size="sm">Edit notes</Button>} />
            {url && <SourceForm projectId={source.project_id} initialKind="film" initialVideo={url} onSaved={onSaved}
              trigger={<Button variant="quiet" size="sm"><PlusIcon size={16} aria-hidden="true" />Log another play</Button>} />}
          </div>
        </div>
      </>}
    </div>
  </li>;
}

function FilmLog({ projectId }: RoomProps) {
  const [clips, setClips] = useState<Clip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<"Recent" | "Timecode">("Recent");
  const [expanded, setExpanded] = useState<string | null>();
  const [saved, setSaved] = useState<SourceSnapshot>();
  const [video, setVideo] = useState<VideoSelection>();
  const [fileError, setFileError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const requested = useRef<Clip | undefined>(undefined);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const fileAlert = useRef<HTMLParagraphElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const visible = useMemo(() => filterClips(clips, query, order), [clips, query, order]);
  const active = expanded === undefined ? visible[0] : visible.find(clip => clip.source.id === expanded);
  useToolSelection(active && sourceContext(active.source));

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setClips([]);
    setLoading(true);
    setError("");
    loadFilm(projectId, signal, batch => setClips(existing => [...existing, ...batch])).then(missing => {
      if (!signal.aborted && missing) setError(`Couldn’t load ${missing} film ${missing === 1 ? "note" : "notes"}. Results may be incomplete.`);
    }).catch(cause => {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load film notes.");
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [projectId, attempt]);

  useEffect(() => {
    if (saved) document.getElementById(`clip-${saved.id}`)?.focus();
  }, [saved]);

  useEffect(() => {
    if (fileError) fileAlert.current?.focus();
  }, [fileError]);

  function openVideo(clip?: Clip) {
    setFileError("");
    if (clip?.file && video && matchesFile(video.file, clip.file)) {
      setVideo({ file: video.file, timecode: clip.source.selection });
      return;
    }
    requested.current = clip;
    picker.current?.click();
  }

  function selectFile(file?: File) {
    if (!file) return;
    const clip = requested.current;
    if (clip?.file && !matchesFile(file, clip.file)) {
      setFileError(`Choose the original ${clip.file.file_name}. The filename, size and modification time must match.`);
    } else if (!file.size || file.name.length > 255 || /[/\\:\x00-\x1f\x7f]/.test(file.name)) {
      setFileError("Choose a nonempty video with a valid filename.");
    } else {
      setVideo({ file, timecode: clip?.source.selection });
    }
  }

  function closeVideo() {
    setVideo(undefined);
    setFileError("");
    requestAnimationFrame(() => chooseButton.current?.focus());
  }

  function onSaved(source: SourceSnapshot) {
    const clip = filmClip(source);
    setClips(previous => [clip, ...previous.filter(item => item.source.id !== source.id)]);
    if (!filterClips([clip], query, order).length) setQuery("");
    setExpanded(source.id);
    setSaved(source);
    notifyProjectItemsChanged();
  }

  function filter(text: string) {
    setQuery(text);
    setExpanded(undefined);
  }

  const firstClip = !clips.length && !video && !loading && !error;
  const choose = <Button variant={video ? "secondary" : "accent"} ref={chooseButton} onClick={() => openVideo()} className="@max-xs:px-3">
    <FolderOpenIcon size={20} aria-hidden="true" />{video ? "Change video" : "Open local video"}
  </Button>;
  return <section aria-label="Scouting" className="workspace-page @container mx-auto! min-w-0 max-w-4xl! px-4! py-6! sm:px-6! sm:py-8!">
    <input ref={picker} type="file" accept="video/*" aria-label="Choose a local video" hidden onChange={event => {
      selectFile(event.currentTarget.files?.[0]);
      event.currentTarget.value = "";
    }} />
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3 @md:mb-6">
      <div>
        <h1 className="font-head text-2xl leading-8 font-semibold tracking-tight sm:text-title">Scouting</h1>
        {!!clips.length && <p role="status" className="mt-1 text-meta text-ink-2 tabular-nums">
          {query.trim() ? `${visible.length} of ${clips.length}` : clips.length} {clips.length === 1 ? "clip" : "clips"}
        </p>}
      </div>
      {(!!clips.length || video) && <div className="flex flex-wrap gap-2">
        {choose}
        <SourceForm projectId={projectId} initialKind="film" onSaved={onSaved}
          trigger={<Button variant="quiet"><LinkIcon size={20} aria-hidden="true" className="@max-xs:hidden" />Log a link</Button>} />
      </div>}
    </header>
    {fileError && <p ref={fileAlert} tabIndex={-1} role="alert" className="mb-4 text-ui text-red [overflow-wrap:anywhere]">{fileError}</p>}
    {video && <FilmPlayer projectId={projectId} video={video} onClose={closeVideo} onSaved={onSaved} />}
    <p className="sr-only" role="status">{saved && `Saved ${saved.title}, version ${saved.revision}.`}</p>
    {loading && <p role="status" className="mb-4 text-ui text-ink-2">Loading film notes…</p>}
    {error && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 text-ui text-ink-2">
      {error}<Button size="sm" onClick={() => setAttempt(value => value + 1)}>Try again</Button>
    </div>}
    {firstClip && <div className="grid min-w-0 gap-4 border-t border-line pt-4 @md:gap-6 @md:pt-6 @2xl:grid-cols-[14rem_minmax(0,1fr)] @2xl:gap-8">
      <div className="grid content-start justify-items-start gap-3">
        <h2 className="font-head text-section leading-7 font-semibold tracking-tight">Log your first clip</h2>
        <p className="text-ui leading-6 text-ink-2">Open a video to mark plays as you watch, or log a link with a timecode. Collect your notes in a scouting notebook.</p>
        {choose}
        <p className="text-meta text-ink-2">Local videos stay on this device.</p>
      </div>
      <FirstClipForm projectId={projectId} onSaved={onSaved} />
    </div>}
    {!!clips.length && <>
      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2 @md:gap-3">
        <div className="relative min-w-0 grow basis-full @2xl:basis-64">
          <MagnifyingGlassIcon size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" />
          <TextField ref={search} type="search" className="pl-10" aria-label="Search film notes" placeholder="Search titles, times or notes"
            value={query} onChange={event => filter(event.target.value)} />
        </div>
        {clips.length > 1 && <SegmentedControl label="Sort clips by" options={["Recent", "Timecode"]} value={order} onChange={setOrder}
          className="@max-sm:[&>.ds-segment]:px-2" />}
        <FilmNotebook projectId={projectId} clips={visible} loading={loading}
          title={`Scouting · ${query.trim() || (visible.length === 1 ? visible[0].source.title : "Film notes")}`.slice(0, 160)} />
      </div>
      <ul className="divide-y divide-line border-y border-line" aria-label="Film notes">{visible.map(clip =>
        <ClipRow key={clip.source.id} clip={clip} query={query} expanded={clip === active} onSaved={onSaved} video={video} openVideo={openVideo}
          toggle={() => setExpanded(clip === active ? null : clip.source.id)} />
      )}</ul>
      {!visible.length && !loading && <div className="grid justify-items-center gap-3 py-8">
        <p className="text-ui font-medium">No matching clips</p>
        <Button variant="quiet" size="sm" onClick={() => { filter(""); search.current?.focus(); }}>Clear search</Button>
      </div>}
    </>}
  </section>;
}

export function FilmRoom({ projectId }: RoomProps) {
  return <FilmLog key={projectId} projectId={projectId} />;
}
