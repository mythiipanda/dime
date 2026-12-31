"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowCounterClockwiseIcon, CaretLeftIcon, CaretRightIcon, FilmStripIcon, PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import type { SourceSnapshot } from "@/lib/integrations";
import { playheadTime, reviewClips, seconds, type Clip } from "./film";
import { FilmNote } from "./FilmNote";
import { FilmSubtitles } from "./FilmSubtitles";
import { SourceForm } from "./SourceForm";

export type VideoSelection = { file: File; cue?: Pick<SourceSnapshot, "id" | "selection">; keepPosition?: boolean };

export function FilmPlayer({ projectId, video, onClose, onSaved, onDurationChange, visible, query, onReview, selected, onSelect, loading }: {
  projectId: string; video: VideoSelection; onClose: () => void; onSaved: (source: SourceSnapshot) => void;
  onDurationChange: (duration?: number) => void;
  visible: Clip[]; query: string; onReview: (clip: Clip) => void;
  selected: ReadonlySet<string>; onSelect: (id: string) => void; loading: boolean;
}) {
  const { file } = video;
  const frame = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLVideoElement>(null);
  const resumeReview = useRef(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const [loaded, setLoaded] = useState<{ file: File; duration?: number }>();
  const [marked, setMarked] = useState("");
  const duration = loaded?.file === file ? loaded.duration : undefined;
  const failed = loaded?.file === file && !duration;
  const seek = video.cue ? seconds(video.cue.selection) : 0;
  const sequence = useMemo(() => duration ? reviewClips(visible, file, duration) : [], [visible, file, duration]);
  const index = sequence.findIndex(clip => clip.source.id === video.cue?.id);
  const current = sequence[index];
  const error = failed ? "Couldn’t play this file. Choose a video this browser supports, such as an H.264 MP4."
    : duration && !(seek >= 0 && seek < duration) ? "This clip starts beyond the end of the selected video." : "";

  useEffect(() => { onDurationChange(duration); }, [duration, onDurationChange]);

  useEffect(() => {
    const player = media.current!;
    const url = URL.createObjectURL(file);
    player.src = url;
    return () => {
      player.pause();
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    if (error) { alert.current?.focus(); return; }
    if (!duration || video.keepPosition) return;
    const player = media.current!;
    player.currentTime = seek;
    if (!frame.current?.querySelector("input:focus")) player.focus({ preventScroll: true });
    frame.current?.scrollIntoView?.({ block: "nearest" });
  }, [duration, video, seek, error]);

  function returnToPlayer() {
    // The dialog returns focus to its trigger after closing. Only a save should resume review.
    if (!resumeReview.current) return;
    resumeReview.current = false;
    media.current?.focus({ preventScroll: true });
    frame.current?.scrollIntoView?.({ block: "nearest" });
  }

  function markPlay() {
    const player = media.current!;
    player.pause();
    setMarked(playheadTime(player.currentTime, player.duration));
  }

  function control(event: KeyboardEvent<HTMLDivElement>) {
    if (!duration || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.key === "[" || event.key === "]") {
      if (!sequence.length) return;
      event.preventDefault();
      event.stopPropagation();
      const target = event.key === "]" ? index + 1 : (current ? index : sequence.length) - 1;
      if (event.type === "keydown" && !event.repeat && sequence[target]) onReview(sequence[target]);
      return;
    }
    const player = media.current;
    if (!player || event.target !== player || ![" ", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    // Chromium also toggles playback on keyup inside its native controls.
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "keyup") return;
    if (event.key === " ") {
      if (event.repeat) return;
      if (player.paused) void player.play().catch(() => { if (player.error) setLoaded({ file }); });
      else player.pause();
    } else {
      player.pause();
      const next = Math.floor(player.currentTime) + (event.key === "ArrowLeft" ? -1 : 1);
      player.currentTime = Math.max(0, Math.min(next, Math.ceil(player.duration) - 1));
    }
  }

  return <section aria-label="Local video" className="mb-4 grid min-w-0 gap-3 border-b border-line py-4">
    <div ref={frame} className="grid min-w-0 scroll-my-2 gap-2" onKeyDownCapture={control} onKeyUpCapture={control}>
      <video ref={media} controls playsInline preload="metadata" disableRemotePlayback tabIndex={0}
        aria-label={`Review ${file.name}`} hidden={failed} aria-keyshortcuts={sequence.length ? "Space ArrowLeft ArrowRight [ ]" : "Space ArrowLeft ArrowRight"}
        className="aspect-video max-h-[min(24rem,48dvh)] w-full rounded-control bg-inset object-contain"
        onLoadedMetadata={event => {
          const player = event.currentTarget;
          const valid = player.videoWidth && Number.isFinite(player.duration) && player.duration > 0;
          setLoaded({ file, duration: valid ? player.duration : undefined });
        }}
        onError={() => setLoaded({ file })} />
      {error ? <p ref={alert} tabIndex={-1} role="alert" className="text-ui text-red">{error}</p>
        : !duration && <p role="status" className="text-ui text-ink-2">Opening video…</p>}
      {current ? <section aria-label="Clip review" className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 @lg:grid-cols-[auto_minmax(0,1fr)_auto] @lg:gap-x-4">
        <div className="flex items-center gap-1">
          <Button size="icon" aria-label="Previous clip" aria-keyshortcuts="[" title="Previous clip" disabled={index === 0} onClick={() => onReview(sequence[index - 1])}>
            <CaretLeftIcon size={20} aria-hidden="true" />
          </Button>
          <span className="min-w-12 text-center text-ui font-medium tabular-nums" role="status" aria-atomic="true">
            <span className="sr-only">Clip </span>{index + 1} of {sequence.length}
            <span className="sr-only"> in timecode order · {current.source.selection} · {current.source.title}</span>
          </span>
          <Button size="icon" aria-label="Next clip" aria-keyshortcuts="]" title="Next clip" disabled={index === sequence.length - 1} onClick={() => onReview(sequence[index + 1])}>
            <CaretRightIcon size={20} aria-hidden="true" />
          </Button>
        </div>
        <div className="col-span-full -ml-3 flex min-w-0 items-center gap-1 @lg:col-span-1 @lg:ml-0">
          <Button variant="quiet" size="sm" className="text-accent-ink tabular-nums" aria-label={`Return to ${current.source.selection}`} onClick={() => onReview(current)}>
            <ArrowCounterClockwiseIcon size={16} aria-hidden="true" />{current.source.selection}
          </Button>
          <h2 className="line-clamp-2 min-w-0 text-body font-semibold [overflow-wrap:anywhere]" title={current.source.title}>{current.source.title}</h2>
          {current.newer && <span className="ml-1 shrink-0 text-meta text-ink-2">v{current.source.revision} of {current.newer}</span>}
        </div>
        <label className="group col-start-2 row-start-1 flex min-h-11 cursor-pointer items-center gap-2 justify-self-end text-ui @lg:col-start-3">
          <Checkbox checked={selected.has(current.source.id)} onChange={() => onSelect(current.source.id)} />
          Select clip
        </label>
        <FilmNote clip={current} query={query} mode="review" />
      </section> : !!sequence.length && <Button className="justify-self-start" onClick={() => onReview(sequence[0])}>
        <FilmStripIcon size={20} aria-hidden="true" />Review {sequence.length} {sequence.length === 1 ? "clip" : "clips"}
      </Button>}
    </div>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-1 basis-80 items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <bdi className="line-clamp-2 text-ui font-medium [overflow-wrap:anywhere]" title={file.name}>{file.name}</bdi>
            {!!sequence.length && <span className="text-meta text-ink-2">
              {!query.trim() && sequence.length > 1 && "All "}{sequence.length} {query.trim() && "matching "}{sequence.length === 1 ? "clip" : "clips"}
            </span>}
          </p>
          {duration && <p className="mt-1 text-meta text-ink-2 any-pointer-coarse:hidden">
            Space plays or pauses. Left and right step 1s.{sequence.length > 1 && " [ ] change clips."}
          </p>}
        </div>
        {!!duration && !!sequence.length && !error && <FilmSubtitles filename={file.name} duration={duration} sequence={sequence}
          currentId={current?.source.id} filtered={!!query.trim()} selected={selected} disabled={loading} onOpen={() => media.current?.pause()} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" onClick={onClose}>Close video</Button>
        <SourceForm projectId={projectId} initialKind="film" onSaved={source => { resumeReview.current = true; onSaved(source); }}
          localFilm={{ file_name: file.name, file_size: file.size, file_modified: file.lastModified, timecode: marked }}
          trigger={<Button disabled={!duration} variant="accent" onClick={markPlay} onFocus={returnToPlayer} className="@max-sm:px-3">
            <PlusIcon size={20} aria-hidden="true" className="@max-xs:hidden" />Log this play
          </Button>} />
      </div>
    </div>
  </section>;
}
