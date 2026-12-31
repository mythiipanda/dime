import { type DashboardPin, type Notebook, type NotebookCell, type NotebookCellResult } from "./notebooks";
import { type ExportBlock, type ExportDocument } from "./export-document";
import { rowsCsv } from "./csv";

export { rowsCsv };

export function pinDefaults(cell: NotebookCell, index: number): DashboardPin {
  const subject = cell.kind === "sql"
    ? cell.result?.sources?.[0]?.title ?? cell.result?.columns?.join(", ")
    : cell.source.trim().split("\n")[0]?.replace(/^#+\s*/, "");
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

export function cellSources(cell: NotebookCell) {
  const origins = cell.result?.sources;
  if (origins?.length) return origins.map(source => `${source.title} · v${source.revision}`);
  if (cell.kind === "sql" && cell.result) return ["Dime warehouse"];
  return [];
}

export function metricText(name: string, value: number | null, precision: "compact" | "exact" = "compact") {
  if (value == null) return "—";
  if (name === "USD millions") {
    if (precision === "exact" || (value !== 0 && Math.abs(value) < .01))
      return (value * 1_000_000).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });
    return value.toLocaleString("en-US", { style: "currency", currency: "USD" }) + "M";
  }
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function exportBlock(cell: NotebookCell, index: number): ExportBlock {
  const heading = cell.dashboard?.title ?? pinDefaults(cell, index).title;
  const meta = [...cellSources(cell), shownRows(cell), cell.ran_at ? `Run ${cell.ran_at}` : ""].filter(Boolean);
  const lines = [];
  if (cell.error) lines.push(`Refresh failed. ${cell.error}`);
  if (cell.kind === "markdown") return { heading, lines: [cell.source], wide: cell.dashboard?.wide };
  if (cell.kind === "ask") return { heading, meta, lines: [...lines, cell.source, cell.result?.answer || "No saved answer"] };
  const { columns, rows, display, value, series, domain, valid } = dashboardData(cell);
  const visual: Pick<ExportBlock, "metric" | "bars"> = {};
  if (cell.dashboard && valid && display === "metric") visual.metric = metricText(value, series[0].value);
  if (cell.dashboard && valid && display === "bar")
    visual.bars = { column: columns.indexOf(value), domain, values: series.map(point => point.value) };
  if (!columns.length) lines.push("No saved result");
  else if (!rows.length) lines.push(emptyResultMessage(cell.result));
  return { heading, meta, lines, query: cell.source, wide: cell.dashboard?.wide, ...visual, ...(columns.length ? { table: { columns, rows: rows.map(row => row.map(value => String(value ?? "—"))) } } : {}) };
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

export function downloadText(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.replace(/[\/\\:*?"<>|\u0000-\u001f]/g, "_");
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
