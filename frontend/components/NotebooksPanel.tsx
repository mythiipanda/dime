"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, CopyPlus, Download, Pin, Play, Plus, RefreshCw, Share2, Square, Trash2 } from "lucide-react";
import { getWarehouseCatalog , postChatStream, rerunSql, SqlExecutionError, type WarehouseCatalogTable } from "@/lib/api";
import { addCell, askCellPrompt, cellArtifact, cellLabel, markdownCellDisplay, moveCell, newNotebook, notebookArtifact, notebookMarkdown, removeCell, sqlCellChart, updateCell, type Notebook, type NotebookCell, type NotebookErrorKind } from "@/lib/notebooks";
import { createStoredNotebook, deleteStoredNotebook, forkStoredNotebook, listStoredNotebooks, loadStoredNotebook, rotateStoredNotebookShare, saveStoredNotebook, shareStoredNotebook, type StoredNotebookRef } from "@/lib/notebook-store";
import type { DimeArtifact } from "@/lib/dime-stream";
import ArtifactTable from "./dime/ArtifactTable";
import ArtifactChart from "./dime/ArtifactChart";
import { AnswerMarkdown } from "./ds/AnswerMarkdown";
import { Button } from "./ds/Button";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "./ds/OverflowMenu";
import { SyncStatus } from "./ds/SyncStatus";

const PAGE_SIZE = 25;
const ACTIVE_KEY = "dime_active_notebook";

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
        columns.set(column.name, { value: column.name, detail: `${table.name}${column.type ? ` · ${column.type}` : ""}`, kind: "column" });
        if (columns.size >= 8) break;
      }
      if (columns.size >= 8) break;
    }
  }
  return [...tables, ...columns.values()].slice(0, 8);
}

function SqlEditor({ value, schema, running, onChange, onRun }: {
  value: string;
  schema: WarehouseCatalogTable[];
  running: boolean;
  onChange: (value: string) => void;
  onRun: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [caret, setCaret] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const suggestions = open ? sqlCompletions(value, caret, schema) : [];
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
    <div className="relative">
      <textarea
        ref={ref}
        value={value}
        rows={Math.min(12, Math.max(4, value.split("\n").length + 1))}
        disabled={running}
        spellCheck={false}
        aria-label="SQL cell source"
        aria-describedby="sql-editor-help"
        onChange={event => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
          setOpen(true);
          setActive(0);
        }}
        onSelect={event => setCaret(event.currentTarget.selectionStart)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={event => {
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
        className="min-h-28 w-full resize-y rounded-[var(--radius-control)] border border-line bg-inset px-3.5 py-2.5 font-mono text-[13px] leading-6 tabular-nums text-ink outline-none transition-colors duration-150 focus-visible:border-accent-ink focus-visible:outline-2 focus-visible:outline-accent-ink disabled:cursor-wait disabled:opacity-70"
      />
      <p id="sql-editor-help" className="mt-1 text-meta text-ink-3"><span className="hidden [@media(pointer:fine)]:inline">Ctrl+Enter runs the cell. </span>Completion uses available warehouse tables and columns.</p>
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

function errorTitle(kind?: NotebookErrorKind): string {
  if (kind === "read_only") return "Only read-only SQL can run";
  if (kind === "validation") return "SQL validation failed";
  if (kind === "cancelled") return "Query cancelled";
  if (kind === "unavailable") return "Warehouse unavailable";
  return "Query failed";
}

export function NotebooksPanel({ notebookId, onOpen, onPinArtifact }: { notebookId: string | null; onOpen: (id: string | null) => void; onPinArtifact?: (artifact: DimeArtifact) => void }) {
  const [notebook, setNotebook] = useState<Notebook | null>(null);
  const [list, setList] = useState<StoredNotebookRef[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingNotebook, setLoadingNotebook] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingSave, setPendingSave] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [panelError, setPanelError] = useState("");
  const [schema, setSchema] = useState<WarehouseCatalogTable[]>([]);
  const [schemaError, setSchemaError] = useState("");
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const saveTimer = useRef<number | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingNotebook = useRef<Notebook | null>(null);
  const abortControllers = useRef(new Map<string, AbortController>());

  const refreshList = useCallback(async () => {
    try {
      setList(await listStoredNotebooks());
      setPanelError("");
    } catch (error) {
      setPanelError(error instanceof Error ? error.message : "Saved notebooks could not be loaded.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refreshList();
    void getWarehouseCatalog().then(setSchema).catch(error => setSchemaError(error instanceof Error ? error.message : "Warehouse schema is unavailable."));
    const remembered = window.localStorage.getItem(ACTIVE_KEY);
    if (!notebookId && remembered) onOpen(remembered);
  }, [notebookId, onOpen, refreshList]);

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
  }, [notebook, patchCell, running]);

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
  }, [notebook, patchCell, running]);

  const createNotebook = useCallback(() => {
    setPanelError("");
    void createStoredNotebook(newNotebook().title)
      .then(created => { onOpen(created.id); void refreshList(); })
      .catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be created."));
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
      <div className="workspace-page mx-auto max-w-[920px] px-6 py-8 max-md:px-4">
        <header className="ds-page-header">
          <div>
            <h1 className="ds-page-title font-head">Notebooks</h1>
          </div>
          {list.length > 0 && <Button variant="accent" size="md" onClick={createNotebook}><Plus size={16} aria-hidden="true" />New notebook</Button>}
        </header>
        {panelError && <p role="alert" className="mb-4 rounded-[var(--radius-control)] border border-red bg-red-tint px-3 py-2 text-ui text-red">{panelError}</p>}
        <section aria-labelledby="saved-notebooks-heading">
          <div className="mb-1 flex items-baseline justify-between gap-4"><h2 id="saved-notebooks-heading" className="text-meta font-medium text-ink-3">Saved notebooks</h2>{list.length > 0 && <span className="text-meta tabular-nums text-ink-3">{list.length}</span>}</div>
          {loadingList ? <p className="mt-3 text-ui text-ink-2">Loading saved notebooks…</p> : list.length === 0 ? (
            <div className="mt-4 border-y border-line px-2 py-14 text-center">
              <p className="text-ui font-bold text-ink">No notebooks yet</p>
              <Button className="mt-4" variant="accent" size="sm" onClick={createNotebook}>Create notebook</Button>
            </div>
          ) : (
            <ul className="mt-3 border-t border-line-soft">
              {list.map(item => (
                <li key={item.object_id} className="grid gap-3 border-b border-line-soft px-1 py-2.5 transition-colors duration-150 hover:bg-hover sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <button type="button" className="min-w-0 text-left" onClick={() => onOpen(item.object_id)}>
                    <span className="block truncate text-ui font-medium text-ink">{item.title}</span>
                    <span className="mt-0.5 block text-meta text-ink-3">Updated {new Date(item.updated_at).toLocaleString()}</span>
                  </button>
                  <Button variant="quiet" size="sm" onClick={() => onOpen(item.object_id)}>Open</Button>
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
    <div className="workspace-page mx-auto max-w-[920px] px-6 py-8 max-md:px-4">
      <header className="ds-page-header">
        <div className="min-w-0 flex-1 basis-[26rem]">
          <button type="button" className="mb-4 block text-meta font-normal text-ink-3 underline-offset-4 transition-colors hover:text-ink hover:underline" onClick={() => { window.localStorage.removeItem(ACTIVE_KEY); onOpen(null); }}>Back to notebooks</button>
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
            className="w-full max-w-xl resize-none overflow-hidden border-0 bg-transparent p-0 font-head text-[19px] font-semibold leading-tight tracking-[-0.015em] text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent-ink"
          />
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-3"><SyncStatus state={notebookSyncState} />{!schema.length && <><span aria-hidden="true">·</span><span>{schemaError ? "Completion unavailable" : "Loading schema"}</span></>}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OverflowMenu label="Notebook actions">
            <OverflowMenuItem onSelect={exportMarkdown}><Download size={14} aria-hidden="true" />Export Markdown</OverflowMenuItem>
            <OverflowMenuItem disabled={shareBusy} onSelect={() => { setShareBusy(true); void flushPendingSave().then(() => shareStoredNotebook(notebook)).then(() => setPanelError("Share link copied to the clipboard.")).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be shared.")).finally(() => setShareBusy(false)); }}><Share2 size={14} aria-hidden="true" />Share</OverflowMenuItem>
            <OverflowMenuItem disabled={shareBusy} onSelect={() => { if (!window.confirm("Rotate the share link? The current link stops working for anyone who has it.")) return; setShareBusy(true); void flushPendingSave().then(() => rotateStoredNotebookShare(notebook)).then(() => setPanelError("Link rotated. The previous link is retired. The new link is copied to the clipboard.")).catch(error => setPanelError(error instanceof Error ? error.message : "The share link could not be rotated.")).finally(() => setShareBusy(false)); }}><RefreshCw size={14} aria-hidden="true" />Rotate link</OverflowMenuItem>
            <OverflowMenuItem onSelect={() => { void flushPendingSave().then(() => forkStoredNotebook(notebook.id)).then(copy => onOpen(copy.id)).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be duplicated.")); }}><CopyPlus size={14} aria-hidden="true" />Duplicate</OverflowMenuItem>
            <OverflowMenuSeparator />
            <OverflowMenuItem destructive onSelect={() => { if (window.confirm("Delete this notebook? This cannot be undone.")) void deleteStoredNotebook(notebook.id).then(() => { window.localStorage.removeItem(ACTIVE_KEY); onOpen(null); void refreshList(); }).catch(error => setPanelError(error instanceof Error ? error.message : "The notebook could not be deleted.")); }}><Trash2 size={14} aria-hidden="true" />Delete notebook</OverflowMenuItem>
          </OverflowMenu>
        </div>
      </header>
      {panelError && <p role="status" className={`mb-4 rounded-[var(--radius-control)] border px-3 py-2 text-ui ${panelError.includes("copied") ? "border-line bg-inset text-ink-2" : "border-red bg-red-tint text-red"}`}>{panelError}</p>}

      <div className="space-y-5">
        {notebook.cells.length === 0 && (
          <div className="border-y border-line py-10">
            <h2 className="font-head text-ui font-bold text-ink">Start with SQL or a question</h2>
            <p className="mt-2 max-w-md text-meta leading-5 text-ink-2">SQL cells run read-only queries against the warehouse. Ask cells can use the cells above them as context. Note cells carry narrative.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => mutate(current => addCell(current, "sql").notebook)}><Plus size={14} aria-hidden="true" />SQL cell</Button>
              <Button variant="secondary" size="sm" onClick={() => mutate(current => addCell(current, "ask").notebook)}><Plus size={14} aria-hidden="true" />Ask cell</Button>
              <Button variant="secondary" size="sm" onClick={() => mutate(current => addCell(current, "markdown").notebook)}><Plus size={14} aria-hidden="true" />Note cell</Button>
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
            <section key={cell.id} aria-label={cellLabel(index, cell.kind)} className="group grid gap-3 rounded-[var(--radius-card)] border border-line-soft bg-surface px-5 py-4 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex w-fit items-center px-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">{cellLabel(index, cell.kind)}</span>
                <div className="flex gap-1 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 md:opacity-0">
                <Button variant="quiet" size="icon" aria-label="Move cell up" disabled={index === 0} onClick={() => mutate(current => moveCell(current, index, index - 1))}><ArrowUp size={14} aria-hidden="true" /></Button>
                <Button variant="quiet" size="icon" aria-label="Move cell down" disabled={index === notebook.cells.length - 1} onClick={() => mutate(current => moveCell(current, index, index + 1))}><ArrowDown size={14} aria-hidden="true" /></Button>
                <Button variant="quiet" size="icon" aria-label="Delete cell" onClick={() => { if (window.confirm("Delete this cell? This cannot be undone.")) mutate(current => removeCell(current, cell.id)); }}><Trash2 size={14} aria-hidden="true" /></Button>
                </div>
              </div>
              <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
                {(() => {
                  const hasOutput = cell.kind === "markdown" ? !!cell.source.trim() : (cell.kind === "sql" && !!result?.columns) || (cell.kind === "ask" && !!result?.answer);
                  const editorBlock = cell.kind === "sql" ? (
                  <SqlEditor value={cell.source} schema={schema} running={isRunning} onChange={source => patchCell(cell.id, { source, result: undefined, error: undefined, error_kind: undefined, error_line: undefined, error_column: undefined, ran_at: undefined })} onRun={() => void runSql(cell.id, 0)} />
                ) : (
                  <textarea
                    aria-label={cell.kind === "markdown" ? "Note cell source" : "Question cell source"}
                    value={cell.source}
                    rows={3}
                    disabled={isRunning}
                    onChange={event => patchCell(cell.id, { source: event.target.value })}
                    className="w-full resize-y rounded-[var(--radius-control)] border border-line bg-inset px-3 py-2 text-ui text-ink outline-none focus-visible:border-accent-ink focus-visible:outline-2 focus-visible:outline-accent-ink"
                  />
                );
                  return hasOutput ? (
                    <>
                      {cell.kind === "markdown" && <div className="nb-md text-[13px] leading-[19px] text-ink"><ClampedOutput><AnswerMarkdown>{markdownCellDisplay(cell.source, notebook.title)}</AnswerMarkdown></ClampedOutput></div>}
                      <details className="notebook-source">
                        <summary className="w-fit cursor-pointer select-none rounded-[var(--radius-chip)] border border-line-soft bg-inset px-2.5 py-1 text-meta font-medium text-ink-3 transition-colors hover:border-line hover:text-ink">{cell.kind === "markdown" ? "Edit note" : "Show source"}</summary>
                        <div className="mt-2">{editorBlock}</div>
                      </details>
                    </>
                  ) : editorBlock;
                })()}
                <div className="flex flex-wrap items-center gap-2">
                  {cell.kind !== "markdown" && (isRunning ? (
                    cell.kind === "sql" ? <Button variant="secondary" size="sm" onClick={() => cancelSql(cell.id)}><Square size={13} aria-hidden="true" />Cancel</Button> : <Button variant="secondary" size="sm" disabled>Running</Button>
                  ) : (
                    <Button variant="accent" size="sm" onClick={() => void (cell.kind === "sql" ? runSql(cell.id, 0) : runAsk(cell.id))}><Play size={13} aria-hidden="true" />Run</Button>
                  ))}
                  {artifact && onPinArtifact && <Button variant="quiet" size="sm" onClick={() => onPinArtifact(artifact)}><Pin size={13} aria-hidden="true" />Pin artifact</Button>}
                  {cell.ran_at && <span className="text-[11px] text-ink-3">Ran {new Date(cell.ran_at).toLocaleString()}{result?.ms !== undefined ? ` · ${result.ms}ms` : ""}</span>}
                </div>

                {cell.error && (
                  <div role="alert" className="rounded-[var(--radius-control)] border border-red bg-red-tint px-3 py-2">
                    <p className="text-meta font-bold text-red">{errorTitle(cell.error_kind)}</p>
                    <p className="mt-1 whitespace-pre-wrap text-meta leading-5 text-red">{cell.error}</p>
                    {cell.error_line && <p className="mt-2 text-meta text-red">Line {cell.error_line}{cell.error_column ? `, column ${cell.error_column}` : ""}: {cell.source.split("\n")[cell.error_line - 1] ?? ""}</p>}
                    {cell.error_kind === "read_only" && <p className="mt-2 text-meta text-ink-2">SQL cells are read-only. Use SELECT or WITH and rerun the cell.</p>}
                  </div>
                )}

                {cell.kind === "ask" && result?.answer && <div className="order-[-2] max-w-[72ch]"><ClampedOutput><div className="whitespace-pre-wrap text-[13px] leading-[19px] text-ink">{result.answer}</div></ClampedOutput></div>}
                {cell.kind === "sql" && result?.columns && (
                  <div className="order-[-2] border-t border-line-soft pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-meta text-ink-2">
                      <span>
                        {returned === 0 ? "0 rows returned" : `Showing rows ${offset + 1} to ${offset + returned}${typeof total === "number" ? ` of ${total}` : ""}`}
                        {result.bytes_capped ? " · response reduced by the size limit" : result.capped ? " · truncated" : ""}
                      </span>
                      <div className="flex gap-1">
                        <Button variant="quiet" size="icon" aria-label="Previous result page" disabled={!canBack || isRunning} onClick={() => void runSql(cell.id, Math.max(0, offset - PAGE_SIZE))}><ChevronLeft size={14} aria-hidden="true" /></Button>
                        <Button variant="quiet" size="icon" aria-label="Next result page" disabled={!canForward || isRunning} onClick={() => void runSql(cell.id, offset + PAGE_SIZE)}><ChevronRight size={14} aria-hidden="true" /></Button>
                      </div>
                    </div>
                    {returned > 0 ? <ArtifactTable columns={result.columns.map(name => ({ key: name, label: name, numeric: result.rows?.some(row => typeof row[result.columns!.indexOf(name)] === "number") || undefined }))} rows={(result.rows ?? []).map(row => row.map(value => value === null ? null : typeof value === "boolean" ? String(value) : value)) as (string | number | null)[][]} title="SQL result" /> : <p className="px-3 py-4 text-ui text-ink-2">The query ran successfully and returned no rows.</p>}
                  </div>
                )}
                {chart && <div className="order-[-1] border-t border-line-soft pt-4"><ArtifactChart series={chart.series} xLabels={chart.xLabels} title="Result chart" /></div>}
              </div>
            </section>
          );
        })}
      </div>

      {notebook.cells.length > 0 && <div className="mt-2 flex flex-wrap gap-2 border-t border-line pt-4">
        <Button variant="secondary" size="sm" onClick={() => mutate(current => addCell(current, "sql").notebook)}><Plus size={14} aria-hidden="true" />SQL cell</Button>
        <Button variant="secondary" size="sm" onClick={() => mutate(current => addCell(current, "ask").notebook)}><Plus size={14} aria-hidden="true" />Ask cell</Button>
        <Button variant="secondary" size="sm" onClick={() => mutate(current => addCell(current, "markdown").notebook)}><Plus size={14} aria-hidden="true" />Note cell</Button>
        {onPinArtifact && <Button variant="quiet" size="sm" onClick={() => onPinArtifact(notebookArtifact(notebook))}><Pin size={14} aria-hidden="true" />Pin notebook artifact</Button>}
      </div>}
    </div>
  );
}
