"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { downloadText } from "@/lib/download";
import type { Clip } from "./film";
import { subtitleCues, webVtt } from "./film-subtitles";

type Props = {
  filename: string; duration: number; sequence: Clip[]; selected: ReadonlySet<string>; currentId?: string; filtered?: boolean;
};

function Preview({ filename, duration, sequence, selected, currentId, filtered }: Props) {
  const [notes, setNotes] = useState(false);
  const cues = useMemo(() => subtitleCues(sequence, selected, notes), [sequence, selected, notes]);
  // A citation opens one play in the full film. Don't include adjacent plays by default.
  const [chosen, setChosen] = useState(() => {
    if (selected.size || filtered || cues.length === 1) return new Set(cues.map(cue => cue.id));
    return new Set(currentId ? [currentId] : []);
  });
  const included = cues.filter(cue => chosen.has(cue.id));
  const outside = selected.size ? selected.size - cues.length : 0;
  return <div className="grid min-w-0 gap-4">
    <div>
      <DialogTitle className="font-head text-section leading-7 font-semibold">Download subtitles</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2 [overflow-wrap:anywhere]">
        Load Scouting.vtt alongside <bdi>{filename}</bdi> in a compatible video player. Share the video separately.
      </DialogDescription>
    </div>
    {cues.length ? <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <label className="group flex min-h-11 cursor-pointer items-center gap-2 text-ui">
          <Checkbox checked={notes} onChange={event => setNotes(event.target.checked)} />
          Include note excerpts
        </label>
        <div className="flex items-center gap-2">
          <span role="status" className="py-2 text-meta text-ink-2">{included.length} of {cues.length} included</span>
          {!selected.size && cues.length > 1 && <Button variant="quiet" size="sm" onClick={() =>
            setChosen(included.length === cues.length ? new Set() : new Set(cues.map(cue => cue.id)))}>
            {included.length === cues.length ? "Clear all" : "Select all"}
          </Button>}
        </div>
      </div>
      <fieldset className="min-w-0">
        <legend className="sr-only">Subtitle preview</legend>
        <div className="max-h-[min(20rem,40dvh)] divide-y divide-line overflow-y-auto overscroll-contain border-y border-line">
          {cues.map(cue => <label key={cue.id}
            className="group flex min-h-11 cursor-pointer items-start gap-3 px-2 py-3 text-ui hover:bg-hover">
            <Checkbox checked={chosen.has(cue.id)} onChange={event => {
              const next = new Set(chosen);
              if (event.target.checked) next.add(cue.id);
              else next.delete(cue.id);
              setChosen(next);
            }} />
            <span className="shrink-0 text-ink-2 tabular-nums">{cue.timecode}
              {cue.version && <span className="mt-1 block text-meta">{cue.version}</span>}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <bdi className={chosen.has(cue.id) ? "block font-medium" : "block text-ink-2"}>{cue.title}</bdi>
              {chosen.has(cue.id) && cue.note && <bdi className="mt-1 block text-ink-2">{cue.note}</bdi>}
            </span>
          </label>)}
        </div>
      </fieldset>
      {outside > 0 && <p className="mt-2 text-meta text-ink-2">
        {outside} selected {outside === 1 ? "clip is" : "clips are"} outside this video{filtered && " or search"}.
      </p>}
    </div> : <p className="text-ui">No selected clips match this video{filtered && " and search"}. Change your selection to download subtitles.</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <DialogClose asChild><Button variant="quiet">Cancel</Button></DialogClose>
      <DialogClose asChild><Button variant="accent" disabled={!included.length}
        onClick={() => downloadText("Scouting.vtt", webVtt(included, duration), "text/vtt")}>
        Download .vtt
      </Button></DialogClose>
    </div>
  </div>;
}

export function FilmSubtitles({ onOpen, disabled, ...props }: Props & { onOpen: () => void; disabled?: boolean }) {
  return <Dialog onOpenChange={open => { if (open) onOpen(); }}>
    <DialogTrigger asChild><Button variant="quiet" size="sm" disabled={disabled}>Download subtitles</Button></DialogTrigger>
    <DialogContent className="p-4 sm:p-6"><Preview {...props} /></DialogContent>
  </Dialog>;
}
