import { cellSources, type DashboardPin, type Notebook, type NotebookCell, type NotebookCellResult } from "./notebooks";
import { noteSnapshot, portableNote, portableSql } from "./notebook-snapshot";
import { type ExportBlock, type ExportDocument } from "./export-document";
import { rowsCsv } from "./csv";

export { cellSources, rowsCsv };
export { downloadText } from "./download";

function noteTitle(text: string) {
  return text.trim().split("\n", 1)[0].replace(/^#+\s*/, "").trim().slice(0, 120);
}

export function pinDefaults(cell: NotebookCell, index: number): DashboardPin {
  const subject = cell.kind === "sql"
    ? cell.result?.sources?.[0]?.title ?? cell.result?.columns?.join(", ")
    : noteTitle(cell.kind === "markdown" ? noteSnapshot(cell.source).text : cell.source);
  return { title: (subject?.trim() || `${cell.kind === "sql" ? "Query" : "Cell"} ${index + 1}`).slice(0, 120), display: "auto" };
}

export function isPartialResult(result?: NotebookCellResult) {
  return !!(result?.offset || result?.capped || result?.bytes_capped ||
    (result?.total_rows ?? 0) > (result?.rows?.length ?? 0));
}

export function emptyResultMessage(result?: NotebookCellResult) {
  if (result?.offset && result.offset >= (result.total_rows ?? 0)) return "No more rows on this page.";
  if (result?.capped || result?.bytes_capped) return "No rows fit within the size limit. Try selecting fewer columns.";
  if (result?.total_rows) return "No rows were saved. Run the query again.";
  return "This query returned no rows.";
}

export function dashboardData(cell: NotebookCell) {
  const result = cell.result;
  const columns = result?.columns ?? [];
  const rows = result?.rows ?? [];
  const pin = cell.dashboard;
  const numeric = columns.filter((_, col) =>
    rows.some(row => typeof row[col] === "number") && rows.every(row => row[col] == null || typeof row[col] === "number"));
  const value = pin?.value_column ?? numeric[0];
  const label = pin?.label_column ?? columns.find(name => name !== value && !numeric.includes(name)) ?? columns.find(name => name !== value);
  const canBar = label !== undefined && numeric.includes(value) && columns.includes(label) && label !== value;
  const canMetric = rows.length === 1 && numeric.includes(value) && !isPartialResult(result);
  let display = pin?.display ?? "auto";
  if (display === "auto") {
    if (columns.length === 1 && canMetric) display = "metric";
    else if (columns.length === 2 && numeric.length === 1 && canBar && rows.length > 1 && rows.length <= 12) display = "bar";
    else display = "table";
  }
  const valid = display === "bar" ? canBar : display === "metric" ? canMetric : true;
  const series = rows.map(row => {
    const amount = row[columns.indexOf(value)];
    return { name: String(row[columns.indexOf(label ?? "")] ?? "—"), value: typeof amount === "number" ? amount : null };
  });
  const amounts = series.flatMap(row => row.value === null ? [] : [row.value]);
  const low = Math.min(0, ...amounts);
  const high = Math.max(0, ...amounts);
  const domain: readonly [number, number] = [low, low === high ? 1 : high];
  return { columns, rows, display, value, label, numeric, canBar, canMetric, series, domain, valid };
}

export function shownRows(cell: NotebookCell) {
  const result = cell.result;
  const count = result?.rows?.length ?? 0;
  if (!result || cell.kind !== "sql" || !count) return "";
  const start = result.offset ?? 0;
  const end = start + count;
  if (result.total_rows && result.total_rows > count)
    return `Rows ${start + 1}–${end} of ${result.total_rows.toLocaleString()}`;
  if (result.capped || result.bytes_capped || start) return `Showing rows ${start + 1}–${end}`;
  return `${count} ${count === 1 ? "row" : "rows"}`;
}

// Keep cents in amounts expressed in millions and significant digits in very small rates.
const snapshotNumber = new Intl.NumberFormat("en-US", {
  useGrouping: false, maximumFractionDigits: 8, maximumSignificantDigits: 12, roundingPriority: "morePrecision",
});

export function metricText(name: string, value: number | null, precision: "compact" | "exact" = "compact") {
  if (value == null) return "—";
  if (name === "USD millions") {
    if (precision === "exact" || Math.abs(value) < 1) {
      const cents = Math.round(Math.abs(value) * 100_000_000);
      const dollars = cents === 0 ? 0 : Math.sign(value) * cents / 100;
      return dollars.toLocaleString("en-US", {
        style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2, maximumFractionDigits: 2,
      });
    }
    return value.toLocaleString("en-US", { style: "currency", currency: "USD" }) + "M";
  }
  if (value && Math.abs(value) < 0.000001) return snapshotNumber.format(value);
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function exportBlock(cell: NotebookCell, index: number): ExportBlock {
  if (cell.kind === "markdown") {
    const { text, origin, literal } = noteSnapshot(cell.source);
    const saved = cell.dashboard?.title;
    const heading = saved && !(literal && saved === noteTitle(cell.source))
      ? portableNote(saved) : noteTitle(text) || `Cell ${index + 1}`;
    const title = text.match(/^#+\s+(.+)(?:\r?\n|$)/);
    const body = title?.[1].trim() === heading ? text.slice(title[0].length).trimStart() : text;
    return { heading, lines: [body], meta: origin ? [origin] : undefined, wide: cell.dashboard?.wide, literal };
  }
  const heading = portableNote(cell.dashboard?.title ?? pinDefaults(cell, index).title);
  const meta = [...cellSources(cell), shownRows(cell), cell.ran_at ? `Run ${cell.ran_at}` : ""].filter(Boolean);
  const snapshot = cell.kind === "sql" ? portableSql(cell.source, cell.result?.sources, cell.error) : undefined;
  const error = snapshot?.error ?? cell.error;
  const lines = [];
  if (error) lines.push(`Refresh failed. ${error}${cell.result ? " Showing the previous result." : ""}`);
  if (cell.kind === "ask") return { heading, meta, lines: [...lines, cell.source, cell.result?.answer || "No saved answer"] };
  const { columns, rows, display, value, series, domain, valid } = dashboardData(cell);
  const visual: Pick<ExportBlock, "metric" | "bars"> = {};
  if (cell.dashboard && valid && display === "metric") visual.metric = metricText(value, series[0].value);
  if (cell.dashboard && valid && display === "bar")
    visual.bars = { column: columns.indexOf(value), domain, values: series.map(point => point.value) };
  if (!columns.length) lines.push("No saved result");
  else if (!rows.length) lines.push(emptyResultMessage(cell.result));
  const table = columns.length ? { columns, rows: rows.map(row => row.map(value =>
    typeof value === "number" && !Number.isInteger(value) ? snapshotNumber.format(value) : String(value ?? "—"))) } : undefined;
  return { heading, meta, lines, query: snapshot?.query, wide: cell.dashboard?.wide, ...visual, table };
}

export function notebookDocument(book: Notebook, dashboard: boolean, generated = new Date().toISOString()): ExportDocument {
  return {
    title: book.title.trim() || "Untitled notebook",
    subtitle: `Dime ${dashboard ? "dashboard" : "notebook"}${book.revision ? ` · Version ${book.revision}` : ""}`,
    generated,
    dashboard,
    blocks: book.cells.flatMap((cell, index) => !dashboard || cell.dashboard ? [exportBlock(cell, index)] : []),
  };
}

export function cellCsv(cell: NotebookCell) {
  const { columns, rows } = dashboardData(cell);
  return rowsCsv(columns, rows);
}
