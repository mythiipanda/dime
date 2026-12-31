import { shownRows } from "@/lib/dashboard";
import { sourceChangeLabel } from "@/lib/dashboard-updates";
import { cellLabel, cellSources, type Notebook, type NotebookCell } from "@/lib/notebooks";
import { notebookChanges } from "@/lib/notebook-versions";
import { QuietDetails } from "../ds/QuietDetails";
import { NotebookMarkdown } from "./NotebookMarkdown";
import { QueryResult } from "./DashboardTile";
import { ResultChange } from "./ResultChange";

type Change = ReturnType<typeof notebookChanges>[number];
type Labels = [string, string];

function tileDescription(cell: NotebookCell) {
  const pin = cell.dashboard;
  if (!pin) return "Not pinned";
  const format = { auto: "Automatic", metric: "Metric", table: "Table", bar: "Bar chart" }[pin.display];
  return [pin.title, format, pin.label_column, pin.value_column, pin.wide && "Full width"].filter(Boolean).join(" · ");
}

function CellContent({ cell }: { cell: NotebookCell }) {
  if (cell.kind === "markdown") return <NotebookMarkdown>{cell.source}</NotebookMarkdown>;
  const answered = cell.kind === "sql" ? cell.result?.columns : cell.result?.answer;
  return <>
    {cell.error && <p className="text-meta text-red">{answered && "Last run failed. Showing the previous result. "}{cell.error}</p>}
    {cell.kind === "ask" ? <>
      <p className="whitespace-pre-wrap font-medium">{cell.source}</p>
      {cell.result?.answer && <p className="whitespace-pre-wrap">{cell.result.answer}</p>}
    </> : answered && <QueryResult cell={cell} />}
    <p className="text-meta text-ink-2">{answered ? [
      ...cellSources(cell), cell.ran_at && new Date(cell.ran_at).toLocaleString(), shownRows(cell),
    ].filter(Boolean).join(" · ") : "No saved result"}</p>
    {cell.kind === "sql" && <QuietDetails label="View query" subtle className="mt-0 any-pointer-coarse:[&>summary]:min-h-11">
      <code className="whitespace-pre-wrap text-meta">{cell.source}</code>
    </QuietDetails>}
  </>;
}

export function VersionSnapshot({ book }: { book: Notebook }) {
  return <div className="text-ui">
    <h3 className="font-head text-body font-semibold">{book.title}</h3>
    {book.cells.map((cell, index) => <section key={cell.id} className="update-tile grid min-w-0 gap-2">
      <h4 className="font-semibold">{cell.dashboard?.title || cellLabel(index, cell.kind)}</h4>
      {cell.dashboard && <p className="text-meta text-ink-2">{cellLabel(index, cell.kind)} · On dashboard</p>}
      <CellContent cell={cell} />
    </section>)}
    {!book.cells.length && <p className="mt-2 text-ink-2">No cells in this version.</p>}
  </div>;
}

function QueryChanges({ old, next, labels }: { old: NotebookCell; next: NotebookCell; labels: Labels }) {
  const prior = old.result?.sources;
  const revised = next.result?.sources;
  const sameSource = prior?.length === 1 && revised?.length === 1 && prior[0].id === revised[0].id
    && cellSources(old).length === 1 && cellSources(next).length === 1;
  const source = sameSource && (prior[0].revision !== revised[0].revision || prior[0].title !== revised[0].title)
    ? sourceChangeLabel({ from: prior[0], to: revised[0] }) : undefined;
  const tiles = tileDescription(old) !== tileDescription(next);
  const details = [old, next].map(cell => [
    tiles && tileDescription(cell), !source && cellSources(cell).join(" · "),
  ].filter(Boolean).join(" · "));
  return <>
    <ResultChange cell={old} next={next} labels={labels} />
    {(details.some(Boolean) || old.error || next.error) &&
      (details[0] === details[1] && !old.error && !next.error
        ? <p className="mt-2 text-meta text-ink-2">{details[0]}</p>
        : <div className="update-pair mt-2">
          {[old, next].map((cell, i) => <div key={i} className="text-meta text-ink-2">
            <span className="font-medium">{labels[i]}</span>{details[i] && " · " + details[i]}
            {cell.error && <p className="text-red">{cell.error}</p>}
          </div>)}
        </div>)}
    {old.source !== next.source
      ? <QuietDetails label={source ? <>{source}<span className="sr-only">Compare queries</span></> : "Compare queries"}
          subtle className="mt-1 any-pointer-coarse:[&>summary]:min-h-11">
          <div className="update-pair">
            {[old, next].map((cell, i) => <div key={i} className="min-w-0">
              <p className="mb-1 text-meta text-ink-2">{labels[i]}</p>
              <code className="whitespace-pre-wrap text-meta">{cell.source}</code>
            </div>)}
          </div>
        </QuietDetails>
      : source && <p className="mt-2 text-meta text-ink-2">{source}</p>}
  </>;
}

function ChangedCell({ change, labels }: { change: Change; labels: Labels }) {
  const { before, after, entry, moved, edited } = change;
  const old = before?.cell;
  const next = after?.cell;
  const title = entry.cell.dashboard?.title || cellLabel(entry.index, entry.cell.kind);
  const action = !before ? "Added" : !after ? "Removed" : moved
    ? `${edited ? "Edited and moved" : "Moved"} from cell ${before.index + 1} to ${after.index + 1}` : "";
  return <section className="update-tile min-w-0">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h4 className="min-w-0 font-semibold">{title}</h4>
      {action && <p className="text-meta text-ink-2">{action}</p>}
    </div>
    {(edited || !old || !next) && <div className="mt-2">
      {old?.kind === "sql" && next?.kind === "sql"
        ? <QueryChanges old={old} next={next} labels={labels} />
        : <div className={old && next ? "update-pair" : ""}>
          {[old, next].map((cell, i) => cell && <div key={i} className="grid min-w-0 content-start gap-1">
            <p className="text-meta font-medium text-ink-2">{labels[i]}</p>
            {cell.dashboard && <p className="text-meta">{tileDescription(cell)}</p>}
            <CellContent cell={cell} />
          </div>)}
        </div>}
    </div>}
  </section>;
}

export function VersionChanges({ before, after, labels }: { before: Notebook; after: Notebook; labels: Labels }) {
  const cells = notebookChanges(before, after);
  const renamed = before.title !== after.title;
  return <div className="text-ui [overflow-wrap:anywhere]">
    <h3 className="pt-4 font-head text-body font-semibold">Changes since {labels[0] === "Shared copy" ? "sharing" : labels[0].toLowerCase()}</h3>
    {renamed && <section className="update-tile">
      <h4 className="mb-2 font-semibold">Notebook title</h4>
      <dl className="update-pair">
        {[before, after].map((book, i) => <div key={i}><dt>{labels[i]}</dt><dd>{book.title}</dd></div>)}
      </dl>
    </section>}
    {cells.map(change => <ChangedCell key={change.id} change={change} labels={labels} />)}
    {!cells.length && !renamed && <p className="py-4 text-ink-2">The notes, calculations and dashboard are the same.</p>}
  </div>;
}
