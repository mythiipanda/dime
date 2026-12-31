import { rerunSql, SqlExecutionError } from "./api";
import { queryColumnIssue, type NotebookCell, type NotebookErrorKind } from "./notebooks";

export const PAGE_SIZE = 25;
export type CellPatch = Partial<Omit<NotebookCell, "id" | "kind">>;

function primitive(value: unknown) {
  if (value == null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return String(value);
  return JSON.stringify(value);
}

export type WaitNotice = (seconds: number) => void;

function waitForSlot(seconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timeout);
      reject(signal.reason);
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, seconds * 1000);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function queryCell(cell: NotebookCell, offset: number, signal: AbortSignal, onWait?: WaitNotice): Promise<CellPatch> {
  const sql = cell.source.trim();
  if (!sql) return { error: "Enter a SELECT query before running the cell.", error_kind: "validation" };
  try {
    const run = () => rerunSql(sql, { offset, limit: PAGE_SIZE }, signal);
    const out = await run().catch(async error => {
      if (!onWait || !(error instanceof SqlExecutionError) || !error.retryAfter || error.retryAfter > 60) throw error;
      onWait(error.retryAfter);
      try {
        await waitForSlot(error.retryAfter, signal);
      } finally {
        onWait(0);
      }
      return run();
    });
    const columns = out.columns ?? [];
    const issue = queryColumnIssue(columns);
    if (issue) return { error: issue, error_kind: "validation", error_line: undefined, error_column: undefined };
    const rows = (out.rows ?? []).map(row => columns.map(column => primitive(row[column])));
    return {
      result: { columns, rows, tables: out.tables, sources: out.sources, ms: out.ms, capped: out.capped, bytes_capped: out.bytes_capped, total_rows: out.total_rows, offset: out.offset, limit: out.limit },
      error: undefined, error_kind: undefined, error_line: undefined, error_column: undefined,
      ran_at: new Date().toISOString(),
    };
  } catch (error) {
    if (signal.aborted) return { error: "Query cancelled before results returned.", error_kind: "cancelled" };
    if (error instanceof SqlExecutionError) return {
      error: error.message, error_kind: error.kind as NotebookErrorKind, error_line: error.line, error_column: error.column,
    };
    return { error: error instanceof Error ? error.message : "Query failed.", error_kind: "execution" };
  }
}
