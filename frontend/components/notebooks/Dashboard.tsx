"use client";

import { useRef, useState } from "react";
import { ArrowsClockwiseIcon, CaretDownIcon, CaretRightIcon, NotebookIcon, PlayIcon, PlusIcon, PushPinIcon, SquaresFourIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { openSourceTool } from "@/lib/open-work";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { money } from "@/lib/contracts";
import { Checkbox } from "@/components/ds/Checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Notebook, NotebookCell } from "@/lib/notebooks";
import { pinDefaults } from "@/lib/dashboard";
import { linkedUpdates, type Tile, type UpdatePlan } from "@/lib/dashboard-updates";
import type { SourceSummary } from "@/lib/integrations";
import { mapSqlIdentifiers, sourceIdentifier } from "@/lib/sql-identifiers";
import { SourceUpdates, useSourceUpdates } from "./SourceUpdates";
import { DashboardTile } from "./DashboardTile";
import type { useNotebookRuns } from "./useNotebookRuns";

type SavePins = (update: (current: Notebook) => Notebook, immediate?: boolean) => void;

export function CellPin({ cell, index, save }: { cell: NotebookCell; index: number; save: SavePins }) {
  const label = cell.dashboard ? "Remove from dashboard" : "Pin to dashboard";
  return <Button size="icon" variant="quiet" aria-label={`${label}, cell ${index + 1}`} title={label}
    aria-pressed={!!cell.dashboard} className={cell.dashboard ? "text-accent-ink" : "text-ink-2"}
    onClick={() => save(current => ({
      ...current, cells: current.cells.map(item => item.id !== cell.id ? item : {
        ...item, dashboard: item.dashboard ? undefined : pinDefaults(item, index),
      }),
    }))}>
    <PushPinIcon weight={cell.dashboard ? "fill" : "regular"} size={16} aria-hidden="true" />
  </Button>;
}

function ChooseCells({ book, save }: { book: Notebook; save: SavePins }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button size="sm" variant="secondary"><PlusIcon size={16} aria-hidden="true" />Choose cells</Button></DialogTrigger>
    <DialogContent className="p-6">
      <DialogTitle className="text-body font-semibold">Show on dashboard</DialogTitle>
      <DialogDescription className="mt-1 text-ui text-ink-2">Tiles follow the order of the cells in your notebook.</DialogDescription>
      <div className="dashboard-chooser">
        {book.cells.map((cell, index) => <label key={cell.id}>
          <Checkbox checked={!!cell.dashboard} onChange={event => {
            const checked = event.target.checked;
            save(current => ({
              ...current, cells: current.cells.map(item => item.id !== cell.id ? item : {
                ...item, dashboard: checked ? pinDefaults(item, index) : undefined,
              }),
            }));
          }} />
          <span><strong>{cell.dashboard?.title ?? pinDefaults(cell, index).title}</strong><span>{cell.source || "Empty cell"}</span></span>
        </label>)}
      </div>
      <div className="mt-4 flex justify-end"><Button variant="primary" size="sm" onClick={() => setOpen(false)}>Done</Button></div>
    </DialogContent>
  </Dialog>;
}

function queryInputs(sql: string, sources: SourceSummary[]) {
  const labels = new Set<string>();
  try {
    mapSqlIdentifiers(sql, name => {
      const match = sourceIdentifier.exec(name);
      const source = match && sources.find(item => item.id === match[1]);
      if (source) labels.add(`${source.title} · ${match[2] ? "v" + match[2] : "Latest"}`);
      return undefined;
    });
  } catch { return ""; }
  return Array.from(labels).join(" · ");
}

const displayLabel = { auto: "Automatic", bar: "Bar chart", metric: "Single value", table: "Table" };

function QueryList({ queries, sources, edit }: { queries: Tile[]; sources: SourceSummary[]; edit?: (id: string) => void }) {
  return <div className="divide-y divide-line-soft border-y border-line-soft">
    {queries.map(cell => {
      const inputs = queryInputs(cell.source, sources);
      return <details key={cell.id} className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-control px-2 py-3 text-ui hover:bg-hover [&::-webkit-details-marker]:hidden">
          <CaretRightIcon size={16} aria-hidden="true" className="shrink-0 text-ink-3 transition-transform duration-[var(--motion-fast)] group-open:rotate-90 motion-reduce:transition-none" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="font-medium">{cell.dashboard.title}</span>
            {inputs && <span className="mt-1 block text-meta text-ink-2">{inputs}</span>}
          </span>
          <span className="text-meta text-ink-2">{displayLabel[cell.dashboard.display]}</span>
        </summary>
        <div className="pb-4 pl-8">
          <pre className="whitespace-pre-wrap rounded-control bg-inset p-3 text-meta [overflow-wrap:anywhere]">{cell.source}</pre>
          {edit && <Button className="mt-2" size="sm" onClick={() => edit(cell.id)}>Edit in notebook</Button>}
        </div>
      </details>;
    })}
  </div>;
}

function ReopenAnalysis({ book, disabled }: { book: Notebook; disabled: boolean }) {
  const seen = new Set<string>();
  const plans = book.cells.flatMap(cell => {
    const link = cell.analysis;
    const source = cell.result?.sources?.[0];
    if (!link || !source || !cell.dashboard || seen.has(link.group)) return [];
    seen.add(link.group);
    return [{ source, link, title: cell.dashboard.title }];
  });
  if (!plans.length) return null;
  const open = ({ source, link }: typeof plans[number]) => openSourceTool(link.kind === "payroll" ? "cap" : "compare",
    source, { book: book.id, group: link.group });
  if (plans.length === 1) {
    const { link } = plans[0];
    const label = link.kind === "payroll" ? "Reopen plan" : link.selected.length ? "Reopen comparison" : "Reopen ranking";
    return <Button variant="quiet" size="sm" disabled={disabled} onClick={() => open(plans[0])}>{label}</Button>;
  }
  return <OverflowMenu label="Reopen analysis" align="start" contentClassName="w-80 [&>button]:h-auto [&>button]:shrink-0 [&>button]:py-2"
    trigger={<>Reopen analysis<CaretDownIcon size={16} aria-hidden="true" /></>}>
    {plans.map(plan => {
      const { link, source, title } = plan;
      const summary = link.kind === "payroll" ? (link.threshold ? money(link.threshold) + " limit" : "")
        : link.selected.join(" vs ") || link.view.search || link.view.filters.map(filter => filter.value).join(" · ");
      return <OverflowMenuItem key={link.group} disabled={disabled} onSelect={() => open(plan)}>
        <span className="min-w-0 whitespace-normal text-left [overflow-wrap:anywhere]">
          {title}{summary && ` · ${summary}`}
          <span className="block text-meta text-ink-2">{source.title} · v{source.revision}</span>
        </span>
      </OverflowMenuItem>;
    })}
  </OverflowMenu>;
}

type DashboardProps = Pick<ReturnType<typeof useNotebookRuns>, "running" | "refreshing" | "refreshQueries" | "cancel"> & {
  book: Notebook;
  save: SavePins;
  edit?: (cellId?: string) => void;
};

export function Dashboard({ book, running, refreshing, refreshQueries, cancel, save, edit }: DashboardProps) {
  const cells = book.cells.filter((cell): cell is Tile => !!cell.dashboard);
  const queries = cells.filter(cell => cell.kind === "sql");
  const busy = Object.values(running).some(Boolean);
  const firstRun = queries.length > 0 && queries.every(cell => !cell.result && !cell.error);
  const preview = firstRun && cells.length === queries.length;
  const groups = new Set(queries.map(cell => cell.analysis?.group).filter(Boolean));
  const linked = book.cells.filter(cell => cell.dashboard || groups.has(cell.analysis?.group));
  const { sources, plan, checking, failed, retry, recheck } = useSourceUpdates(book.id, linked, preview && queries.some(cell => /src_[a-f0-9]{32}/i.test(cell.source)));
  const [waiting, setWaiting] = useState(0);
  const [interrupted, setInterrupted] = useState(false);
  const [review, setReview] = useState<UpdatePlan[]>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const action = useRef<HTMLButtonElement>(null);
  function reviewUpdates(items: UpdatePlan[]) {
    trigger.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setReview(linkedUpdates(items, plan));
  }
  async function refresh(cellId?: string) {
    setInterrupted(false);
    if (await refreshQueries(setWaiting, cellId) === "changed") {
      setInterrupted(true);
      retry();
    }
  }
  return <div className="dashboard">
    <div className="dashboard-toolbar">
      <p className="flex flex-wrap items-center justify-between gap-2"><span role="status">{refreshing ? `Running query ${refreshing.current} of ${refreshing.total}…` :
        `${cells.length} ${cells.length === 1 ? "tile" : "tiles"}${book.revision ? ` · Version ${book.revision}` : ""}`}</span>
        <ReopenAnalysis book={book} disabled={busy} />
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {book.cells.length > 0 && <ChooseCells book={book} save={save} />}
        {refreshing ? <Button size="sm" variant="secondary" onClick={() => cancel(Object.keys(running)[0])}>Cancel refresh</Button>
          : plan.length > 0 ? <Button ref={action} variant="primary" size="sm" disabled={busy} onClick={() => reviewUpdates(plan)}>Review updates ({plan.length})</Button>
          : queries.length > 0 && <Button ref={action} variant="primary" size="sm" onClick={() => void refresh()} disabled={busy || checking}>
          {firstRun ? <><PlayIcon size={16} aria-hidden="true" />{queries.length === 1 ? "Run query" : `Run ${queries.length} queries`}</>
            : <><ArrowsClockwiseIcon size={16} aria-hidden="true" />Refresh queries</>}
        </Button>}
      </div>
    </div>
    {refreshing && waiting > 0 && <p className="mb-4 text-ui text-ink-2" role="status">The server is busy. Refresh will resume in up to {waiting} seconds.</p>}
    {interrupted && <p className="mb-4 text-ui text-ink-2" role="status">A source changed during refresh. Your saved results are unchanged.</p>}
    {review && <SourceUpdates plan={review} book={book} save={save} target={review.some(item => !item.cell.dashboard) ? "cell" : "tile"}
      close={() => { setReview(undefined); setInterrupted(false); recheck(); }}
      restoreFocus={() => (trigger.current?.isConnected ? trigger.current : action.current)?.focus()} />}
    {failed && <div className="mb-4 flex flex-wrap items-center gap-2 text-ui text-ink-2" role="status">
      Couldn’t check for new source versions.<Button variant="quiet" size="sm" onClick={retry}>Check again</Button>
    </div>}
    {cells.length === 0 ? <div className="dashboard-empty">
      <SquaresFourIcon size={24} aria-hidden="true" />
      <h2>{book.cells.length ? "Choose what to track" : "Start in the notebook"}</h2>
      <p>{book.cells.length ? "Choose a query, note or saved answer to show it here." : "Add a query, a question or a note, then pin it to this dashboard."}</p>
      {!book.cells.length && edit && <Button variant="primary" onClick={() => edit()} size="sm">
        <NotebookIcon size={16} aria-hidden="true" />Open notebook
      </Button>}
    </div> : preview ? <QueryList queries={queries} sources={sources ?? []} edit={!busy ? edit : undefined} /> :
    <div className="dashboard-grid">
      {cells.map(cell => <DashboardTile key={cell.id} cell={cell} running={!!running[cell.id]}
        edit={edit && (() => edit(cell.id))}
        checking={busy || (checking && !!cell.result?.sources?.length)}
        outdated={plan.find(item => item.cell === cell)}
        refresh={() => {
          const update = plan.find(item => item.cell === cell);
          if (update) reviewUpdates([update]);
          else void refresh(cell.id);
        }}
        save={dashboard => save(current => ({
          ...current, cells: current.cells.map(item => item.id !== cell.id ? item : { ...item, dashboard }),
        }))} />)}
    </div>}
  </div>;
}
