"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, CaretLeftIcon, CaretRightIcon, CopyIcon, DownloadIcon, PushPinIcon, PlayIcon, PlusIcon, ArrowsClockwiseIcon, ShareNetworkIcon, SquareIcon, TrashIcon, CheckIcon, XIcon } from "@phosphor-icons/react";
import { getWarehouseCatalog , postChatStream, rerunSql, SqlExecutionError, type WarehouseCatalogTable } from "@/lib/api";
import { addCell, askCellPrompt, cellArtifact, cellLabel, markdownCellDisplay, moveCell, newNotebook, notebookArtifact, notebookMarkdown, removeCell, sqlCellChart, updateCell, type Notebook, type NotebookCell, type NotebookCellKind, type NotebookErrorKind } from "@/lib/notebooks";
import { createStoredNotebook, deleteStoredNotebook, forkStoredNotebook, loadStoredNotebook, rotateStoredNotebookShare, saveStoredNotebook, shareStoredNotebook, type StoredNotebookRef } from "@/lib/notebook-store";
import type { DimeArtifact } from "@/lib/dime-stream";
import { listValidatedObjects } from "./object-listing";
import ArtifactTable from "./dime/ArtifactTable";
import ArtifactChart from "./dime/ArtifactChart";
import { AnswerMarkdown } from "./ds/AnswerMarkdown";
import { Button } from "./ds/Button";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "./ds/OverflowMenu";
import { SyncStatus } from "./ds/SyncStatus";

const PAGE_SIZE = 25;
const ACTIVE_KEY = "dime_active_notebook";

function chromeCellLabel(index: number, kind: NotebookCellKind): string {
  const canonical = cellLabel(index, kind);
  const match = /^Cell (\d+) · (.+)$/.exec(canonical);
  return match ? `${match[2]} cell ${match[1]}` : canonical;
}

type Completion = { value: string; detail: string; kind: "table" | "column" };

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

function primitive(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean" || typeof value === "bigint") return String(value);
  return JSON.stringify(value);
}

function completionToken(value: string, caret: number): { token: string; start: number } {
  const before = value.slice(0, caret);
  const match = before.match(/[A-Za-z_][A-Za-z0-9_]*$/);
  return { token: match?.[0] ?? "", start: match ? caret - match[0].length : caret };
}

function sqlCompletions(value: string, caret: number, schema: WarehouseCatalogTable[]): Completion[] {
  const { token, start } = completionToken(value, caret);
  const before = value.slice(0, start);
  const lower = token.toLowerCase();
  const tableMatch = before.match(/\b(silver_[a-z0-9_]*|gold_[a-z0-9_]*)\.$/i);
  if (tableMatch) {
    const table = schema.find(item => item.name.toLowerCase() === tableMatch[1].toLowerCase());
    return (table?.columns ?? []).filter(column => column.name.toLowerCase().startsWith(lower)).slice(0, 8).map(column => ({ value: column.name, detail: column.type ?? table?.name ?? "column", kind: "column" }));
  }
  if (!lower || lower.length < 2) return [];
  const wantsTable = /\b(from|join)\s*$/i.test(before);
  const tables = schema.filter(table => table.name.toLowerCase().includes(lower) && table.name.toLowerCase() !== lower).slice(0, wantsTable ? 8 : 4).map(table => ({ value: table.name, detail: `${table.row_count ?? "?"} rows`, kind: "table" as const }));
  const columns = new Map<string, Completion>();
  if (!wantsTable) {
    for (const table of schema) {
      for (const column of table.columns ?? []) {
        if (!column.name.toLowerCase().startsWith(lower) || column.name.toLowerCase() === lower || columns.has(column.name)) continue;
        columns.set(column.name, { value: column.name, detail: `${table.name}${column.type ? `, ${column.type}` : ""}`, kind: "column" });
        if (columns.size >= 8) break;
      }
      if (columns.size >= 8) break;
    }
  }
  return [...tables, ...columns.values()].slice(0, 8);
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

function SqlEditor({ value, schema, running, onChange, onRun, onRunAdvance, onCancel }: {
  value: string;
  schema: WarehouseCatalogTable[];
  running: boolean;
  onChange: (value: string) => void;
  onRun: () => void;
  onRunAdvance: () => void;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [caret, setCaret] = useState(0);
  const [highlighter, setHighlighter] = useState<SqlHighlighter | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const suggestions = open ? sqlCompletions(value, caret, schema) : [];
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
    const { start } = completionToken(value, caret);
    const next = `${value.slice(0, start)}${completion.value}${value.slice(caret)}`;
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
    <div className={`nb-sql-shell relative rounded-[var(--radius-control)] bg-inset px-3 py-2 ${running ? "opacity-70" : ""}`}>
      <span id={helpId} className="sr-only">Ctrl+Enter runs the cell. Shift+Enter runs the cell and moves to the next cell.</span>
      <div className="nb-sql-editor">
        {highlighted && <div ref={highlightRef} aria-hidden="true" className="nb-sql-highlight pointer-events-none" dangerouslySetInnerHTML={{ __html: highlighted }} />}
        <textarea
          ref={ref}
          value={value}
          rows={Math.min(12, Math.max(4, value.split("\n").length + 1))}
          disabled={running}
          spellCheck={false}
          aria-label="SQL cell source"
          aria-describedby={helpId}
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
            if (event.key === "ArrowDown") { event.preventDefault(); setActive(index => (index + 1) % suggestions.length); }
            else if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => (index - 1 + suggestions.length) % suggestions.length); }
            else if ((event.key === "Tab" || event.key === "Enter") && suggestions[active]) { event.preventDefault(); accept(suggestions[active]); }
            else if (event.key === "Escape") setOpen(false);
          }}
          className={`nb-sql-input min-h-28 w-full resize-y outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent-ink disabled:cursor-wait ${highlighted ? "text-transparent" : "text-ink"}`}
        />
      </div>
      {suggestions.length > 0 && (
        <div role="listbox" aria-label="SQL completions" className="z-20 mt-1 max-h-56 w-full overflow-auto rounded-[var(--radius-control)] border border-line-strong bg-surface p-1 shadow-[var(--shadow-overlay)]">
          {suggestions.map((completion, index) => (
            <button
              key={`${completion.kind}:${completion.value}`}
              type="button"
              role="option"
              aria-selected={index === active}
              className={`flex w-full items-center justify-between gap-3 rounded-[var(--radius-chip)] px-2 py-1.5 text-left text-meta ${index === active ? "bg-accent-tint text-ink" : "text-ink-2 hover:bg-hover"}`}
              onMouseDown={event => { event.preventDefault(); accept(completion); }}
            >
              <span className="min-w-0 truncate">{completion.value}</span>
              <span className="shrink-0 font-sans text-ink-3">{completion.detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type CellPatch = Partial<Omit<NotebookCell, "id" | "kind">>;

function CellSourceEditor({ cell, result, isRunning, schema, onPatch, onRunSql, onRunAdvance, onRunAsk, onCancelSql }: {
  cell: NotebookCell;
  result: NotebookCell["result"];
  isRunning: boolean;
  schema: WarehouseCatalogTable[];
  onPatch: (cellId: string, patch: CellPatch) => void;
  onRunSql: (cellId: string) => void;
  onRunAdvance: (cellId: string) => void;
  onRunAsk: (cellId: string) => void;
  onCancelSql: (cellId: string) => void;
}) {
  const hasOutput = cell.kind === "markdown" ? !!cell.source.trim() : (cell.kind === "sql" && !!result?.columns) || (cell.kind === "ask" && !!result?.answer);
  const editorBlock = cell.kind === "sql" ? (
    <SqlEditor value={cell.source} schema={schema} running={isRunning} onChange={source => onPatch(cell.id, { source, result: undefined, error: undefined, error_kind: undefined, error_line: undefined, error_column: undefined, ran_at: undefined })} onRun={() => onRunSql(cell.id)} onRunAdvance={() => { onRunSql(cell.id); onRunAdvance(cell.id); }} onCancel={() => onCancelSql(cell.id)} />
  ) : (
    <div className={`nb-source-shell rounded-[var(--radius-control)] bg-inset px-3 py-2 ${isRunning ? "opacity-70" : ""}`}>
      <textarea
        aria-label={cell.kind === "markdown" ? "Note cell source" : "Question cell source"}
        value={cell.source}
        rows={3}
        disabled={isRunning}
        onKeyDown={event => {
          if (cell.kind !== "ask" || event.key !== "Enter") return;
          const runOnly = event.metaKey || event.ctrlKey;
          if (!event.shiftKey && !runOnly) return;
          event.preventDefault();
          onRunAsk(cell.id);
          if (!runOnly) onRunAdvance(cell.id);
        }}
        onChange={event => onPatch(cell.id, cell.kind === "ask" ? { source: event.target.value, result: undefined, error: undefined, error_kind: undefined, ran_at: undefined } : { source: event.target.value })}
        className="w-full resize-y border-0 bg-transparent px-0 py-1.5 text-ui leading-6 text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent-ink disabled:cursor-wait"
      />
    </div>
  );
  if (!hasOutput) return editorBlock;
  return (
    <details className="notebook-source pt-1">
      <summary>
        <span className="notebook-source-closed">{cell.kind === "markdown" ? "Edit note" : "Show source"}</span>
        <span className="notebook-source-open">{cell.kind === "markdown" ? "Close note" : "Hide source"}</span>
      </summary>
      <div className="mt-3">{editorBlock}</div>
    </details>
  );
}

function errorTitle(kind?: NotebookErrorKind): string {
  if (kind === "read_only") return "Only read-only SQL can run";
  if (kind === "validation") return "SQL validation failed";
  if (kind === "cancelled") return "Query cancelled";
  if (kind === "unavailable") return "Warehouse unavailable";
  return "Query failed";
}

function compactRanAt(value: string): string {
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return date.toLocaleDateString([], { month: "short", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

function SqlResultBlock({ result, isRunning, onPage }: {
  result: NonNullable<NotebookCell["result"]>;
  isRunning: boolean;
  onPage: (offset: number) => void;
}) {
  const exportRef = useRef<(() => void) | null>(null);
  const total = result.total_rows;
  const offset = result.offset ?? 0;
  const returned = result.rows?.length ?? 0;
  const canBack = offset > 0;
  const canForward = typeof total === "number" && offset + returned < total;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-meta text-ink-2">
        <span className="tabular-nums">
          {returned === 0 ? "0 rows returned" : `Showing rows ${offset + 1} to ${offset + returned}${typeof total === "number" ? ` of ${total}` : ""}`}
          {result.ms !== undefined ? `, ${result.ms}ms` : ""}
          {result.bytes_capped ? ", response reduced by the size limit" : result.capped ? ", truncated" : ""}
        </span>
        <div className="flex gap-1">
          <Button variant="quiet" size="icon" aria-label="Previous result page" disabled={!canBack || isRunning} onClick={() => onPage(Math.max(0, offset - PAGE_SIZE))}><CaretLeftIcon size={14} aria-hidden="true" /></Button>
          <Button variant="quiet" size="icon" aria-label="Next result page" disabled={!canForward || isRunning} onClick={() => onPage(offset + PAGE_SIZE)}><CaretRightIcon size={14} aria-hidden="true" /></Button>
          <Button variant="quiet" size="icon" aria-label="Download SQL result as CSV" title="Download CSV" onClick={() => exportRef.current?.()}><DownloadIcon size={14} aria-hidden="true" /></Button>
        </div>
      </div>
      {returned > 0 ? <ArtifactTable registerExport={fn => { exportRef.current = fn; }} columns={result.columns!.map(name => ({ key: name, label: name, numeric: result.rows?.some(row => typeof row[result.columns!.indexOf(name)] === "number") || undefined }))} rows={(result.rows ?? []).map(row => row.map(value => value === null ? null : typeof value === "boolean" ? String(value) : value)) as (string | number | null)[][]} title="SQL result" /> : <p className="px-3 py-4 text-ui text-ink-2">The query ran successfully and returned no rows.</p>}
    </div>
  );
}

export function NotebooksPanel({ notebookId, onOpen, onPinArtifact }: { notebookId: string | null; onOpen: (id: string | null) => void; onPinArtifact?: (artifact: DimeArtifact) => void }) {
  const [notebook, setNotebook] = useState<Notebook | null>(null);
  const [list, setList] = useState<StoredNotebookRef[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingNotebook, setLoadingNotebook] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const execCounterRef = useRef(0);
  const [execOrder, setExecOrder] = useState<Record<string, number>>({});
  const [pendingSave, setPendingSave] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [panelError, setPanelError] = useState("");
  const [listError, setListError] = useState("");
  const [schema, setSchema] = useState<WarehouseCatalogTable[]>([]);
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const saveTimer = useRef<number | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingNotebook = useRef<Notebook | null>(null);
  const abortControllers = useRef(new Map<string, AbortController>());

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
    void getWarehouseCatalog().then(setSchema).catch(() => undefined);
    const remembered = window.localStorage.getItem(ACTIVE_KEY);
    if (!notebookId && remembered) onOpen(remembered);
  }, [notebookId, onOpen, refreshList]);

  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notebookId) {
      setNotebook(null);
      setPendingSave(false);
      setSaveFailed(false);
      return;
    }
    let cancelled = false;
    setLoadingNotebook(true);
    void loadStoredNotebook(notebookId)
      .then(loaded => {
        if (cancelled) return;
        setNotebook(loaded);
        setPendingSave(false);
        setSaveFailed(false);
        setPanelError("");
        window.localStorage.setItem(ACTIVE_KEY, notebookId);
      })
      .catch(error => {
        if (cancelled) return;
        setNotebook(null);
        setPanelError(error instanceof Error ? error.message : "The notebook could not be loaded.");
      })
      .finally(() => { if (!cancelled) setLoadingNotebook(false); });
    return () => { cancelled = true; };
  }, [notebookId]);

  useEffect(() => {
    if (notebookId && notebook) rootRef.current?.scrollIntoView?.({ block: "start", inline: "nearest" });
  }, [notebookId, notebook?.id]);

  const persist = useCallback((next: Notebook, immediate = false) => {
    pendingNotebook.current = next;
    setPendingSave(true);
    setSaveFailed(false);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    const schedule = () => {
      saveQueue.current = saveQueue.current.then(async () => {
        const target = pendingNotebook.current;
        if (!target?.id) {
          setPendingSave(false);
          return;
        }
        setSaving(true);
        try {
          const saved = await saveStoredNotebook(target);
          if (pendingNotebook.current === target) {
            setNotebook(saved);
            setPendingSave(false);
          }
          setPanelError("");
          void refreshList();
        } catch (error) {
          setSaveFailed(true);
          setPanelError(error instanceof Error ? error.message : "The notebook could not be saved.");
        } finally {
          setSaving(false);
        }
      });
    };
    if (immediate) schedule();
    else saveTimer.current = window.setTimeout(schedule, 450);
  }, [refreshList]);

  useEffect(() => () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      const target = pendingNotebook.current;
      if (target?.id) {
        saveQueue.current = saveQueue.current.then(() => saveStoredNotebook(target).then(() => undefined).catch(() => undefined));
      }
    }
    for (const controller of abortControllers.current.values()) controller.abort();
  }, []);

  const mutate = useCallback((change: (current: Notebook) => Notebook) => {
    setNotebook(current => {
      if (!current) return current;
      const next = change(current);
      persist(next);
      return next;
    });
  }, [persist]);

  const patchCell = useCallback((cellId: string, patch: Partial<Omit<NotebookCell, "id" | "kind">>) => {
    const immediate = Object.entries(patch).some(([key, value]) => key !== "source" && value !== undefined);
    setNotebook(current => {
      if (!current) return current;
      const next = updateCell(current, cellId, patch);
      persist(next, immediate);
      return next;
    });
  }, [persist]);

  const markExecution = useCallback((cellId: string) => {
    execCounterRef.current += 1;
    const order = execCounterRef.current;
    setExecOrder(current => ({ ...current, [cellId]: order }));
  }, []);

  const focusCellEditor = useCallback((cellId: string) => {
    let attempts = 0;
    const attempt = () => {
      attempts += 1;
      const sectionEl = document.getElementById(`nbcell-${cellId}`);
      const disclosure = sectionEl?.querySelector("details");
      if (disclosure && !disclosure.open) disclosure.open = true;
      const target = sectionEl?.querySelector("textarea");
      if (target instanceof HTMLTextAreaElement && !target.disabled) {
        target.focus();
        target.setSelectionRange(target.value.length, target.value.length);
        return;
      }
      if (attempts < 6) window.setTimeout(attempt, 90);
    };
    window.setTimeout(attempt, 50);
  }, []);

  const addCellAndFocus = useCallback((kind: NotebookCellKind) => {
    const current = notebook;
    if (!current) return;
    const added = addCell(current, kind);
    if (added.notebook !== current) mutate(() => added.notebook);
    focusCellEditor(added.cell.id);
  }, [notebook, mutate, focusCellEditor]);

  const deleteCell = useCallback((cellId: string) => {
    abortControllers.current.get(cellId)?.abort();
    mutate(current => removeCell(current, cellId));
  }, [mutate]);

  const advanceAfterRun = useCallback((cellId: string) => {
    const current = notebook;
    if (!current) return;
    const index = current.cells.findIndex(item => item.id === cellId);
    if (index < 0) return;
    const next = current.cells[index + 1];
    if (next) {
      focusCellEditor(next.id);
      return;
    }
    const added = addCell(current, "sql");
    mutate(() => added.notebook);
    focusCellEditor(added.cell.id);
  }, [notebook, mutate, focusCellEditor]);

  const runSql = useCallback(async (cellId: string, offset = 0) => {
    const cell = notebook?.cells.find(item => item.id === cellId);
    if (!cell || running[cellId]) return;
    const sql = cell.source.trim();
    if (!sql) {
      patchCell(cellId, { error: "Enter a SELECT query before running the cell.", error_kind: "validation" });
      return;
    }
    const controller = new AbortController();
    abortControllers.current.set(cellId, controller);
    if (offset === 0) markExecution(cellId);
    setRunning(current => ({ ...current, [cellId]: true }));
    try {
      const out = await rerunSql(sql, { offset, limit: PAGE_SIZE }, controller.signal);
      const rows = (out.rows ?? []).map(row => (out.columns ?? []).map(column => primitive(row[column])));
      patchCell(cellId, {
        result: { columns: out.columns ?? [], rows, ms: out.ms, capped: out.capped, bytes_capped: out.bytes_capped, total_rows: out.total_rows, offset: out.offset, limit: out.limit },
        error: undefined,
        error_kind: undefined,
        error_line: undefined,
        error_column: undefined,
        ran_at: new Date().toISOString(),
      });
    } catch (error) {
      if (controller.signal.aborted) {
        patchCell(cellId, { error: "Query cancelled before results returned.", error_kind: "cancelled" });
      } else if (error instanceof SqlExecutionError) {
        patchCell(cellId, { error: error.message, error_kind: (error.kind as NotebookErrorKind) ?? "execution", error_line: error.line, error_column: error.column });
      } else {
        patchCell(cellId, { error: error instanceof Error ? error.message : "Query failed.", error_kind: "execution" });
      }
    } finally {
      abortControllers.current.delete(cellId);
      setRunning(current => ({ ...current, [cellId]: false }));
    }
  }, [notebook, patchCell, running, markExecution]);

  const cancelSql = useCallback((cellId: string) => {
    abortControllers.current.get(cellId)?.abort();
  }, []);

  const runAsk = useCallback(async (cellId: string) => {
    if (!notebook) return;
    const cell = notebook.cells.find(item => item.id === cellId);
    if (!cell) return;
    if (!cell.source.trim()) {
      patchCell(cellId, { error: "Enter a question before running the cell.", error_kind: "validation" });
      return;
    }
    if (running[cellId]) return;
    markExecution(cellId);
    setRunning(current => ({ ...current, [cellId]: true }));
    patchCell(cellId, { error: undefined });
    try {
      let answer = "";
      let streamError = "";
      await postChatStream(askCellPrompt(notebook, cell), null, {
        onEvent: (type, data) => { if (type === "final_answer") answer = (data as { text?: string })?.text ?? answer; },
        onDone: () => {},
        onError: message => { streamError = message; },
      }, undefined, null);
      if (streamError) throw new Error(streamError);
      patchCell(cellId, { result: { answer: answer.trim() }, error: undefined, ran_at: new Date().toISOString() });
    } catch (error) {
      patchCell(cellId, { error: error instanceof Error ? error.message : "Ask cell failed.", error_kind: "execution" });
    } finally {
      setRunning(current => ({ ...current, [cellId]: false }));
    }
  }, [notebook, patchCell, running, markExecution]);

  const createNotebook = useCallback(() => {
    setPanelError("");
    void createStoredNotebook(newNotebook().title)
      .then(created => { onOpen(created.id); void refreshList(); })
      .catch(() => setPanelError("The notebook could not be created. Check the connection, then try again."));
  }, [onOpen, refreshList]);

  const flushPendingSave = useCallback(async () => {
    if (!notebook) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    persist(notebook, true);
    await saveQueue.current;
  }, [notebook, persist]);

  const exportMarkdown = useCallback(() => {
    if (!notebook) return;
    const blob = new Blob([notebookMarkdown(notebook)], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${notebook.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "notebook"}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [notebook]);

  const notebookSyncState = saveFailed ? "save-failed" : saving ? "syncing" : pendingSave ? "session-only" : "synced";

  if (!notebookId) {
    return (
      <div className="notebook-page mx-auto px-6 py-8 max-md:px-4">
        <header className="ds-page-header max-md:items-center">
          <div>
            <h1 className="ds-page-title font-head">Notebooks</h1>
          </div>
          {list.length > 0 && <Button variant="accent" size="md" onClick={createNotebook}><PlusIcon size={16} aria-hidden="true" />New notebook</Button>}
        </header>
        {panelError && <p role="alert" className="mb-4 rounded-[var(--radius-control)] border border-red bg-red-tint px-3 py-2 text-ui text-red">{panelError}</p>}
        <section aria-labelledby="saved-notebooks-heading">
          {(loadingList || list.length > 0) && <div className="mb-1 flex items-baseline justify-between gap-4"><h2 id="saved-notebooks-heading" className="text-meta font-medium text-ink-3">Saved notebooks</h2>{list.length > 0 && <span className="text-meta tabular-nums text-ink-3">{list.length}</span>}</div>}
          {loadingList ? <p className="mt-3 text-ui text-ink-2">Loading saved notebooks…</p> : listError ? (
            <div role="alert" className="mt-4 border-y border-line px-2 py-10 text-center">
              <p className="text-ui font-bold text-ink">Saved notebooks couldn't be loaded</p>
              <p className="mx-auto mt-2 max-w-md text-meta leading-5 text-ink-3">Dime couldn't verify whether any notebooks exist.</p>
              <Button className="mt-4" variant="secondary" size="sm" onClick={() => { setLoadingList(true); void refreshList(); }}>Try again</Button>
            </div>
          ) : list.length === 0 ? (
            <div className="mt-4 border-y border-line px-2 py-14 text-center">
              <p className="text-ui font-bold text-ink">No notebooks yet</p>
              <Button className="mt-4" variant="accent" size="sm" onClick={createNotebook}>Create notebook</Button>
            </div>
          ) : (
            <ul className="mt-3 border-t border-line-soft">
              {list.map(item => (
                <li key={item.object_id} className="grid gap-1.5 border-b border-line-soft px-1 py-2.5 transition-colors duration-150 hover:bg-hover sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
                  <button type="button" className="min-w-0 text-left" onClick={() => onOpen(item.object_id)}>
                    <span className="block truncate text-ui font-medium text-ink">{item.title}</span>
                    <span className="mt-0.5 block text-meta text-ink-3">Updated {new Date(item.updated_at).toLocaleString()}</span>
                  </button>
                  <Button variant="quiet" size="sm" className="justify-self-start sm:justify-self-end" onClick={() => onOpen(item.object_id)}>Open</Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  }

  if (loadingNotebook) return <div className="workspace-page mx-auto px-6 py-8 text-ui text-ink-2">Loading notebook…</div>;
  if (!notebook) return (
    <div className="workspace-page mx-auto px-6 py-8">
      <p role="alert" className="rounded-[var(--radius-control)] border border-red bg-red-tint px-3 py-2 text-ui text-red">{panelError || "The notebook could not be loaded."}</p>
      <Button className="mt-4" variant="secondary" size="sm" onClick={() => onOpen(null)}>Back to notebooks</Button>
    </div>
  );

  return (
    <div ref={rootRef} className="notebook-page mx-auto px-6 py-8 max-md:px-4">
      <header className="ds-page-header">
        <div className="min-w-0 flex-1 sm:basis-[26rem]">
          <div className="mb-1"><Button variant="quiet" size="sm" className="-ml-3 text-ink-2" onClick={() => { window.localStorage.removeItem(ACTIVE_KEY); onOpen(null); }}><CaretLeftIcon size={14} aria-hidden="true" />Back to notebooks</Button></div>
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
          <p className="mt-2 text-meta text-ink-3"><SyncStatus state={notebookSyncState} /></p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OverflowMenu label="Notebook actions">
            {onPinArtifact && <OverflowMenuItem onSelect={() => onPinArtifact(notebookArtifact(notebook))}><PushPinIcon size={14} aria-hidden="true" />Pin notebook artifact</OverflowMenuItem>}
            <OverflowMenuItem onSelect={exportMarkdown}><DownloadIcon size={14} aria-hidden="true" />Export Markdown</OverflowMenuItem>
            <OverflowMenuItem disabled={shareBusy} onSelect={() => { setShareBusy(true); void flushPendingSave().then(() => shareStoredNotebook(notebook)).then(() => setPanelError("Share link copied to the clipboard.")).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be shared.")).finally(() => setShareBusy(false)); }}><ShareNetworkIcon size={14} aria-hidden="true" />Share</OverflowMenuItem>
            <OverflowMenuItem disabled={shareBusy} onSelect={() => { if (!window.confirm("Rotate the share link? The current link stops working for anyone who has it.")) return; setShareBusy(true); void flushPendingSave().then(() => rotateStoredNotebookShare(notebook)).then(() => setPanelError("Link rotated. The previous link is retired. The new link is copied to the clipboard.")).catch(error => setPanelError(error instanceof Error ? error.message : "The share link could not be rotated.")).finally(() => setShareBusy(false)); }}><ArrowsClockwiseIcon size={14} aria-hidden="true" />Rotate link</OverflowMenuItem>
            <OverflowMenuItem onSelect={() => { void flushPendingSave().then(() => forkStoredNotebook(notebook.id)).then(copy => onOpen(copy.id)).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be duplicated.")); }}><CopyIcon size={14} aria-hidden="true" />Duplicate</OverflowMenuItem>
            <OverflowMenuSeparator />
            <OverflowMenuItem destructive onSelect={() => { if (window.confirm("Delete this notebook? This cannot be undone.")) void deleteStoredNotebook(notebook.id).then(() => { window.localStorage.removeItem(ACTIVE_KEY); onOpen(null); void refreshList(); }).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be deleted.")); }}><TrashIcon size={14} aria-hidden="true" />Delete notebook</OverflowMenuItem>
          </OverflowMenu>
        </div>
      </header>
      {panelError && <p role="status" className={`mb-4 rounded-[var(--radius-control)] border px-3 py-2 text-ui ${panelError.includes("copied") ? "border-line bg-inset text-ink-2" : "border-red bg-red-tint text-red"}`}>{panelError}</p>}

      <div className="grid gap-4">
        {notebook.cells.length === 0 && (
          <div className="flex min-h-[52vh] flex-col items-center justify-center border-y border-line py-10 text-center">
            <h2 className="font-head text-body font-bold text-ink">Start with SQL or a question</h2>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => addCellAndFocus("sql")}><PlusIcon size={14} aria-hidden="true" />SQL cell</Button>
              <Button variant="secondary" size="sm" onClick={() => addCellAndFocus("ask")}><PlusIcon size={14} aria-hidden="true" />Ask cell</Button>
              <Button variant="secondary" size="sm" onClick={() => addCellAndFocus("markdown")}><PlusIcon size={14} aria-hidden="true" />Note cell</Button>
            </div>
          </div>
        )}
        {notebook.cells.map((cell, index) => {
          const artifact = cellArtifact(notebook, cell, index);
          const chart = cell.kind === "sql" && cell.result ? sqlCellChart(cell.result) : null;
          const isRunning = !!running[cell.id];
          const result = cell.result;
          const total = result?.total_rows;
          const offset = result?.offset ?? 0;
          const returned = result?.rows?.length ?? 0;
          const canBack = offset > 0;
          const canForward = typeof total === "number" && offset + returned < total;
          return (
            <section key={cell.id} id={`nbcell-${cell.id}`} aria-label={chromeCellLabel(index, cell.kind)} className={`group grid grid-cols-[2.5rem_minmax(0,1fr)] border-l-2 py-3 ${isRunning ? "border-l-accent" : cell.error ? "border-l-red" : "border-l-line-soft"}`}>
              <div className="flex flex-col items-center gap-1 pt-0.5">
                <span aria-hidden="true" className="font-mono text-meta tabular-nums text-ink-3">{index + 1}</span>
                {cell.error ? <XIcon size={14} aria-hidden="true" className="text-red" /> : cell.ran_at ? <CheckIcon size={14} aria-hidden="true" className="text-ink-3" /> : null}
                {cell.kind === "sql" && (
                  <Button variant="quiet" size="icon" aria-label={isRunning ? "Cancel query" : "Run SQL cell"} onClick={() => { if (isRunning) cancelSql(cell.id); else void runSql(cell.id, 0); }}>
                    {isRunning ? <SquareIcon size={14} aria-hidden="true" /> : <PlayIcon size={14} aria-hidden="true" />}
                  </Button>
                )}
                {cell.kind === "ask" && (
                  <Button variant="quiet" size="icon" aria-label={isRunning ? "Ask cell running" : "Run ask cell"} loading={isRunning} onClick={() => void runAsk(cell.id)}>
                    <PlayIcon size={14} aria-hidden="true" />
                  </Button>
                )}
              </div>
              <div className="grid min-w-0 gap-3 pr-1 max-md:pr-0">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2.5">
                  <span className="whitespace-nowrap text-meta font-medium text-ink-3">{cell.kind === "sql" ? "SQL" : cell.kind === "markdown" ? "Note" : "Ask"}</span>
                  {isRunning && <span className="text-meta font-medium text-accent-ink">Running</span>}
                  {!isRunning && cell.ran_at && <span className="whitespace-nowrap text-meta tabular-nums text-ink-3">{execOrder[cell.id] ? <span className="font-mono text-ink-3">[{execOrder[cell.id]}] </span> : null}Ran {compactRanAt(cell.ran_at)}</span>}
                </div>
                <div className="shrink-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 md:opacity-0">
                  <OverflowMenu label={`${chromeCellLabel(index, cell.kind)} actions`} align="start">
                    <OverflowMenuItem disabled={index === 0} onSelect={() => mutate(current => moveCell(current, index, index - 1))}><ArrowUpIcon size={14} aria-hidden="true" />Move up</OverflowMenuItem>
                    <OverflowMenuItem disabled={index === notebook.cells.length - 1} onSelect={() => mutate(current => moveCell(current, index, index + 1))}><ArrowDownIcon size={14} aria-hidden="true" />Move down</OverflowMenuItem>
                    <OverflowMenuSeparator />
                    <OverflowMenuItem destructive onSelect={() => { if (window.confirm("Delete this cell? This cannot be undone.")) deleteCell(cell.id); }}><TrashIcon size={14} aria-hidden="true" />Delete cell</OverflowMenuItem>
                  </OverflowMenu>
                </div>
              </div>
              <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
                {cell.error && (
                  <div role="alert" className="rounded-[var(--radius-control)] border border-red bg-red-tint px-3 py-2">
                    <p className="text-meta font-bold text-red">{errorTitle(cell.error_kind)}</p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-meta leading-5 text-red">{cell.error}</p>
                    {cell.error_line && <p className="mt-2 break-words text-meta text-red">Line {cell.error_line}{cell.error_column ? `, column ${cell.error_column}` : ""}: {cell.source.split("\n")[cell.error_line - 1] ?? ""}</p>}
                    {cell.error_kind === "read_only" && <p className="mt-2 text-meta text-ink-2">SQL cells are read-only. Use SELECT or WITH and rerun the cell.</p>}
                  </div>
                )}

                <CellSourceEditor cell={cell} result={result} isRunning={isRunning} schema={schema} onPatch={patchCell} onRunSql={id => void runSql(id, 0)} onRunAdvance={advanceAfterRun} onRunAsk={id => void runAsk(id)} onCancelSql={cancelSql} />

                {cell.kind === "markdown" && cell.source.trim() && <div className="nb-md text-ink"><AnswerMarkdown>{markdownCellDisplay(cell.source, notebook.title)}</AnswerMarkdown></div>}
                {cell.kind === "ask" && result?.answer && <div className="nb-md max-w-[72ch] text-ink"><ClampedOutput><AnswerMarkdown>{result.answer}</AnswerMarkdown></ClampedOutput></div>}
                {cell.kind === "sql" && result?.columns && <ClampedOutput><SqlResultBlock result={result} isRunning={isRunning} onPage={nextOffset => void runSql(cell.id, nextOffset)} /></ClampedOutput>}
                {chart && <ArtifactChart series={chart.series} xLabels={chart.xLabels} title="Result chart" />}


                {artifact && onPinArtifact && <div className="flex flex-wrap items-center gap-2 pt-1"><Button variant="quiet" size="sm" onClick={() => onPinArtifact(artifact)}><PushPinIcon size={14} aria-hidden="true" />Pin artifact</Button></div>}
              </div>
              </div>
            </section>
          );
        })}
      </div>

      {notebook.cells.length > 0 && <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-5">
        <Button variant="secondary" size="sm" onClick={() => addCellAndFocus("sql")}><PlusIcon size={14} aria-hidden="true" />SQL cell</Button>
        <Button variant="secondary" size="sm" onClick={() => addCellAndFocus("ask")}><PlusIcon size={14} aria-hidden="true" />Ask cell</Button>
        <Button variant="secondary" size="sm" onClick={() => addCellAndFocus("markdown")}><PlusIcon size={14} aria-hidden="true" />Note cell</Button>
      </div>}
    </div>
  );
}
