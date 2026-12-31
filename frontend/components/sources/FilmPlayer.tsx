"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PlusIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import type { SourceSnapshot } from "@/lib/integrations";
import { playheadTime, seconds } from "./film";
import { SourceForm } from "./SourceForm";

export type VideoSelection = { file: File; timecode?: string };

export function FilmPlayer({ projectId, video, onClose, onSaved }: {
  projectId: string; video: VideoSelection; onClose: () => void; onSaved: (source: SourceSnapshot) => void;
}) {
  const { file } = video;
  const frame = useRef<HTMLElement>(null);
  const media = useRef<HTMLVideoElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [loaded, setLoaded] = useState<{ file: File; duration?: number }>();
  const [marked, setMarked] = useState("");
  const duration = loaded?.file === file ? loaded.duration : undefined;
  const failed = loaded?.file === file && !duration;
  const seek = video.timecode ? seconds(video.timecode) : 0;
  const error = failed ? "Couldn’t play this file. Choose a video this browser supports, such as an H.264 MP4."
    : duration && !(seek >= 0 && seek < duration) ? "This clip starts beyond the end of the selected video." : "";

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
    if (!duration) return;
    const player = media.current!;
    player.pause();
    player.currentTime = seek;
    player.focus({ preventScroll: true });
    frame.current?.scrollIntoView?.({ block: "nearest" });
  }, [duration, video, seek, error]);

  function markPlay() {
    const player = media.current!;
    player.pause();
    setMarked(playheadTime(player.currentTime, player.duration));
  }

  function control(event: KeyboardEvent<HTMLVideoElement>) {
    if (!duration || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.key !== " " && event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    // Chromium also toggles playback on keyup inside its native controls.
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "keyup") return;
    const player = event.currentTarget;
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

  return <section ref={frame} aria-label="Local video" className="mb-6 grid min-w-0 gap-3 border-y border-line py-4">
    <video ref={media} controls playsInline preload="metadata" disableRemotePlayback tabIndex={0}
      aria-label={`Review ${file.name}`} hidden={failed} aria-keyshortcuts="Space ArrowLeft ArrowRight"
      onKeyDownCapture={control} onKeyUpCapture={control}
      className="aspect-video max-h-[min(24rem,48dvh)] w-full rounded-control bg-inset object-contain"
      onLoadedMetadata={event => {
        const player = event.currentTarget;
        const valid = player.videoWidth && Number.isFinite(player.duration) && player.duration > 0;
        setLoaded({ file, duration: valid ? player.duration : undefined });
      }}
      onError={() => setLoaded({ file })} />
    {error ? <p ref={alert} tabIndex={-1} role="alert" className="text-ui text-red">{error}</p>
      : !duration && <p role="status" className="text-ui text-ink-2">Opening video…</p>}
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="line-clamp-2 text-ui font-medium [overflow-wrap:anywhere]" title={file.name}><bdi>{file.name}</bdi></p>
        {duration && <p className="mt-1 text-meta text-ink-2 any-pointer-coarse:hidden">Space plays or pauses. Left and right arrows step one second.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="quiet" onClick={onClose}>Close video</Button>
        <SourceForm projectId={projectId} initialKind="film" onSaved={onSaved}
          localFilm={{ file_name: file.name, file_size: file.size, file_modified: file.lastModified, timecode: marked }}
          trigger={<Button disabled={!duration} variant="accent" onClick={markPlay} className="@max-sm:px-3">
            <PlusIcon size={20} aria-hidden="true" className="@max-xs:hidden" />Log this play
          </Button>} />
      </div>
    </div>
  </section>;
}
