"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRightIcon, CaretDownIcon, CaretUpIcon, FolderOpenIcon, LinkIcon, MagnifyingGlassIcon, PlusIcon } from "@phosphor-icons/react";
import { Checkbox } from "@/components/ds/Checkbox";
import { Button } from "@/components/ds/Button";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { TextField } from "@/components/ds/TextField";
import { useToolSelection } from "@/components/shell/ToolAgent";
import type { Project } from "@/lib/analyst-projects";
import { openSourceTool } from "@/lib/open-work";
import { sourceContext, type SourceSnapshot } from "@/lib/integrations";
import { notifyProjectItemsChanged } from "@/lib/project-selection";
import { byTimecode, filmClip, filterClips, loadFilm, matchesFile, sourcePath, validVideoName, type Clip } from "./film";
import { FilmImport } from "./FilmImport";
import { FilmNote } from "./FilmNote";
import { FilmNotebook } from "./FilmNotebook";
import { FilmPlayer, type VideoSelection } from "./FilmPlayer";
import { FirstClipForm, SourceForm } from "./SourceForm";

type RoomProps = { projectId: string; projects?: Project[]; sourceId?: string | null; sourceRevision?: string | null };
type OnSave = (source: SourceSnapshot) => void;

function ClipRow({ clip, query, expanded, toggle, checked, onCheck, onSaved, video, openVideo }: {
  clip: Clip; query: string; expanded: boolean; toggle: () => void; onSaved: OnSave;
  video?: VideoSelection; openVideo: (clip: Clip) => void;
  checked: boolean; onCheck: () => void;
}) {
  const id = useId();
  const { source, url, file, newer } = clip;
  const Caret = expanded ? CaretUpIcon : CaretDownIcon;
  const date = new Date(source.updated_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return <li className="grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)] @md:grid-cols-[auto_6rem_minmax(0,1fr)]">
    <label className="group mt-1 flex size-11 cursor-pointer items-center justify-center">
      <Checkbox checked={checked} onChange={onCheck} aria-label={`Include ${source.title} at ${source.selection} in notebook`} />
    </label>
    <button id={`clip-${source.id}`} className="group col-span-2 grid min-h-11 grid-cols-subgrid items-start gap-y-1 rounded-control py-4 pr-2 text-left"
      type="button" aria-expanded={expanded} aria-controls={id} onClick={toggle}>
      <span className={`pr-3 text-ui font-medium leading-6 tabular-nums ${expanded ? "text-accent-ink" : "text-ink-2"}`}>
        {source.selection}
      </span>
      <span className="flex min-w-0 items-start justify-between gap-2 text-body font-semibold">
        <span className="line-clamp-2 [overflow-wrap:anywhere] group-hover:text-accent-ink group-aria-expanded:line-clamp-none">{source.title}</span>
        <Caret size={16} className="mt-1 shrink-0 text-ink-2" aria-hidden="true" />
      </span>
      {!expanded && <FilmNote clip={clip} query={query} mode="excerpt" />}
    </button>
    <div id={id} hidden={!expanded} className="col-span-full min-w-0 pb-4 pr-2 @md:col-start-3">
      {expanded && <>
        <FilmNote clip={clip} query={query} mode="full" />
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
            {newer ? <Button size="sm" variant="quiet" onClick={() => openSourceTool("scout", { ...source, revision: newer })}>
              View version {newer}
            </Button> : <SourceForm projectId={source.project_id} current={source} onSaved={onSaved}
              trigger={<Button variant="quiet" size="sm">Edit notes</Button>} />}
            {url && <SourceForm projectId={source.project_id} initialKind="film" initialVideo={url} onSaved={onSaved}
              trigger={<Button variant="quiet" size="sm"><PlusIcon size={16} aria-hidden="true" />Log another play</Button>} />}
          </div>
        </div>
      </>}
    </div>
  </li>;
}

function useFilmLibrary({ projectId, sourceId, sourceRevision }: RoomProps) {
  const [clips, setClips] = useState<Clip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const linked = useRef(sourceId == null ? undefined : { id: sourceId, revision: sourceRevision });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setClips([]);
    setLoading(true);
    setError("");
    loadFilm(projectId, signal, batch => setClips(existing => [...existing, ...batch]), linked.current).then(missing => {
      if (!signal.aborted && missing) setError(`Couldn’t load ${missing} film ${missing === 1 ? "note" : "notes"}. Results may be incomplete.`);
    }).catch(cause => {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t load film notes.");
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [projectId, attempt]);

  const arrived = sourceId && clips[0]?.source.id === sourceId;
  useEffect(() => {
    if (arrived) document.getElementById(`clip-${sourceId}`)?.focus();
  }, [arrived, sourceId]);

  function updateClip(clip: Clip) {
    const { source } = clip;
    if (linked.current?.id === source.id && linked.current.revision != null) {
      const url = new URL(window.location.href);
      if (url.searchParams.get("source") === source.id && url.searchParams.get("sourceRevision") === linked.current.revision) {
        linked.current.revision = String(source.revision);
        url.searchParams.set("sourceRevision", linked.current.revision);
        window.history.replaceState(window.history.state, "", url);
      }
    }
    setClips(previous => [clip, ...previous.filter(item => item.source.id !== source.id)]);
  }

  function addClips(plays: Clip[]) {
    setClips(previous => [...plays.slice().reverse(), ...previous]);
  }

  return { clips, loading, error, retry: () => setAttempt(value => value + 1), updateClip, addClips };
}

function useLocalVideo(setExpanded: (id: string) => void) {
  const [video, setVideo] = useState<VideoSelection>();
  const [duration, setDuration] = useState<number>();
  const [fileError, setFileError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const requested = useRef<Clip | undefined>(undefined);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const fileAlert = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (fileError) fileAlert.current?.focus();
  }, [fileError]);

  function openVideo(clip?: Clip) {
    setFileError("");
    if (clip?.file && video && matchesFile(video.file, clip.file)) {
      setVideo({ file: video.file, cue: clip.source });
      setExpanded(clip.source.id);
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
    } else if (!file.size || !validVideoName(file.name)) {
      setFileError("Choose a nonempty video with a valid filename.");
    } else {
      setDuration(undefined);
      setVideo({ file, cue: clip?.source });
      if (clip) setExpanded(clip.source.id);
    }
  }

  function closeVideo() {
    setDuration(undefined);
    setVideo(undefined);
    setFileError("");
    requestAnimationFrame(() => chooseButton.current?.focus());
  }

  function markSaved(source: SourceSnapshot) {
    if (video) setVideo({ file: video.file, cue: source, keepPosition: true });
  }

  return { video, duration, setDuration, fileError, fileAlert, picker, chooseButton, openVideo, selectFile, closeVideo, markSaved };
}

function FilmLog(props: RoomProps) {
  const { projectId, projects, sourceId } = props;
  const { clips, loading, error, retry, updateClip, addClips } = useFilmLibrary(props);
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<"Recent" | "Timecode">("Recent");
  const [expanded, setExpanded] = useState<string | null | undefined>(sourceId ?? undefined);
  const [saved, setSaved] = useState<{ source: SourceSnapshot; fromPlayer: boolean }>();
  const [selected, setSelected] = useState(() => new Set<string>());
  const { video, duration, setDuration, fileError, fileAlert, picker, chooseButton, openVideo, selectFile, closeVideo, markSaved } = useLocalVideo(setExpanded);
  const search = useRef<HTMLInputElement>(null);
  const visible = useMemo(() => filterClips(clips, query, order), [clips, query, order]);
  const chosen = useMemo(() => clips.filter(clip => selected.has(clip.source.id)).sort(byTimecode), [clips, selected]);
  const incomplete = selected.size !== chosen.length;
  const hiddenCount = chosen.length - visible.filter(clip => selected.has(clip.source.id)).length;
  const selectionTitle = selected.size ? "Selected clips" : query.trim() || (visible.length === 1 ? visible[0].source.title : "Film notes");
  const focusedId = expanded === undefined ? video?.cue?.id : expanded;
  const focused = focusedId ? visible.find(clip => clip.source.id === focusedId) : undefined;
  const active = focused ?? (expanded === undefined ? visible[0] : undefined);
  useToolSelection(active && sourceContext(active.source));

  useEffect(() => {
    if (saved && !saved.fromPlayer) document.getElementById(`clip-${saved.source.id}`)?.focus();
  }, [saved]);

  function onImported(plays: Clip[]) {
    addClips(plays);
    setSelected(previous => new Set([...previous, ...plays.map(clip => clip.source.id)]));
    setQuery("");
    const latest = plays[plays.length - 1].source;
    setExpanded(latest.id);
    if (firstClip) setSaved({ source: latest, fromPlayer: false });
    notifyProjectItemsChanged();
  }

  function onSaved(source: SourceSnapshot, fromPlayer = false) {
    const clip = filmClip(source);
    updateClip(clip);
    if (!filterClips([clip], query, order).length) setQuery("");
    setExpanded(source.id);
    if (fromPlayer) markSaved(source);
    setSaved({ source, fromPlayer });
    notifyProjectItemsChanged();
  }

  function filter(text: string) {
    setQuery(text);
    setExpanded(undefined);
  }

  function toggleSelected(id: string) {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const firstClip = !clips.length && !video && !loading && !error;
  const searchField = <div className="relative min-w-0 grow basis-full @2xl:basis-64">
    <MagnifyingGlassIcon size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-2 @max-xs:left-2" />
    <TextField ref={search} type="search" className="pl-12 @max-xs:pl-8" aria-label="Search film notes" placeholder="Search titles, times or notes"
      value={query} onChange={event => filter(event.target.value)} />
  </div>;
  const cue = !video && active?.file && active.source.id === sourceId ? active : undefined;
  const choose = <Button variant={video ? "secondary" : "accent"} ref={chooseButton} onClick={() => openVideo(cue)} className="@max-xs:px-3">
    <FolderOpenIcon size={20} aria-hidden="true" />{video ? "Change video" : "Open local video"}
  </Button>;
  return <section aria-label="Scouting" className="workspace-page @container mx-auto! min-w-0 max-w-4xl! px-4! py-6! sm:px-6! sm:py-8!">
    <input ref={picker} type="file" accept="video/*" aria-label="Choose a local video" hidden onChange={event => {
      selectFile(event.currentTarget.files?.[0]);
      event.currentTarget.value = "";
    }} />
    <header className="mb-4 flex flex-wrap items-center gap-2 @md:mb-6">
      <div className="mr-auto">
        <h1 className="font-head text-2xl leading-8 font-semibold tracking-tight sm:text-title">Scouting</h1>
        {!!clips.length && <p role="status" className="mt-1 text-meta text-ink-2 tabular-nums">
          {query.trim() ? `${visible.length} of ${clips.length}` : clips.length} {clips.length === 1 ? "clip" : "clips"}
        </p>}
      </div>
      <FilmImport projectId={projectId} disabled={loading || !!error} clips={clips} onImported={onImported}
        video={video && duration ? { file: video.file, duration } : undefined} />
      {(!!clips.length || video) && <div className="flex flex-wrap gap-2 @max-2xl:basis-full">
        {choose}
        <SourceForm projectId={projectId} initialKind="film" onSaved={onSaved}
          trigger={<Button variant="quiet"><LinkIcon size={20} aria-hidden="true" className="@max-xs:hidden" />Log a link</Button>} />
      </div>}
    </header>
    {fileError && <p ref={fileAlert} tabIndex={-1} role="alert" className="mb-4 text-ui text-red [overflow-wrap:anywhere]">{fileError}</p>}
    {video && !!clips.length && searchField}
    {video && <FilmPlayer projectId={projectId} video={video} onClose={closeVideo} onDurationChange={setDuration} onSaved={source => onSaved(source, true)}
      visible={visible} query={query} onReview={openVideo} selected={selected} onSelect={id => { setExpanded(id); toggleSelected(id); }} loading={loading || incomplete} />}
    <p className="sr-only" role="status">{saved && `Saved ${saved.source.title}, version ${saved.source.revision}.`}</p>
    {loading && <p role="status" className="mb-4 text-ui text-ink-2">Loading film notes…</p>}
    {error && <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 text-ui text-ink-2">
      {error}<Button size="sm" onClick={retry}>Try again</Button>
      {sourceId != null && <Button size="sm" onClick={() => openSourceTool("scout")}>All film notes</Button>}
    </div>}
    {firstClip && <div className="grid min-w-0 gap-4 border-t border-line pt-4 @md:gap-6 @md:pt-6 @2xl:grid-cols-[14rem_minmax(0,1fr)] @2xl:gap-8">
      <div className="grid content-start justify-items-start gap-3">
        <h2 className="font-head text-section leading-7 font-semibold tracking-tight">Log your first clip</h2>
        <p className="text-ui leading-6 text-ink-2">Open a video to mark plays as you watch, or log a link with a timecode. Collect your notes in a scouting notebook.</p>
        {choose}
        <p className="text-meta text-ink-2">Local videos stay on this device.</p>
        <FilmImport projectId={projectId} example clips={clips} onImported={onImported} />
      </div>
      <FirstClipForm projectId={projectId} onSaved={onSaved} />
    </div>}
    {!!clips.length && <>
      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2 @md:gap-3">
        {!video && searchField}
        {clips.length > 1 && <SegmentedControl label="Sort clips by" options={["Recent", "Timecode"]} value={order} onChange={setOrder}
          className="@max-sm:[&>.ds-segment]:px-2" />}
        <FilmNotebook projectId={projectId} projects={projects} clips={selected.size ? chosen : visible} loading={loading || incomplete}
          title={`Scouting · ${selectionTitle}`.slice(0, 160)} />
      </div>
      {selected.size > 0 && !loading && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-ui">
        <span role="status">{incomplete ? "Your selection is incomplete. Retry loading or clear it."
          : <>{chosen.length} selected for notebook{hiddenCount > 0 && ` · ${hiddenCount} outside this search`}</>}</span>
        <Button variant="quiet" size="sm" onClick={() => { setSelected(new Set()); search.current?.focus(); }}>Clear selection</Button>
      </div>}
      <ul className="divide-y divide-line border-y border-line" aria-label="Film notes">{visible.map(clip =>
        <ClipRow key={clip.source.id} clip={clip} query={query} expanded={clip === active} onSaved={onSaved} video={video} openVideo={openVideo}
          checked={selected.has(clip.source.id)} onCheck={() => toggleSelected(clip.source.id)}
          toggle={() => setExpanded(clip === active ? null : clip.source.id)} />
      )}</ul>
      {!visible.length && !loading && <div className="grid justify-items-center gap-3 py-8">
        <p className="text-ui font-medium">No matching clips</p>
        <Button variant="quiet" size="sm" onClick={() => { filter(""); search.current?.focus(); }}>Clear search</Button>
      </div>}
    </>}
  </section>;
}

export function FilmRoom(props: RoomProps) {
  return <FilmLog key={`${props.projectId}:${props.sourceId}:${props.sourceRevision}`} {...props} />;
}
