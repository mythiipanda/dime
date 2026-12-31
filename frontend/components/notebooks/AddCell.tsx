"use client";

import { useRef, useState } from "react";
import { PlusIcon, TableIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SourceSummary } from "@/lib/integrations";
import { MAX_CELLS, type NotebookCellKind } from "@/lib/notebooks";
import { openWorkLocation } from "@/lib/open-work";
import { pinnedSourceTable } from "@/lib/sql-completions";

type Props = {
  count: number;
  projectId?: string;
  sources: SourceSummary[] | null | undefined;
  retry: () => void;
  add: (kind: NotebookCellKind, source?: string) => void;
};

function SourceQuery({ sources, add }: { sources: SourceSummary[]; add: (sql: string) => void }) {
  const [selection, setSelection] = useState("");
  const source = sources.find(item => item.id === selection) ?? sources[0];
  const columns = source.columns.slice(0, 4).join(", ");
  return <div className="grid min-w-0 gap-3">
    <div className="grid min-w-0 gap-1">
      {sources.length === 1 ? <strong className="text-ui font-medium [overflow-wrap:anywhere]">{source.title}</strong> :
        <Select aria-label={`Project source, ${source.title}`} title={source.title} value={source.id} onValueChange={setSelection}
          contentClassName="[&_[role=option]>span:first-child]:whitespace-normal [&_[role=option]>span:first-child]:[overflow-wrap:anywhere]"
          options={sources.map(item => ({ value: item.id, label: item.title }))} />}
      <p className="text-meta text-ink-2 [overflow-wrap:anywhere]">
        <span className="tabular-nums">Version {source.revision} · {source.row_count.toLocaleString()} {source.row_count === 1 ? "row" : "rows"}</span>
        {columns && ` · ${columns}`}{source.columns.length > 4 && ` and ${source.columns.length - 4} more`}
      </p>
    </div>
    <Button className="justify-self-start" size="sm" variant="primary" onClick={() => add(`SELECT *\nFROM ${pinnedSourceTable(source)}`)}>
      <PlusIcon size={16} aria-hidden="true" />Add query
    </Button>
  </div>;
}

export function AddCell({ count, projectId, sources, retry, add }: Props) {
  const [open, setOpen] = useState(false);
  const added = useRef(false);
  const choices = projectId && sources ? sources.filter(item => item.project_id === projectId && pinnedSourceTable(item)) : [];
  if (count >= MAX_CELLS) return <p role="status" className="border-t border-line py-6 text-ui text-ink-2">
    This notebook has reached the {MAX_CELLS}-cell limit. Remove a cell to add another.
  </p>;
  const blank = (["sql", "ask", "markdown"] as const).map(kind =>
    <Button key={kind} variant="secondary" size="sm" className="max-[359px]:gap-1 max-[359px]:px-2" onClick={() => add(kind)}>
      <PlusIcon size={16} aria-hidden="true" />{kind === "sql" ? "SQL" : kind === "ask" ? "Ask" : "Note"} cell
    </Button>);
  const failure = projectId && sources === null && <div role="alert" className="flex flex-wrap items-center gap-2 text-ui text-ink-2">
    Couldn’t load project sources.<Button size="sm" variant="quiet" onClick={retry}>Try again</Button>
  </div>;
  if (count) return <div className={`mt-6 flex-wrap items-center gap-2 border-t border-line pt-6 ${choices.length ? "grid grid-cols-2 sm:flex" : "flex"}`}>
    {choices.length > 0 && <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button size="sm"><TableIcon size={16} aria-hidden="true" />From source</Button></PopoverTrigger>
      <PopoverContent aria-label="Query a project source" align="start" className="w-96"
        onCloseAutoFocus={event => { if (added.current) event.preventDefault(); added.current = false; }}>
        <SourceQuery sources={choices} add={sql => { added.current = true; setOpen(false); add("sql", sql); }} />
      </PopoverContent>
    </Popover>}
    {blank}
    {failure}
  </div>;
  return <div className="flex min-h-[52vh] items-center justify-center border-y border-line py-12">
    <div className="grid min-w-0 w-full max-w-md gap-4">
      <div className="grid gap-1">
        <h2 className="font-head text-section font-semibold tracking-tight">{choices.length ? "Query a project source" : "Add your first cell"}</h2>
        {choices.length > 0 && <p className="text-ui text-ink-2">Run SQL on this version without an API key.</p>}
      </div>
      {failure}
      {projectId && sources === undefined && <p role="status" className="text-ui text-ink-2">Loading project sources…</p>}
      {choices.length > 0 && <SourceQuery sources={choices} add={sql => add("sql", sql)} />}
      {projectId && sources && !choices.length && <div className="grid gap-3">
        <p className="text-ui text-ink-2">Import a file in Sources to query it here, or start with a blank cell.</p>
        <Button size="sm" className="justify-self-start" variant="primary" onClick={() => openWorkLocation("sources", "source", null)}>Open Sources</Button>
      </div>}
      <div className={projectId ? "grid gap-2 border-t border-line pt-4" : undefined}>
        {projectId && <p className="text-meta text-ink-2">Add a blank cell</p>}
        <div className="flex flex-wrap gap-2">{blank}</div>
      </div>
    </div>
  </div>;
}
