"use client";

import { useRef, useState } from "react";
import { ArrowsClockwiseIcon, NotebookIcon, PlusIcon, PushPinIcon, SquaresFourIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { type DashboardPin, type Notebook, type NotebookCell } from "@/lib/notebooks";
import { pinDefaults } from "@/lib/dashboard";
import type { UpdatePlan } from "@/lib/dashboard-updates";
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

type DashboardProps = Pick<ReturnType<typeof useNotebookRuns>, "running" | "refreshing" | "refreshQueries" | "cancel"> & {
  book: Notebook;
  save: SavePins;
  edit?: (cellId?: string) => void;
};

export function Dashboard({ book, running, refreshing, refreshQueries, cancel, save, edit }: DashboardProps) {
  const cells = book.cells.filter((cell): cell is NotebookCell & { dashboard: DashboardPin } => !!cell.dashboard);
  const queries = cells.filter(cell => cell.kind === "sql");
  const busy = Object.values(running).some(Boolean);
  const { plan, checking, failed, retry, recheck } = useSourceUpdates(book.id, queries);
  const [waiting, setWaiting] = useState(0);
  const [interrupted, setInterrupted] = useState(false);
  const [review, setReview] = useState<UpdatePlan[]>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const action = useRef<HTMLButtonElement>(null);
  function reviewUpdates(items: UpdatePlan[]) {
    trigger.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setReview(items);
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
      <p>{cells.length} {cells.length === 1 ? "tile" : "tiles"}{book.revision ? ` · Version ${book.revision}` : ""}</p>
      <div className="flex flex-wrap items-center gap-2">
        {book.cells.length > 0 && <ChooseCells book={book} save={save} />}
        {refreshing ? <Button size="sm" variant="secondary" onClick={() => cancel(Object.keys(running)[0])}>Cancel refresh</Button>
          : plan.length > 0 ? <Button ref={action} variant="primary" size="sm" disabled={busy} onClick={() => reviewUpdates(plan)}>Review updates ({plan.length})</Button>
          : queries.length > 0 && <Button ref={action} variant="primary" size="sm" onClick={() => void refresh()} disabled={busy || checking}>
          <ArrowsClockwiseIcon size={16} aria-hidden="true" />Refresh queries
        </Button>}
      </div>
    </div>
    {refreshing && waiting > 0 && <p className="mb-4 text-ui text-ink-2" role="status">The server is busy. Refresh will resume in up to {waiting} seconds.</p>}
    {interrupted && <p className="mb-4 text-ui text-ink-2" role="status">A source changed during refresh. Your saved results are unchanged.</p>}
    {review && <SourceUpdates plan={review} book={book} save={save}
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
    </div> : <div className="dashboard-grid">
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
