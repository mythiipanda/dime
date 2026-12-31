import type { DimeArtifact, DimeProvenance, TableArtifactPayload, ChartSeriesPayload } from "./dime-stream";
import type { MemoArtifactPayload } from "./stream/types";
import { markdownRow, portableNote, portableSql } from "./notebook-snapshot";

export type NotebookCellKind = "sql" | "ask" | "markdown";
type NotebookCellRow = (string | number | boolean | null)[];
export type NotebookErrorKind = "read_only" | "validation" | "execution" | "cancelled" | "unavailable";
export interface NotebookCellResult {
  tables?: string[];
  sources?: import("./api").SqlSource[];
  columns?: string[];
  rows?: NotebookCellRow[];
  ms?: number;
  capped?: boolean;
  bytes_capped?: boolean;
  total_rows?: number;
  offset?: number;
  limit?: number;
  answer?: string;
}
export interface DashboardPin {
  title: string;
  display: "auto" | "table" | "bar" | "metric";
  label_column?: string;
  value_column?: string;
  wide?: boolean;
}
export type ResearchLink = {
  kind: "research";
  group: string;
  output: "ranking" | "difference" | "rows";
  unit: import("./source-research").Metric["unit"];
  selected: string[];
  view: import("./source-research").Ranking;
};
export type PayrollLink = {
  kind: "payroll";
  group: string;
  output: "total" | "room" | "largest" | "contracts";
  player: string;
  salary: string;
  units: import("./contracts").SalaryUnit;
  filters: Record<string, string>;
  threshold?: number;
  included?: string[];
  example?: "signed" | "all";
};

export interface NotebookCell {
  analysis?: PayrollLink | ResearchLink;
  dashboard?: DashboardPin;
  id: string;
  kind: NotebookCellKind;
  source: string;
  result?: NotebookCellResult;
  error?: string;
  error_kind?: NotebookErrorKind;
  error_line?: number;
  error_column?: number;
  ran_at?: string;
}
export interface Notebook {
  id: string;
  revision?: number;
  title: string;
  cells: NotebookCell[];
  created_at: string;
  updated_at: string;
}

export const MAX_CELLS = 40;
export const MAX_CELL_SOURCE = 8000;
const MAX_STORED_ROWS = 25;
const MAX_STORED_COLUMNS = 60;
const MAX_COLUMN_NAME = 120;
const MAX_CONTEXT_ROWS = 10;

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string";
const date = (value: unknown) => text(value) && Number.isFinite(Date.parse(value));
const cellValue = (value: unknown) => value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));

export function queryColumnIssue(columns: string[]) {
  if (columns.length > MAX_STORED_COLUMNS) return `Select up to ${MAX_STORED_COLUMNS} columns and run the query again.`;
  if (columns.some(name => name.length > MAX_COLUMN_NAME && Array.from(name).length > MAX_COLUMN_NAME))
    return `Use AS to shorten column names to ${MAX_COLUMN_NAME} characters or fewer, then run the query again.`;
}

function validResult(value: unknown, kind: NotebookCellKind): value is NotebookCellResult {
  if (kind === "markdown") return false;
  if (!object(value)) return false;
  if (value.tables !== undefined && (kind !== "sql" || !Array.isArray(value.tables) || value.tables.length > 128 ||
    new Set(value.tables).size !== value.tables.length ||
    !value.tables.every(table => text(table) && table.length <= 120 && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)))) return false;
  if (value.sources !== undefined && (kind !== "sql" || !Array.isArray(value.sources) || value.sources.length > 4 ||
    !value.sources.every(source => object(source) && text(source.table) && text(source.title) &&
      text(source.id) && /^[a-f0-9]{32}$/.test(source.id) && text(source.project_id) && date(source.updated_at)
      && Number.isSafeInteger(source.row_count) && Number.isSafeInteger(source.revision) && Number(source.revision) > 0))) return false;
  if (value.ms !== undefined && !(typeof value.ms === "number" && Number.isFinite(value.ms))) return false;
  for (const key of ["capped", "bytes_capped"] as const) if (value[key] !== undefined && typeof value[key] !== "boolean") return false;
  for (const key of ["total_rows", "offset", "limit"] as const) if (value[key] !== undefined && !(typeof value[key] === "number" && Number.isInteger(value[key]) && value[key] >= 0)) return false;
  if (value.answer !== undefined && !text(value.answer)) return false;
  if (value.columns !== undefined && (!Array.isArray(value.columns) || !value.columns.every(text) || queryColumnIssue(value.columns))) return false;
  if (value.rows !== undefined) {
    if (!Array.isArray(value.rows) || value.rows.length > MAX_STORED_ROWS) return false;
    for (const row of value.rows)
      if (!Array.isArray(row) || row.length > MAX_STORED_COLUMNS || !row.every(cellValue)) return false;
  }
  if (kind === "sql" && value.answer !== undefined) return false;
  if (kind === "ask" && (value.columns !== undefined || value.rows !== undefined)) return false;
  return true;
}

const field = (key: unknown) => text(key) && !!key.trim() && key.length <= 160;
const validNames = (names: unknown, max: number): names is string[] => Array.isArray(names) && names.length <= max &&
  names.every(name => text(name) && name.trim() && name.length <= 8000) && new Set(names).size === names.length;

export function validRanking(view: unknown): view is ResearchLink["view"] {
  if (!object(view) || !field(view.label) || !field(view.metric)) return false;
  if (view.order !== "Highest" && view.order !== "Lowest") return false;
  if (view.limit !== 5 && view.limit !== 10 && view.limit !== 25) return false;
  if (typeof view.page !== "number" || !Number.isSafeInteger(view.page) || view.page < 0 ||
    !text(view.search) || view.search.length > 100) return false;
  if (view.percentage !== undefined && view.percentage !== "fraction" && view.percentage !== "points") return false;
  return Array.isArray(view.filters) && view.filters.length <= 60 && view.filters.every(item =>
    object(item) && field(item.column) && (Number.isFinite(item.value) || (text(item.value) && item.value.length <= 8000))) &&
    new Set(view.filters.map(filter => filter.column)).size === view.filters.length;
}

function validAnalysis(value: unknown) {
  if (!object(value) || !text(value.group) || !/^[A-Za-z0-9_-]{1,80}$/.test(value.group)) return false;
  if (value.kind === "research") {
    if (value.unit !== "" && value.unit !== "$" && value.unit !== "%") return false;
    if (!validRanking(value.view) || !validNames(value.selected, 4)) return false;
    return value.output === "ranking" || value.output === "rows" ||
      (value.output === "difference" && value.selected.length === 2);
  }
  if (value.kind !== "payroll") return false;
  if (!text(value.output) || !["total", "room", "largest", "contracts"].includes(value.output)) return false;
  if (!text(value.units) || !["dollars", "thousands", "millions"].includes(value.units)) return false;
  if (!field(value.player) || !field(value.salary)) return false;
  if (!object(value.filters) || Object.keys(value.filters).length > 60 || !Object.values(value.filters).every(v => text(v) && v.length <= 8000)) return false;
  if (value.threshold !== undefined && !(typeof value.threshold === "number" && Number.isSafeInteger(value.threshold) && value.threshold > 0)) return false;
  if (value.example !== undefined && (value.included !== undefined || (value.example !== "signed" && value.example !== "all"))) return false;
  const names = value.included;
  return names === undefined || (validNames(names, 1000) && names.length > 0);
}

function validDraftCell(value: unknown): value is NotebookCell {
  if (!object(value) || !text(value.id) || !value.id || (value.kind !== "sql" && value.kind !== "ask" && value.kind !== "markdown") || !text(value.source)) return false;
  if (value.analysis !== undefined && (value.kind !== "sql" || !validAnalysis(value.analysis))) return false;
  if (value.dashboard !== undefined) {
    const pin = value.dashboard;
    if (!object(pin) || !text(pin.title) || !pin.title.trim() || pin.title.length > 120 || !text(pin.display)
      || !["auto", "table", "bar", "metric"].includes(pin.display)) return false;
    for (const key of ["label_column", "value_column"])
      if (pin[key] !== undefined && (!text(pin[key]) || pin[key].length > 120)) return false;
    if (pin.wide !== undefined && typeof pin.wide !== "boolean") return false;
  }
  if (value.error !== undefined && !text(value.error)) return false;
  if (value.error_kind !== undefined && !["read_only", "validation", "execution", "cancelled", "unavailable"].includes(String(value.error_kind))) return false;
  if (value.error_line !== undefined && !(typeof value.error_line === "number" && Number.isInteger(value.error_line) && value.error_line >= 1)) return false;
  if (value.error_column !== undefined && !(typeof value.error_column === "number" && Number.isInteger(value.error_column) && value.error_column >= 1)) return false;
  if (value.ran_at !== undefined && !date(value.ran_at)) return false;
  return value.result === undefined || validResult(value.result, value.kind);
}

export function validCell(value: unknown): value is NotebookCell {
  return validDraftCell(value) && value.source.length <= MAX_CELL_SOURCE;
}

export function validNotebookDraft(value: unknown): value is Notebook {
  if (!object(value) || !text(value.id) || !value.id || !text(value.title) || value.title.length > 160 || !date(value.created_at) || !date(value.updated_at)) return false;
  if (!Array.isArray(value.cells) || value.cells.length > MAX_CELLS) return false;
  const ids = new Set<string>();
  for (const cell of value.cells) {
    if (!validDraftCell(cell) || ids.has(cell.id)) return false;
    ids.add(cell.id);
  }
  return true;
}

function recoverWideQuery(cell: unknown) {
  if (!object(cell) || cell.kind !== "sql" || !object(cell.result)) return cell;
  const { columns, rows, ...metadata } = cell.result;
  if (!Array.isArray(columns) || !columns.every(text)) return cell;
  const issue = queryColumnIssue(columns);
  if (!issue || !Array.isArray(rows) || rows.length > MAX_STORED_ROWS ||
    !rows.every(row => Array.isArray(row) && row.length === columns.length && row.every(cellValue)) ||
    !validDraftCell({ ...cell, result: metadata })) return cell;
  return {
    ...cell, result: undefined, ran_at: undefined, error_line: undefined, error_column: undefined,
    error_kind: "validation", error: `Recovered your edits without this result. ${issue}`,
  };
}

export function readNotebookDraft(value: unknown): Notebook | undefined {
  if (validNotebookDraft(value)) return value;
  if (!object(value) || !Array.isArray(value.cells) || value.cells.length > MAX_CELLS) return;
  const recovered = { ...value, cells: value.cells.map(recoverWideQuery) };
  if (validNotebookDraft(recovered)) return recovered;
}

export function validNotebook(value: unknown): value is Notebook {
  return validNotebookDraft(value) && value.cells.every(cell => cell.source.length <= MAX_CELL_SOURCE);
}

function storedCell(cell: NotebookCell): NotebookCell {
  if (cell.source.length > MAX_CELL_SOURCE) throw new Error("Shorten each cell to 8,000 characters before saving.");
  const result = cell.result ? {
    ...cell.result,
    rows: cell.result.rows?.slice(0, MAX_STORED_ROWS),
    ...(cell.result.answer ? { answer: cell.result.answer.slice(0, 12000) } : {}),
  } : undefined;
  return {
    ...cell,
    ...(result ? { result } : {}),
    ...(cell.error ? { error: cell.error.slice(0, 2000) } : {}),
  };
}

export function notebookPayload(notebook: Notebook): { cells: NotebookCell[] } {
  return { cells: notebook.cells.map(storedCell) };
}

export function fitNotebookPayload(notebook: Notebook, byteLimit = 250000): { cells: NotebookCell[] } {
  const fitted = JSON.parse(JSON.stringify(notebookPayload(notebook))) as { cells: NotebookCell[] };
  const size = () => new TextEncoder().encode(JSON.stringify(fitted)).byteLength;
  for (let guard = 0; guard < 200 && size() > byteLimit; guard += 1) {
    const withRows = fitted.cells.filter(cell => (cell.result?.rows?.length ?? 0) > 0).sort((a, b) => (b.result?.rows?.length ?? 0) - (a.result?.rows?.length ?? 0))[0];
    if (withRows?.result?.rows) {
      const nextLength = Math.floor(withRows.result.rows.length / 2);
      withRows.result.rows = withRows.result.rows.slice(0, nextLength);
      withRows.result.capped = true;
      continue;
    }
    const longAnswer = fitted.cells.find(cell => (cell.result?.answer?.length ?? 0) > 1000);
    if (longAnswer?.result?.answer) {
      longAnswer.result.answer = longAnswer.result.answer.slice(0, 1000);
      continue;
    }
    const longError = fitted.cells.find(cell => (cell.error?.length ?? 0) > 500);
    if (longError?.error) {
      longError.error = longError.error.slice(0, 500);
      continue;
    }
    break;
  }
  return fitted;
}

export function notebookFromPayload(input: { object_id: string; revision?: number; title: string; created_at: string; updated_at: string; payload?: unknown }): Notebook | null {
  const rawCells = object(input.payload) ? input.payload.cells : null;
  if (!Array.isArray(rawCells) || !rawCells.every(validCell)) return null;
  const cells = rawCells;
  const notebook = { id: input.object_id, ...(input.revision !== undefined ? { revision: input.revision } : {}), title: input.title, cells, created_at: input.created_at, updated_at: input.updated_at };
  return validNotebook(notebook) ? notebook : null;
}

export function newNotebook(title = "Untitled notebook"): Notebook {
  const now = new Date().toISOString();
  return { id: "", title, cells: [], created_at: now, updated_at: now };
}
export function addCell(notebook: Notebook, kind: NotebookCellKind, source = ""): { notebook: Notebook; cell: NotebookCell } {
  if (notebook.cells.length >= MAX_CELLS) return { notebook, cell: notebook.cells[notebook.cells.length - 1] };
  const cell: NotebookCell = { id: `cell-${globalThis.crypto.randomUUID()}`, kind, source };
  return { notebook: { ...notebook, cells: [...notebook.cells, cell] }, cell };
}
export function updateCell(notebook: Notebook, cellId: string, patch: Partial<Omit<NotebookCell, "id" | "kind">>): Notebook {
  return { ...notebook, cells: notebook.cells.map(cell => {
    if (cell.id !== cellId) return cell;
    const next = { ...cell, ...patch };
    if (next.source !== cell.source) delete next.analysis;
    return next;
  }) };
}
export function splitNote(notebook: Notebook, index: number): string[] | null {
  const cell = notebook.cells[index];
  if (cell?.kind !== "markdown" || cell.source.length <= MAX_CELL_SOURCE) return null;
  const parts: string[] = [];
  let start = 0;
  while (cell.source.length - start > MAX_CELL_SOURCE) {
    if (notebook.cells.length + parts.length >= MAX_CELLS) return null;
    let end = start + MAX_CELL_SOURCE;
    for (const separator of ["\n\n", "\n", " "]) {
      const boundary = cell.source.lastIndexOf(separator, end - separator.length);
      if (boundary >= start + MAX_CELL_SOURCE / 2) {
        end = boundary + separator.length;
        break;
      }
    }
    if (/[\uD800-\uDBFF]/.test(cell.source[end - 1])) end--;
    parts.push(cell.source.slice(start, end));
    start = end;
  }
  parts.push(cell.source.slice(start));
  return parts;
}

export function removeCell(notebook: Notebook, cellId: string): Notebook {
  return { ...notebook, cells: notebook.cells.filter(cell => cell.id !== cellId) };
}
export function moveCell(notebook: Notebook, from: number, to: number): Notebook {
  if (from < 0 || to < 0 || from >= notebook.cells.length || to >= notebook.cells.length) return notebook;
  const cells = [...notebook.cells];
  cells.splice(to, 0, cells.splice(from, 1)[0]);
  return { ...notebook, cells };
}
export function markdownCellDisplay(source: string, title: string): string {
  const normalized = title.trim().toLowerCase();
  if (!normalized) return source;
  const match = source.match(/^\s*#\s+(.+?)\s*#*\s*(\n|$)/);
  if (match && match[1].trim().toLowerCase() === normalized) {
    return source.slice(match[0].length);
  }
  return source;
}

export function cellLabel(index: number, kind: NotebookCellKind): string {
  return `Cell ${index + 1} · ${kind === "sql" ? "SQL" : kind === "markdown" ? "Note" : "Ask"}`;
}

function notebookSources(cells: NotebookCell[]) {
  const labels = new Map<string, string>();
  const warehouse = new Set<string>();
  for (const cell of cells) {
    if (cell.kind === "markdown") {
      if (cell.source.trim()) labels.set("note", "Notebook note");
      continue;
    }
    if (!cell.result) continue;
    if (cell.kind === "ask") {
      if (cell.result.answer) labels.set("answer", "Dime answer");
      continue;
    }
    const { tables, sources = [] } = cell.result;
    for (const source of sources) labels.set(`${source.id}:${source.revision}`, `${source.title} · v${source.revision}`);
    if (!tables?.length && !sources.length) {
      if (tables) labels.set("scalar", "SQL without source tables");
      else labels.set("unknown", "Source not recorded");
    }
    for (const table of tables ?? []) {
      if (sources.some(source => source.table === table)) continue;
      if (/^src_[a-f0-9]{32}(?:_v\d+)?$/i.test(table)) labels.set(table, "Project source · version not recorded");
      else warehouse.add(table);
    }
  }
  const origin: DimeProvenance["origin"] = warehouse.size ? labels.size ? "partly-undeclared" : "warehouse" : "undeclared";
  if (warehouse.size) labels.set("warehouse", `Dime warehouse · ${[...warehouse].join(", ")}`);
  return { labels: [...labels.values()], origin };
}

export function cellSources(cell: NotebookCell) {
  return notebookSources([cell]).labels;
}

function attribution(cells: NotebookCell[], capability: string, date?: string, sql?: string) {
  const { labels, origin } = notebookSources(cells);
  const source = labels.join(" · ") || "Notebook";
  const provenance: DimeProvenance = {
    origin, capability, liveSources: [], asOf: date, as_of: date,
    ...(sql ? { sql } : {}),
    ...(cells.some(cell => cell.kind === "sql" && cell.result) ? { dataset: source } : {}),
  };
  return { source, provenance };
}

function sqlResultTable(result: NotebookCellResult, limit: number): NotebookCellRow[] {
  return (result.rows ?? []).slice(0, limit);
}
export function notebookContext(notebook: Notebook, beforeCellId: string): string {
  const blocks: string[] = [];
  for (const [index, cell] of notebook.cells.entries()) {
    if (cell.id === beforeCellId) break;
    const label = `[${cellLabel(index, cell.kind)}]`;
    if (cell.error) {
      blocks.push(`${label}\n${cell.source}\nLast run failed: ${cell.error}`);
      continue;
    }
    if (cell.kind === "sql") {
      const result = cell.result;
      const rows = result ? sqlResultTable(result, MAX_CONTEXT_ROWS) : [];
      const start = result?.offset ?? 0;
      const sources = result?.sources?.map(item => `${item.title} · v${item.revision} (${item.table})`) ?? [];
      const tables = result?.tables?.filter(table => !result.sources?.some(source => source.table === table));
      if (tables?.length) sources.push("Query tables: " + tables.join(", "));
      const sample = rows.length ? `rows ${start + 1}–${start + rows.length}` : "no rows on this page";
      blocks.push([
        label, "SQL:", cell.source, ...sources,
        result ? `Result: ${sample} of ${result.total_rows ?? result.rows?.length ?? 0}` : "Result: not run",
        result?.columns?.join(" | "), ...rows.map(row => row.map(v => v === null ? "NULL" : String(v)).join(" | ")),
      ].filter(Boolean).join("\n"));
    } else if (cell.kind === "markdown") {
      blocks.push(`${label}\nNote: ${cell.source}`);
    } else {
      blocks.push(`${label}\nQuestion: ${cell.source}\nAnswer: ${cell.result?.answer ?? "not run"}`);
    }
  }
  return blocks.join("\n\n");
}

export function askCellContext(notebook: Notebook, cell: NotebookCell) {
  const prior = notebookContext(notebook, cell.id);
  const entities = { notebook_id: notebook.id, revision: notebook.revision, cell_id: cell.id };
  const truncated = JSON.stringify(prior).length > 7000;
  let earlier = prior;
  while (JSON.stringify(earlier).length > 7000) earlier = earlier.slice(Math.ceil(earlier.length / 4));
  return {
    kind: "notebook_cell",
    summary: notebook.title.trim() || "Untitled notebook",
    entities: { ...entities, earlier_cells: earlier, truncated },
  };
}

export function sqlCellChart(result: NotebookCellResult): { series: ChartSeriesPayload[]; xLabels: string[] } | null {
  const columns = result.columns ?? [], rows = result.rows ?? [];
  if (!columns.length || rows.length < 2) return null;
  const meanAbs = (index: number) => {
    const values = rows.map(row => row[index]).filter(value => typeof value === "number") as number[];
    return values.length ? values.reduce((sum, value) => sum + Math.abs(value), 0) / values.length : 0;
  };
  const idish = (name: string) => /(^|_)(player_?id|team_?id|game_?id|person_?id|id)$/i.test(name.trim());
  const allNumeric = columns.map((name, i) => ({ name, i, numeric: !idish(name) && rows.some(row => typeof row[i] === "number") })).filter(col => col.numeric);
  if (!allNumeric.length) return null;
  const reference = meanAbs(allNumeric[0].i);
  const numeric = allNumeric.filter((col, index) => {
    if (index === 0) return true;
    const magnitude = meanAbs(col.i);
    if (!reference || !magnitude) return !reference && !magnitude;
    const ratio = magnitude / reference;
    return ratio >= 0.1 && ratio <= 10;
  }).slice(0, 4);
  if (!numeric.length) return null;
  const labelIndex = columns.findIndex((name, i) => !numeric.some(col => col.i === i) && rows.some(row => typeof row[i] === "string"));
  const xLabels = rows.slice(0, 40).map((row, i) => labelIndex >= 0 && typeof row[labelIndex] === "string" ? String(row[labelIndex]) : `Row ${i + 1}`);
  const series: ChartSeriesPayload[] = numeric.map((col, i) => ({ name: col.name, values: rows.slice(0, 40).map(row => typeof row[col.i] === "number" ? row[col.i] as number : null), ...(i ? { tone: "muted" as const } : {}) }));
  return { series, xLabels };
}

export function cellArtifact(notebook: Notebook, cell: NotebookCell, index: number): DimeArtifact | null {
  if (cell.error) return null;
  if (cell.kind === "sql" && cell.result?.columns) {
    const evidence = attribution([cell], "sql_rerun", cell.ran_at, cell.source);
    const artifact: TableArtifactPayload = {
      kind: "table",
      title: `${notebook.title} · ${cellLabel(index, "sql")}`,
      columns: cell.result.columns.map(name => ({ key: name, label: name, numeric: cell.result?.rows?.some(row => typeof row[cell.result!.columns!.indexOf(name)] === "number") || undefined })),
      rows: (cell.result.rows ?? []).map(row => row.map(v => v === null ? "" : typeof v === "boolean" ? String(v) : v)),
      ...evidence,
      footnote: evidence.source,
    };
    return artifact;
  }
  if (cell.kind === "ask" && cell.result?.answer) {
    const artifact: MemoArtifactPayload = {
      kind: "memo",
      title: `${notebook.title} · ${cellLabel(index, "ask")}`,
      text: `Q: ${cell.source}\n\n${cell.result.answer}`,
      ...attribution([cell], "analyst", cell.ran_at),
    };
    return artifact;
  }
  return null;
}
export function notebookArtifact(notebook: Notebook): DimeArtifact {
  const artifact: MemoArtifactPayload = {
    kind: "memo",
    title: `${notebook.title} (notebook)`,
    text: notebookMarkdown(notebook),
    ...attribution(notebook.cells, "notebook", notebook.updated_at),
  };
  return artifact;
}

const day = (iso?: string) => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "never";
export function notebookMarkdown(notebook: Notebook): string {
  const lines: string[] = [`# ${notebook.title}`, "", `Notebook · ${notebook.cells.length} ${notebook.cells.length === 1 ? "cell" : "cells"} · updated ${day(notebook.updated_at)}`, ""];
  notebook.cells.forEach((cell, index) => {
    lines.push(`## ${cellLabel(index, cell.kind)}`, "");
    if (cell.dashboard) lines.push(`On dashboard · ${cell.dashboard.title}`, "");
    const snapshot = cell.kind === "sql" ? portableSql(cell.source, cell.result?.sources, cell.error) : undefined;
    const error = snapshot?.error ?? cell.error;
    if (error && cell.result) lines.push(`**Last run failed. Showing the previous result.** ${error}`, "");
    if (cell.kind === "sql") {
      const result = cell.result;
      lines.push("```sql", snapshot?.query ?? cell.source, "```", "");
      if (result?.columns) {
        lines.push(markdownRow(result.columns), `| ${result.columns.map(() => "---").join(" | ")} |`);
        for (const row of sqlResultTable(result, 20)) lines.push(markdownRow(row.map(v => v === null ? "-" : String(v))));
        if ((result.rows ?? []).length > 20) lines.push("", `_${(result.rows ?? []).length - 20} more rows not shown._`);
        lines.push("", `${cellSources(cell).join(" · ")} · ran ${day(cell.ran_at)}${result.ms == null ? "" : ` · ${result.ms}ms`}${result.capped || result.bytes_capped ? " · truncated" : ""}`);
      } else {
        lines.push(`Not run${error ? `: ${error}` : "."}`);
      }
    } else if (cell.kind === "markdown") {
      lines.push(portableNote(cell.source), "");
    } else {
      lines.push(`**Question:** ${cell.source}`, "");
      if (cell.result?.answer) lines.push(cell.result.answer, "", `Source: Dime answer · ran ${day(cell.ran_at)}`);
      else lines.push(`Not run${error ? `: ${error}` : "."}`);
    }
    lines.push("");
  });
  return lines.join("\n");
}
