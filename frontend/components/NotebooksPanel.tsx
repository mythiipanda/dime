"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArchiveIcon, NotebookIcon, SquaresFourIcon, PrinterIcon, ArrowDownIcon, ArrowUpIcon, CaretLeftIcon, CaretRightIcon, CopyIcon, DownloadIcon, PushPinIcon, PlayIcon, PlusIcon, ArrowsClockwiseIcon, ShareNetworkIcon, SquareIcon, TrashIcon } from "@phosphor-icons/react";
import { desktopApp } from "@/lib/desktop";
import { getWarehouseCatalog, type WarehouseCatalogTable } from "@/lib/api";
import type { UpdatePlan } from "@/lib/dashboard-updates";
import { sourceTables, sqlCompletions, type Completion, type SqlTable } from "@/lib/sql-completions";
import { addCell, cellArtifact, cellLabel, markdownCellDisplay, MAX_CELL_SOURCE, moveCell, notebookArtifact, notebookMarkdown, removeCell, sqlCellChart, updateCell, type Notebook, type NotebookCell, type NotebookCellKind } from "@/lib/notebooks";
import { createStoredNotebook, forkStoredNotebook, rotateStoredNotebookShare, shareStoredNotebook, type StoredNotebookRef } from "@/lib/notebook-store";
import type { DimeArtifact } from "@/lib/dime-stream";
import { listValidatedObjects } from "./object-listing";
import ArtifactTable from "./dime/ArtifactTable";
import ArtifactChart from "./dime/ArtifactChart";
import { AnswerMarkdown } from "./ds/AnswerMarkdown";
import { Button } from "./ds/Button";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "./ds/OverflowMenu";
import { SyncStatus } from "./ds/SyncStatus";
import { projectItems, type Project } from "@/lib/analyst-projects";
import { NotebookHistory } from "./NotebookHistory";
import { NotebookSaveNotice } from "./NotebookSaveNotice";
import { PAGE_SIZE } from "@/lib/notebook-query";
import { useDraftNotebooks } from "./useNotebookEditor";
import { useNotebookRuns } from "./notebooks/useNotebookRuns";
import { ArchiveNotebook, RestoreNotebook } from "./notebooks/ArchiveNotebook";
import { AddCell } from "./notebooks/AddCell";
import { ExportTemplate, ImportTemplate } from "./notebooks/NotebookTemplate";
import { useToolSelection } from "./shell/ToolAgent";
import { NotebookPrint } from "./notebooks/NotebookPrint";
import { NotebookMarkdown } from "./notebooks/NotebookMarkdown";
import { PayrollNotebook } from "./shell/PayrollNotebook";
import { CellPin, Dashboard } from "./notebooks/Dashboard";
import { SourceUpdatePrompt } from "./notebooks/DashboardTile";
import { SourceUpdates, useSourceUpdates } from "./notebooks/SourceUpdates";
import { ExportButton } from "./sources/ExportButton";
import { cellCsv, cellSources, downloadText, emptyResultMessage, isPartialResult, metricText, notebookDocument } from "@/lib/dashboard";
import { exportDocumentMarkdown } from "@/lib/export-document";
import { exportDocumentFile } from "@/lib/export-file";

const ACTIVE_KEY = "dime_active_notebook";

function chromeCellLabel(index: number, kind: NotebookCellKind): string {
  const canonical = cellLabel(index, kind);
  const match = /^Cell (\d+) · (.+)$/.exec(canonical);
  return match ? `${match[2]} cell ${match[1]}` : canonical;
}

const CLAMP_HEIGHT = 520;

function ClampedOutput({ children }: { children: React.ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [collapsible, setCollapsible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (inner.current) setCollapsible(inner.current.scrollHeight > CLAMP_HEIGHT + 80);
  }, [children]);
  const clamped = collapsible && !expanded;
  return (
    <div className="relative">
      <div
        ref={inner}
        className={clamped ? "overflow-hidden" : undefined}
        style={clamped ? { maxHeight: CLAMP_HEIGHT } : undefined}
      >
        {children}
      </div>
      {clamped && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-surface to-transparent" />}
      {collapsible && (
        <div className={clamped ? "absolute inset-x-0 bottom-2 flex justify-center" : "mt-2 flex justify-center"}>
          <button
            type="button"
            onClick={() => setExpanded(value => !value)}
            className="rounded-full border border-line-soft bg-surface px-3 py-1 text-meta font-medium text-ink-2 shadow-[0_1px_2px_rgb(0_0_0/0.06)] transition-colors hover:border-line hover:text-ink"
          >
            {expanded ? "Collapse" : "Expand full output"}
          </button>
        </div>
      )}
    </div>
  );
}

type SqlHighlighter = { codeToHtml: (code: string, options: { lang: string; theme: string }) => string };

let sqlHighlighterPromise: Promise<SqlHighlighter> | null = null;

function loadSqlHighlighter() {
  if (!sqlHighlighterPromise) {
    sqlHighlighterPromise = Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
      import("@shikijs/langs/sql"),
    ]).then(([core, engine, sql]) => core.createHighlighterCore({
      themes: [core.createCssVariablesTheme({ fontStyle: false })],
      langs: sql.default,
      engine: engine.createJavaScriptRegexEngine(),
    })).then(created => created as SqlHighlighter);
  }
  return sqlHighlighterPromise;
}

function SqlEditor({ value, schema, running, errorId, onChange, onRun, onRunAdvance }: {
  value: string;
  schema: SqlTable[];
  running: boolean;
  errorId?: string;
  onChange: (value: string) => void;
  onRun: () => void;
  onRunAdvance: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [caret, setCaret] = useState(0);
  const [highlighter, setHighlighter] = useState<SqlHighlighter | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const listId = useId();
  const suggestions = useMemo(() => open ? sqlCompletions(value, caret, schema) : [], [open, value, caret, schema]);
  const selected = Math.min(active, suggestions.length - 1);
  useEffect(() => {
    if (selected >= 0) document.getElementById(`${listId}-${selected}`)?.scrollIntoView?.({ block: "nearest" });
  }, [listId, selected]);
  useEffect(() => {
    let activeLoad = true;
    void loadSqlHighlighter().then(loaded => { if (activeLoad) setHighlighter(loaded); }).catch(() => undefined);
    return () => { activeLoad = false; };
  }, []);
  const highlighted = useMemo(() => {
    if (!highlighter) return null;
    try {
      return highlighter.codeToHtml(value || " ", { lang: "sql", theme: "css-variables" }).replace(" tabindex=\"0\"", "");
    } catch {
      return null;
    }
  }, [highlighter, value]);
  const syncHighlight = useCallback(() => {
    const source = ref.current;
    const target = highlightRef.current?.querySelector("pre");
    if (!source || !target) return;
    target.scrollTop = source.scrollTop;
    target.scrollLeft = source.scrollLeft;
  }, []);
  useEffect(syncHighlight, [highlighted, syncHighlight]);
  const accept = (completion: Completion) => {
    const { start, end } = completion;
    const next = `${value.slice(0, start)}${completion.value}${value.slice(end)}`;
    const position = start + completion.value.length;
    onChange(next);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(position, position);
    });
    setCaret(position);
    setOpen(false);
  };
  return (
    <div className={`nb-sql-shell relative rounded-control bg-inset px-3 py-2 ${running ? "opacity-70" : ""}`}>
      <span id={helpId} className="sr-only">Type a source title after FROM or JOIN. Use the arrow keys and Enter to insert a suggestion. Ctrl+Enter runs the cell. Shift+Enter runs it and moves to the next cell.</span>
      <div className="nb-sql-editor">
        {highlighted && <div ref={highlightRef} aria-hidden="true" className="nb-sql-highlight pointer-events-none" dangerouslySetInnerHTML={{ __html: highlighted }} />}
        <textarea
          ref={ref}
          value={value}
          rows={Math.min(12, Math.max(4, value.split("\n").length + 1))}
          disabled={running}
          spellCheck={false}
          aria-label="SQL cell source"
          aria-autocomplete="list"
          aria-controls={suggestions.length ? listId : undefined}
          aria-activedescendant={selected >= 0 ? `${listId}-${selected}` : undefined}
          aria-invalid={!!errorId || undefined}
          aria-describedby={errorId ? `${errorId} ${helpId}` : helpId}
          onChange={event => {
            onChange(event.target.value);
            setCaret(event.target.selectionStart);
            setOpen(true);
            setActive(0);
          }}
          onSelect={event => setCaret(event.currentTarget.selectionStart)}
          onScroll={syncHighlight}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && event.shiftKey && !event.metaKey && !event.ctrlKey) {
              event.preventDefault();
              onRunAdvance();
              return;
            }
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              onRun();
              return;
            }
            if (!suggestions.length) return;
            if (event.key === "ArrowDown") { event.preventDefault(); setActive((selected + 1) % suggestions.length); }
            else if (event.key === "ArrowUp") { event.preventDefault(); setActive((selected - 1 + suggestions.length) % suggestions.length); }
            else if (!event.shiftKey && (event.key === "Tab" || event.key === "Enter")) { event.preventDefault(); accept(suggestions[selected]); }
            else if (event.key === "Escape") setOpen(false);
          }}
          className={`nb-sql-input min-h-28 w-full resize-y outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent-ink disabled:cursor-wait ${highlighted ? "text-transparent" : "text-ink"}`}
        />
      </div>
      {suggestions.length > 0 && (
        <div id={listId} role="listbox" aria-label="SQL completions" className="z-20 mt-1 max-h-56 w-full overflow-auto rounded-control border border-line-strong bg-surface p-1 shadow-[var(--shadow-overlay)]">
          {suggestions.map((completion, index) => (
            <button
              key={completion.value}
              id={`${listId}-${index}`}
              tabIndex={-1}
              type="button"
              role="option"
              aria-selected={index === selected}
              className={`flex min-h-8 w-full items-center justify-between gap-3 rounded-control px-2 py-1 text-left text-meta any-pointer-coarse:min-h-11 ${index === selected ? "bg-accent-tint text-ink" : "text-ink-2 hover:bg-hover"}`}
              onMouseDown={event => event.preventDefault()}
              onClick={() => accept(completion)}
            >
              <span className="min-w-0 truncate text-ui" title={completion.label}>{completion.label}</span>
              <span className="max-w-[45%] shrink-0 truncate font-sans text-ink-3" title={completion.detail}>{completion.detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type CellPatch = Partial<Omit<NotebookCell, "id" | "kind">>;

function CellSourceEditor({ cell, execution, isRunning, schema, onPatch, onRun, onRunAdvance }: {
  cell: NotebookCell;
  execution?: number;
  isRunning: boolean;
  schema: SqlTable[];
  onPatch: (cellId: string, patch: CellPatch) => void;
  onRun: (cellId: string) => void;
  onRunAdvance: (cellId: string) => void;
}) {
  const { result } = cell;
  const hasOutput = cell.kind === "markdown" ? !!cell.source.trim() : (cell.kind === "sql" && !!result?.columns) || (cell.kind === "ask" && !!result?.answer);
  const excess = cell.source.length - MAX_CELL_SOURCE;
  const invalid = excess > 0 || (!!cell.error && (cell.error_kind === "validation" || cell.error_kind === "read_only"));
  const errorId = invalid ? `nb-error-${cell.id}` : undefined;
  const [editingNote] = useState(cell.kind === "markdown" && (!hasOutput || excess > 0));
  const sql = cell.kind === "sql" && !hasOutput ? cell.source.trim().replace(/\s+/g, " ") : "";
  const starter = sql && schema.find(table => table.title && sql === `SELECT * FROM ${table.name}`);
  function run(advance = false) {
    if (excess > 0) return;
    const hasInput = !!cell.source.trim();
    if (hasInput) document.getElementById(`nb-run-${cell.id}`)?.focus({ preventScroll: true });
    onRun(cell.id);
    if (advance && hasInput) onRunAdvance(cell.id);
  }
  const editorBlock = cell.kind === "sql" ? (
    <SqlEditor value={cell.source} schema={schema} errorId={errorId} running={isRunning}
      onChange={source => onPatch(cell.id, { source, result: undefined, error: undefined, error_kind: undefined, error_line: undefined, error_column: undefined, ran_at: undefined })}
      onRun={run} onRunAdvance={() => run(true)} />
  ) : (
    <div className={`nb-source-shell rounded-control bg-inset px-3 py-2 ${isRunning ? "opacity-70" : ""}`}>
      <textarea
        aria-label={cell.kind === "markdown" ? "Note cell source" : "Question cell source"}
        aria-invalid={invalid || undefined}
        aria-describedby={errorId}
        value={cell.source}
        rows={3}
        disabled={isRunning}
        onKeyDown={event => {
          if (cell.kind !== "ask" || event.key !== "Enter" || event.nativeEvent.isComposing) return;
          const runOnly = event.metaKey || event.ctrlKey;
          if (!event.shiftKey && !runOnly) return;
          event.preventDefault();
          run(!runOnly);
        }}
        onChange={event => onPatch(cell.id, cell.kind === "ask" ? { source: event.target.value, result: undefined, error: undefined, error_kind: undefined, ran_at: undefined } : { source: event.target.value })}
        className="w-full resize-y border-0 bg-transparent px-0 py-1 text-ui leading-6 text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent-ink disabled:cursor-wait any-pointer-coarse:text-base"
      />
    </div>
  );
  const label = cell.kind === "sql" ? "SQL" : "question";
  const source = cell.kind === "sql" ? cellSources(cell).join(" · ") : "";
  return (
    <details className="notebook-source min-w-0 grow" open={!hasOutput || editingNote}>
      <summary hidden={!hasOutput}>
        <span className="notebook-source-closed">{cell.kind === "markdown" ? "Edit note" : <><span className={source ? "sr-only" : undefined}>View </span>{label}</>}</span>
        <span className="notebook-source-open">{cell.kind === "markdown" ? "Close note" : `Hide ${label}`}</span>
        {source && <span className="min-w-0 font-normal text-balance text-ink-2 [overflow-wrap:anywhere]">{source}</span>}
      </summary>
      <div className={hasOutput ? "mt-2 grid gap-2" : undefined}>
        {editorBlock}
        {starter && <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-meta text-ink-2">
          <span className="[overflow-wrap:anywhere]">{starter.title} · {starter.version}</span>
          {!isRunning && <span className="any-pointer-coarse:hidden">Ctrl or ⌘ + Enter to run</span>}
        </div>}
        {excess > 0 && <p id={errorId} className="mt-1 text-meta text-red">
          Remove {excess.toLocaleString()} more {excess === 1 ? "character" : "characters"} or move the extra text to another cell.
        </p>}
        {hasOutput && cell.ran_at && <p className="text-meta tabular-nums text-ink-2">
          {execution ? `Run ${execution}` : "Last run"} · <time dateTime={cell.ran_at}>{compactRanAt(cell.ran_at)}</time>
          {result?.ms !== undefined && ` · ${result.ms} ms`}
        </p>}
      </div>
    </details>
  );
}

function errorTitle(cell: NotebookCell): string {
  const kind = cell.error_kind;
  if (cell.kind === "ask") return kind === "validation" ? "Question required" : "Dime couldn’t answer";
  if (kind === "read_only") return "Only read-only SQL can run";
  if (kind === "validation") return "SQL validation failed";
  if (kind === "cancelled") return "Query cancelled";
  if (kind === "unavailable") return "Query unavailable";
  return "Query failed";
}

function compactRanAt(value: string): string {
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return date.toLocaleDateString([], { month: "short", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function CellOutput({ cell, isRunning, onPage, children }: {
  cell: NotebookCell;
  isRunning: boolean;
  onPage: (offset: number) => void;
  children: React.ReactNode;
}) {
  const exportRef = useRef<(() => void) | null>(null);
  const result = cell.kind === "sql" ? cell.result : undefined;
  const { columns = [], rows = [], total_rows: total, offset = 0 } = result ?? {};
  const returned = rows.length;
  const canBack = offset > 0;
  const canForward = returned > 0 && typeof total === "number" && offset + returned < total;
  const previousPages = useMemo(() => new Map<number, number>(), [cell.source]);
  const previous = previousPages.get(offset);
  const forward = () => {
    const next = offset + returned;
    previousPages.set(next, offset);
    onPage(next);
  };
  const partial = isPartialResult(result);
  const range = returned === 1 ? `row ${offset + 1}` : `rows ${offset + 1} to ${offset + returned}`;
  const value = rows[0]?.[0];
  const metric = !partial && returned === 1 && columns.length === 1 && rows[0].length === 1 && typeof value === "number";
  const title = cell.dashboard?.title || "SQL result";
  const download = () => {
    if (metric) downloadText(title + ".csv", cellCsv(cell), "text/csv");
    else exportRef.current?.();
  };
  return <>
    {metric && <div className="notebook-cell-metric">
      <strong title={String(value)}>{metricText(columns[0], value)}</strong>
      {columns[0] !== "USD millions" && columns[0] !== title && <span>{columns[0]}</span>}
    </div>}
    <div className="notebook-cell-source">
      {children}
      {returned > 0 && <Button variant="quiet" size="icon" aria-label="Download SQL result as CSV" title={partial ? "Download this page as CSV" : "Download CSV"} onClick={download}>
        <DownloadIcon size={20} aria-hidden="true" />
      </Button>}
    </div>
    {partial && <div className="flex flex-wrap items-center justify-between gap-2 text-meta tabular-nums text-ink-2">
      <span>
        {returned ? `Showing ${range}${typeof total === "number" ? ` of ${total}` : ""}` : emptyResultMessage(result)}
        {returned > 0 && (result?.bytes_capped ? " · Size limit reached" : result?.capped && !canForward ? " · Truncated" : "")}
      </span>
      {(canBack || canForward) && <div className="flex gap-1">
        <Button variant="quiet" size="icon" aria-label={previous == null && offset > PAGE_SIZE ? "First result page" : "Previous result page"} disabled={!canBack || isRunning} onClick={() => onPage(previous ?? 0)}><CaretLeftIcon size={20} aria-hidden="true" /></Button>
        <Button variant="quiet" size="icon" aria-label="Next result page" disabled={!canForward || isRunning} onClick={forward}><CaretRightIcon size={20} aria-hidden="true" /></Button>
      </div>}
    </div>}
    {!metric && returned > 0 && <div className="notebook-cell-table"><ClampedOutput>
      <ArtifactTable
        registerExport={fn => { exportRef.current = fn; }}
        numericBars={!partial}
        columns={columns.map((name, index) => ({ key: name, label: name, numeric: rows.some(row => typeof row[index] === "number") || undefined }))}
        rows={rows.map(row => row.map(item => typeof item === "boolean" ? String(item) : item))}
        title={title}
      />
    </ClampedOutput></div>}
    {result?.columns && !returned && !partial && <p className="text-ui text-ink-2">{emptyResultMessage(result)}</p>}
  </>;
}

type NotebookPanelProps = {
  dashboard?: boolean;
  importsOnly?: boolean;
  onSwitch?: (id: string | null) => void;
  notebookId: string | null;
  onOpen: (id: string | null) => void;
  onPinArtifact?: (artifact: DimeArtifact) => void;
  projectId?: string;
  projects?: Project[];
};

export function NotebooksPanel(props: NotebookPanelProps) {
  return props.notebookId
    ? <OpenNotebook key={props.notebookId} {...props} notebookId={props.notebookId} />
    : <NotebookList {...props} />;
}

function NotebookList({ notebookId, projectId, projects, dashboard, onOpen, onSwitch }: NotebookPanelProps) {
  const drafts = useDraftNotebooks();
  const [entries, setList] = useState<StoredNotebookRef[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [creating, setCreating] = useState(false);
  const [listError, setListError] = useState("");
  const [panelError, setPanelError] = useState("");
  const list = useMemo(() => {
    if (!projectId) return entries;
    const project = projects?.find(item => item.id === projectId);
    if (!project || !projects) return [];
    const inProject = projectItems(project, projects, "object");
    return entries.filter(item => inProject(item.object_id));
  }, [entries, projectId, projects]);

  const refreshList = useCallback(async () => {
    try {
      setList((await listValidatedObjects("notebook", "Saved notebooks could not be loaded.")).filter(item => !item.archived).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
      setListError("");
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Saved notebooks could not be loaded.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refreshList();
    window.addEventListener("dime:work-changed", refreshList);
    return () => window.removeEventListener("dime:work-changed", refreshList);
  }, [refreshList]);

  useEffect(() => {
    if (!notebookId && !projectId && !dashboard && !projects) {
      const remembered = window.localStorage.getItem(ACTIVE_KEY);
      if (remembered) onOpen(remembered);
    }
  }, [notebookId, projectId, onOpen, dashboard, projects]);

  async function createNotebook() {
    if (creating) return;
    setCreating(true);
    setPanelError("");
    try {
      const created = await createStoredNotebook();
      if (dashboard && onSwitch) onSwitch(created.id);
      else onOpen(created.id);
    } catch {
      setPanelError("The notebook could not be created. Check the connection, then try again.");
    } finally {
      setCreating(false);
    }
  }

  const documentTitle = dashboard ? "Dashboards" : "Notebooks";

  return (
    <div className="notebook-page mx-auto px-6 py-8 max-md:px-4">
      <header className="ds-page-header max-md:items-center">
        <div>
          <h1 className="font-head text-title font-semibold tracking-tight">{documentTitle}</h1>
          <p className="mt-2 text-ui text-ink-2">{dashboard
            ? "Choose a notebook to review its pinned results or set up a dashboard."
            : "Keep queries, questions and notes together. Pin results to a dashboard."}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 max-md:w-full">
          {!dashboard && projectId && <ImportTemplate key={projectId} projectId={projectId}
            projectName={projects?.find(item => item.id === projectId)?.name} onOpen={onOpen} onDashboard={onSwitch} />}
          {dashboard && projectId && <PayrollNotebook projectId={projectId} trigger={
            <Button variant="secondary" size="sm">Build a payroll dashboard</Button>
          } />}
          {list.length > 0 && <Button variant="accent" size="sm" loading={creating} onClick={createNotebook}><PlusIcon size={20} aria-hidden="true" />New notebook</Button>}
        </div>
      </header>
      {panelError && <p role="alert" className="mb-4 rounded-control border border-red bg-red-tint px-3 py-2 text-ui text-red">{panelError}</p>}
      <section aria-labelledby="saved-notebooks-heading">
        {(loadingList || list.length > 0) && <div className="mb-1 flex items-baseline justify-between gap-4"><h2 id="saved-notebooks-heading" className="text-meta font-medium text-ink-3">Saved notebooks</h2>{list.length > 0 && <span className="text-meta tabular-nums text-ink-3">{list.length}</span>}</div>}
        {loadingList ? <p className="mt-3 text-ui text-ink-2">Loading saved notebooks…</p> : listError ? (
          <div role="alert" className="mt-4 border-y border-line px-2 py-12 text-center">
            <p className="text-ui font-bold text-ink">Saved notebooks couldn't be loaded</p>
            <p className="mx-auto mt-2 max-w-md text-meta leading-5 text-ink-3">Dime couldn't verify whether any notebooks exist.</p>
            <Button className="mt-4" variant="secondary" size="sm" onClick={() => { setLoadingList(true); void refreshList(); }}>Try again</Button>
          </div>
        ) : list.length === 0 ? (
          <div className="mt-4 border-y border-line px-2 py-12 text-center">
            <p className="text-body font-semibold text-ink">{dashboard ? "Start with a notebook" : "No notebooks yet"}</p>
            <p className="mt-2 text-ui text-ink-2">{dashboard ? "Pin cells from your notebook to build the first dashboard." : "Write a query or import a spreadsheet from Sources."}</p>
            <Button className="mt-4" variant="accent" size="sm" loading={creating} onClick={createNotebook}>Create notebook</Button>
          </div>
        ) : (
          <ul className="mt-3 border-t border-line-soft">
            {[...list].sort((a, b) => Number(drafts.has(b.object_id)) - Number(drafts.has(a.object_id))
              || (dashboard ? Number(!!b.dashboard_cells) - Number(!!a.dashboard_cells) : 0)).map(item => (
              <li key={item.object_id} className="grid gap-2 border-b border-line-soft px-1 py-2 transition-colors duration-150 hover:bg-hover sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
                <button type="button" className="min-w-0 text-left" onClick={() => onOpen(item.object_id)}>
                  <span className="block truncate text-ui font-medium text-ink">{item.title}</span>
                  <span className="mt-0 block text-meta text-ink-3">{drafts.has(item.object_id) && <span className="font-medium text-orange">Unsaved draft · </span>}Updated {new Date(item.updated_at).toLocaleString()}{!!item.dashboard_cells && ` · ${item.dashboard_cells} pinned ${item.dashboard_cells === 1 ? "cell" : "cells"}`}</span>
                </button>
                <Button variant="quiet" size="sm" className="justify-self-start sm:justify-self-end" onClick={() => onOpen(item.object_id)}>{dashboard && !item.dashboard_cells ? "Set up dashboard" : "Open"}</Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

type Runs = ReturnType<typeof useNotebookRuns>;

function OpenNotebook({ notebookId, onOpen, onSwitch, onPinArtifact, projectId, projects, importsOnly, dashboard = false }: NotebookPanelProps & { notebookId: string }) {
  const runs = useNotebookRuns(notebookId, projectId);
  const { editor, runningCell, running, refreshing, cancel, refreshQueries } = runs;
  const { notebook, mutate, flushPendingSave } = editor;
  const rootRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const retried = useRef(false);
  const [focusCell, setFocusCell] = useState<string>();
  useLayoutEffect(() => {
    if (dashboard || !focusCell) return;
    const section = document.getElementById(`nbcell-${focusCell}`);
    const disclosure = section?.querySelector("details");
    if (disclosure) disclosure.open = true;
    const target = section?.querySelector("textarea");
    if (target && !target.disabled) {
      target.focus({ preventScroll: true });
      target.setSelectionRange(target.value.length, target.value.length);
      target.scrollIntoView?.({ block: "nearest" });
    }
    setFocusCell(undefined);
  }, [dashboard, focusCell]);
  const [panelError, setPanelError] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const actions = useRef<HTMLButtonElement>(null);
  const documentTitle = dashboard ? "Dashboards" : "Notebooks";
  useToolSelection(notebook ? {
    kind: dashboard ? "dashboard" : "notebook",
    summary: notebook.title.trim() || "Untitled notebook",
    entities: { notebook_id: notebook.id, revision: notebook.revision, dashboard, changes_saved: editor.status === "saved" },
    refs: { object_id: notebook.id },
  } : undefined);
  const saveFailed = editor.status === "conflict" || editor.status === "failed";
  useEffect(() => {
    if (!notebook?.id) return;
    if (!projectId) window.localStorage.setItem(ACTIVE_KEY, notebook.id);
    const scroller = rootRef.current?.closest(".dime-content");
    if (scroller) scroller.scrollTop = 0;
    if (retried.current) {
      rootRef.current?.querySelector<HTMLButtonElement>(".notebook-path button")?.focus();
      retried.current = false;
    }
  }, [notebook?.id, projectId]);

  const notebookSyncState = saveFailed ? "save-failed" : editor.status === "saved" ? "synced" : "syncing";
  const saveLabel = editor.status === "saved" ? "Saved" : editor.status === "conflict" ? "Save conflict" : saveFailed ? "Not saved" : "Saving…";

  if (editor.status === "loading") return <div role="status" className="workspace-page mx-auto px-6 py-8 text-ui text-ink-2">Loading notebook…</div>;
  if (editor.archived) return <RestoreNotebook book={editor.archived} back={() => onOpen(null)}
    reopen={() => { retried.current = true; editor.retryLoad(); }} />;
  if (!notebook) return (
    <div className="workspace-page mx-auto px-6 py-8">
      <p role="alert" className="rounded-control border border-red bg-red-tint px-3 py-2 text-ui text-red">{editor.message || "The notebook could not be loaded."}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => { retried.current = true; editor.retryLoad(); }}>Try again</Button>
        <Button variant="secondary" size="sm" onClick={() => { window.localStorage.removeItem(ACTIVE_KEY); onOpen(null); }}>Back to {documentTitle.toLowerCase()}</Button>
      </div>
    </div>
  );

  const snapshot = () => notebookDocument(notebook, dashboard);
  const markdown = () => dashboard ? exportDocumentMarkdown(snapshot()) : notebookMarkdown(notebook);
  const filename = notebook.title.trim() || "notebook";
  const switchView = (cellId?: string) => {
    if (!onSwitch || runningCell) return;
    const open = (book: Notebook) => {
      setFocusCell(cellId);
      onSwitch(book.id);
    };
    if (editor.status === "saved" || (dashboard && saveFailed)) open(notebook);
    else void flushPendingSave().then(open).catch(() => {});
  };
  return (
    <div ref={rootRef} className="notebook-page mx-auto px-6 py-8 max-md:px-4" data-dashboard={dashboard || undefined}>
      <NotebookPrint book={notebook} dashboard={dashboard} />
      <header className="ds-page-header notebook-header">
        <div className="notebook-path">
          <Button variant="quiet" size="sm" className="-ml-3 text-ink-2" onClick={() => { window.localStorage.removeItem(ACTIVE_KEY); onOpen(null); }}><CaretLeftIcon size={16} aria-hidden="true" />Back to {documentTitle.toLowerCase()}</Button>
          <p ref={statusRef} role="status" tabIndex={-1} className="text-meta text-ink-3"><SyncStatus state={notebookSyncState} label={saveLabel} /></p>
        </div>
        <div className="notebook-title">
          <textarea
            aria-label="Notebook title"
            value={notebook.title}
            rows={1}
            ref={el => {
              if (!el) return;
              el.style.height = "0px";
              el.style.height = `${el.scrollHeight}px`;
            }}
            onChange={event => {
              mutate(current => ({ ...current, title: event.target.value.replace(/\n+/g, " ").slice(0, 160) }));
              const el = event.target;
              requestAnimationFrame(() => {
                el.style.height = "0px";
                el.style.height = `${el.scrollHeight}px`;
              });
            }}
            className="ds-page-title w-full max-w-xl resize-none overflow-hidden border-0 bg-transparent p-0 font-head outline-none focus-visible:outline-2 focus-visible:outline-accent-ink"
          />
        </div>
        <div className="notebook-actions flex flex-wrap items-center gap-2">
          {onSwitch && <Button variant="secondary" size="sm" onClick={() => switchView()} disabled={runningCell || (!dashboard && saveFailed)}>
            {dashboard ? <NotebookIcon size={16} aria-hidden="true" /> : <SquaresFourIcon size={16} aria-hidden="true" />}
            {dashboard ? "Notebook" : "Dashboard"}
          </Button>}
          <NotebookHistory editor={editor} disabled={runningCell || shareBusy || saveFailed} />
          <ExportButton title={filename} text={markdown()} compact />
          <OverflowMenu triggerRef={actions} label={dashboard ? "Dashboard actions" : "Notebook actions"}>
            {onPinArtifact && <OverflowMenuItem onSelect={() => onPinArtifact(notebookArtifact(notebook))}><PushPinIcon size={16} aria-hidden="true" />Pin notebook artifact</OverflowMenuItem>}
            <OverflowMenuItem onSelect={() => downloadText(filename + ".md", markdown(), "text/markdown")}><DownloadIcon size={16} aria-hidden="true" />Export Markdown</OverflowMenuItem>
            <OverflowMenuItem onSelect={() => exportDocumentFile(snapshot(), filename)}><DownloadIcon size={16} aria-hidden="true" /><span className="text-left">Download offline snapshot</span></OverflowMenuItem>
            {notebook.cells.some(cell => cell.source.trim()) && <OverflowMenuItem onSelect={() => setTemplateOpen(true)}>
              <NotebookIcon size={16} aria-hidden="true" />Download template
            </OverflowMenuItem>}
            <OverflowMenuItem onSelect={() => window.print()}><PrinterIcon size={16} aria-hidden="true" />Print or save PDF</OverflowMenuItem>
            {!desktopApp && <OverflowMenuItem disabled={shareBusy || saveFailed} onSelect={() => { setShareBusy(true); void flushPendingSave().then(shareStoredNotebook).then(() => setPanelError("Share link copied to the clipboard.")).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be shared.")).finally(() => setShareBusy(false)); }}><ShareNetworkIcon size={16} aria-hidden="true" />{dashboard ? "Share full notebook" : "Share"}</OverflowMenuItem>}
            {!desktopApp && <OverflowMenuItem disabled={shareBusy || saveFailed} onSelect={() => { if (!window.confirm("Rotate the share link? The current link stops working for anyone who has it.")) return; setShareBusy(true); void flushPendingSave().then(rotateStoredNotebookShare).then(() => setPanelError("Link rotated. The previous link is retired. The new link is copied to the clipboard.")).catch(error => setPanelError(error instanceof Error ? error.message : "The share link could not be rotated.")).finally(() => setShareBusy(false)); }}><ArrowsClockwiseIcon size={16} aria-hidden="true" />Rotate link</OverflowMenuItem>}
            <OverflowMenuItem disabled={saveFailed} onSelect={() => { void flushPendingSave().then(saved => forkStoredNotebook(saved.id)).then(copy => onOpen(copy.id)).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be duplicated.")); }}><CopyIcon size={16} aria-hidden="true" />Duplicate</OverflowMenuItem>
            <OverflowMenuSeparator />
            <OverflowMenuItem disabled={saveFailed || runningCell || shareBusy} onSelect={() => setArchiveOpen(true)}>
              <ArchiveIcon size={16} aria-hidden="true" />Archive notebook
            </OverflowMenuItem>
          </OverflowMenu>
        </div>
      </header>
      {templateOpen && <ExportTemplate book={notebook} onClose={() => setTemplateOpen(false)}
        returnFocus={() => actions.current?.focus()} />}
      <ArchiveNotebook editor={editor} open={archiveOpen} onClose={() => setArchiveOpen(false)}
        returnFocus={() => actions.current?.focus()} onArchived={() => {
          if (window.localStorage.getItem(ACTIVE_KEY) === notebookId) window.localStorage.removeItem(ACTIVE_KEY);
          onOpen(null);
        }} />
      <NotebookSaveNotice editor={editor} disabled={runningCell} onOpen={onOpen}
        onRecovered={() => statusRef.current?.focus({ preventScroll: true })} />
      {panelError && <p role="status" className={`mb-4 rounded-control border px-3 py-2 text-ui ${panelError.includes("copied") ? "border-line bg-inset text-ink-2" : "border-red bg-red-tint text-red"}`}>{panelError}</p>}

      {dashboard ? <Dashboard book={notebook} running={running} save={mutate} edit={onSwitch && switchView}
        refreshing={refreshing} refreshQueries={refreshQueries} cancel={cancel} /> :
        <NotebookCells runs={runs} notebook={notebook} projectId={projectId} projects={projects} importsOnly={importsOnly}
          focusCellEditor={setFocusCell} onPinArtifact={onPinArtifact} canPin={!!onSwitch} />}
    </div>
  );
}

type CellsProps = Pick<NotebookPanelProps, "projectId" | "projects" | "importsOnly"> & {
  runs: Runs;
  notebook: Notebook;
  focusCellEditor: (cellId: string) => void;
  onPinArtifact?: NotebookPanelProps["onPinArtifact"];
  canPin: boolean;
};

function NotebookCells({ notebook, runs, onPinArtifact, canPin, projectId, projects, importsOnly, focusCellEditor }: CellsProps) {
  const { editor: { mutate }, running, execOrder, runCell, cancel } = runs;
  const [warehouse, setWarehouse] = useState<WarehouseCatalogTable[]>([]);
  const { sources, plan, retry, recheck } = useSourceUpdates(notebook.id, notebook.cells, true);
  const [review, setReview] = useState<UpdatePlan[]>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [interrupted, setInterrupted] = useState<NotebookCell>();
  async function run(cell: NotebookCell, offset?: number) {
    if (await runCell(cell.id, offset) === "changed") {
      setInterrupted(cell);
      retry();
    }
  }
  useEffect(() => {
    if (importsOnly) return;
    const controller = new AbortController();
    void getWarehouseCatalog().then(tables => {
      if (!controller.signal.aborted) setWarehouse(tables);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [importsOnly]);
  const schema = useMemo(() => [
    ...sourceTables(sources ?? [], projectId, projects),
    ...(importsOnly ? [] : warehouse),
  ], [sources, projectId, projects, importsOnly, warehouse]);
  const patchCell = useCallback((cellId: string, patch: Partial<Omit<NotebookCell, "id" | "kind">>) => {
    const immediate = Object.entries(patch).some(([key, value]) => key !== "source" && value !== undefined);
    mutate(current => current.cells.some(cell => cell.id === cellId) ? updateCell(current, cellId, patch) : current, immediate);
  }, [mutate]);

  const addCellAndFocus = useCallback((kind: NotebookCellKind, source?: string) => {
    const added = addCell(notebook, kind, source);
    if (added.notebook === notebook) return;
    mutate(() => added.notebook);
    focusCellEditor(added.cell.id);
  }, [notebook, mutate, focusCellEditor]);

  const deleteCell = useCallback((cellId: string) => {
    cancel(cellId);
    mutate(current => removeCell(current, cellId));
  }, [cancel, mutate]);

  const advanceAfterRun = useCallback((cellId: string) => {
    const index = notebook.cells.findIndex(item => item.id === cellId);
    if (index < 0) return;
    const next = notebook.cells[index + 1];
    if (next) focusCellEditor(next.id);
    else addCellAndFocus("sql");
  }, [notebook, addCellAndFocus, focusCellEditor]);

  return <>
      {review && <SourceUpdates plan={review} book={notebook} save={mutate} target="cell"
        close={() => { setReview(undefined); recheck(); }}
        restoreFocus={() => (trigger.current?.isConnected ? trigger.current : document.getElementById(`nb-run-${review[0].cell.id}`))?.focus()} />}
      <div className="grid">
        {notebook.cells.map((cell, index) => {
          const artifact = onPinArtifact && cellArtifact(notebook, cell, index);
          const chart = cell.kind === "sql" && cell.result ? sqlCellChart(cell.result) : null;
          const update = plan.find(item => item.cell === cell);
          const isRunning = !!running[cell.id];
          const title = cell.dashboard?.title || (cell.kind === "sql" ? "Query" : cell.kind === "markdown" ? "Note" : "Question");
          return (
            <section key={cell.id} id={`nbcell-${cell.id}`} aria-label={chromeCellLabel(index, cell.kind)} className="notebook-cell">
              <div className="notebook-cell-gutter">
                <span className="tabular-nums text-meta text-ink-3" aria-hidden="true">{index + 1}</span>
                {cell.kind !== "markdown" && (
                  <Button id={`nb-run-${cell.id}`} variant="quiet" size="icon" disabled={cell.source.length > MAX_CELL_SOURCE}
                    aria-label={cell.kind === "sql" ? isRunning ? "Cancel query" : "Run SQL cell" : isRunning ? "Cancel question" : "Run ask cell"}
                    title={isRunning ? "Cancel" : "Run cell (Ctrl or ⌘ + Enter)"}
                    onClick={() => { if (isRunning) cancel(cell.id); else void run(cell); }}>
                    {isRunning ? <SquareIcon size={20} aria-hidden="true" /> : <PlayIcon size={20} aria-hidden="true" />}
                  </Button>
                )}
              </div>
              <div className="notebook-cell-body">
                <header className="flex min-w-0 items-center justify-between gap-2">
                  <h2 className="min-w-0 text-body leading-snug font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{title}</h2>
                  <div className="flex shrink-0 items-center gap-1">
                    {canPin && <CellPin cell={cell} index={index} save={mutate} />}
                    <OverflowMenu label={`${chromeCellLabel(index, cell.kind)} actions`} align="start">
                      <OverflowMenuItem disabled={index === 0} onSelect={() => mutate(current => moveCell(current, index, index - 1))}><ArrowUpIcon size={16} aria-hidden="true" />Move up</OverflowMenuItem>
                      <OverflowMenuItem disabled={index === notebook.cells.length - 1} onSelect={() => mutate(current => moveCell(current, index, index + 1))}><ArrowDownIcon size={16} aria-hidden="true" />Move down</OverflowMenuItem>
                      <OverflowMenuSeparator />
                      <OverflowMenuItem destructive onSelect={() => { if (window.confirm("Remove this cell? You can restore it from history.")) deleteCell(cell.id); }}><TrashIcon size={16} aria-hidden="true" />Delete cell</OverflowMenuItem>
                    </OverflowMenu>
                  </div>
                </header>
                {isRunning && <p role="status" className="text-meta text-accent-ink">{cell.kind === "sql" ? "Running query…" : "Asking Dime…"}</p>}
                {cell.error && (
                  <div id={`nb-error-${cell.id}`} role="alert" className="rounded-control border border-red bg-red-tint px-3 py-2">
                    <p className="text-meta font-semibold text-red">{errorTitle(cell)}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-meta leading-5 text-red">{cell.error}</p>
                    {cell.result && <p className="mt-1 text-meta text-ink-2">Showing the previous result{cell.ran_at && ` from ${compactRanAt(cell.ran_at)}`}.</p>}
                    {cell.error_line && <p className="mt-2 break-words text-meta text-red">Line {cell.error_line}{cell.error_column ? `, column ${cell.error_column}` : ""}: {cell.source.split("\n")[cell.error_line - 1] ?? ""}</p>}
                    {cell.error_kind === "read_only" && <p className="mt-2 text-meta text-ink-2">SQL cells are read-only. Use SELECT or WITH and rerun the cell.</p>}
                  </div>
                )}

                {interrupted === cell && <p role="status" className="text-meta text-ink-2">A source changed during the query. Your saved result is unchanged.</p>}
                {update && <SourceUpdatePrompt update={update} title={`cell ${index + 1}`} disabled={isRunning} review={button => {
                  trigger.current = button;
                  setReview([update]);
                }} />}
                <CellOutput cell={cell} isRunning={isRunning} onPage={offset => void run(cell, offset)}>
                  <CellSourceEditor cell={cell} execution={execOrder[cell.id]} isRunning={isRunning} schema={schema}
                    onPatch={patchCell} onRun={() => void run(cell)} onRunAdvance={advanceAfterRun} />
                </CellOutput>

                {cell.kind === "markdown" && cell.source.length <= MAX_CELL_SOURCE && cell.source.trim() && <div className="nb-md text-ink"><NotebookMarkdown>{markdownCellDisplay(cell.source, notebook.title)}</NotebookMarkdown></div>}
                {cell.kind === "ask" && cell.result?.answer && <div className="nb-md max-w-[72ch] text-ink"><ClampedOutput><AnswerMarkdown>{cell.result.answer}</AnswerMarkdown></ClampedOutput></div>}
                {chart && <details className="notebook-source">
                  <summary><span className="notebook-source-closed">View chart</span><span className="notebook-source-open">Hide chart</span></summary>
                  <ArtifactChart series={chart.series} xLabels={chart.xLabels} title={title} />
                </details>}

                {artifact && onPinArtifact && <div className="flex flex-wrap items-center gap-2 pt-1"><Button variant="quiet" size="sm" onClick={() => onPinArtifact(artifact)}><PushPinIcon size={16} aria-hidden="true" />Pin artifact</Button></div>}
              </div>
            </section>
          );
        })}
      </div>

      <AddCell count={notebook.cells.length} projectId={projectId} sources={sources} retry={retry} add={addCellAndFocus} />
  </>;
}
