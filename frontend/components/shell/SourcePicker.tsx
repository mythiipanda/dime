"use client";

import { useEffect, useState } from "react";
import { FilesIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { listSources, sourceContext, sourceLabels, type SourceSummary } from "@/lib/integrations";
import type { ViewContext } from "@/lib/view-context";
import type { ProjectIndex } from "./useProjects";

type Props = {
  index: ProjectIndex;
  onPick: (context: ViewContext) => void;
};

export function SourcePicker({ index, onPick }: Props) {
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="quiet" className="composer-source" size="sm" aria-label="Choose source" title="Choose source">
        <FilesIcon size={16} aria-hidden="true" /><span>Choose source</span>
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" side="top" collisionPadding={12} className="w-80 max-w-[calc(100vw-24px)] gap-2 p-2" aria-label="Choose source">
      <SourceOptions index={index} onPick={context => { setOpen(false); onPick(context); }} />
    </PopoverContent>
  </Popover>;
}

function SourceOptions({ index, onPick }: Props) {
  const [sources, setSources] = useState<SourceSummary[]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const request = new AbortController();
    listSources(undefined, request.signal).then(result => {
      if (!request.signal.aborted) setSources(result);
    }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, []);
  const projectNames = new Map(index.projects.map(project => [project.id, project.name]));
  const term = query.trim().toLowerCase();
  const matches = sources?.filter(source => [source.title, projectNames.get(source.project_id), sourceLabels[source.kind]]
    .some(field => field?.toLowerCase().includes(term)))
    .sort((a, b) => Number(b.project_id === index.current?.id) - Number(a.project_id === index.current?.id));
  return <>
    <TextField type="search" placeholder="Search all projects" aria-label="Search sources" value={query} onChange={event => setQuery(event.target.value)} />
    {matches?.length ? <div className="max-h-64 overflow-auto">
      {matches.map(source => <button key={source.id} type="button" className="composer-menu-row" onClick={() => onPick(sourceContext(source))}>
        <span className="min-w-0">
          <span className="block truncate font-medium">{source.title}</span>
          <span className="block truncate text-meta text-ink-2">
            {[projectNames.get(source.project_id), sourceLabels[source.kind], `Version ${source.revision}`].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>)}
    </div> : <p className="p-2 text-ui text-ink-2" role="status">
      {failed ? "Couldn’t load sources. Reopen the picker to try again." : !sources ? "Loading sources…" : sources.length ? "No matching sources." : "Add a file, link or note in Sources to use it in a question."}
    </p>}
  </>;
}
