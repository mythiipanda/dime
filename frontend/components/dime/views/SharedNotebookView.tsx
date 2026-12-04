import type { SharedNotebookObject } from "@/lib/shared";
import { AnswerMarkdown } from "@/components/ds/AnswerMarkdown";
import { SharedFrame } from "./SharedScenarioView";

function sharedDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function cellValue(value: string | number | boolean | null): string {
  return value === null ? "NULL" : String(value);
}

export function SharedNotebookView({ object, token }: { object: SharedNotebookObject; token: string }) {
  return (
    <SharedFrame label="shared notebook" fork={{ readToken: token, kind: "notebook", payload: object.payload as unknown as Record<string, unknown> }}>
      <div className="mt-6">
        <h1 className="text-title font-bold tracking-tight text-ink">{object.title}</h1>
        <p className="mt-1 text-ui text-ink-3">{object.payload.cells.length} cells · shared {sharedDate(object.updated_at)}</p>
      </div>
      <div className="mt-6 space-y-5">
        {object.payload.cells.length === 0 && <p className="rounded-[var(--radius-control)] border border-line bg-surface p-4 text-ui text-ink-2">This notebook does not have any cells.</p>}
        {object.payload.cells.map((cell, index) => (
          <section key={cell.id} className="overflow-hidden rounded-[var(--radius-panel)] bg-surface">
            <div className="bg-inset px-3 py-2 text-meta font-bold text-ink-2">Cell {index + 1} · {cell.kind === "sql" ? "SQL" : cell.kind === "markdown" ? "Note" : "Ask"}</div>
            <div className="grid gap-4 p-4">
              {cell.kind === "sql" ? (
                <pre className="overflow-x-auto rounded-[var(--radius-control)] bg-inset p-3 text-meta leading-6 text-ink">{cell.source}</pre>
              ) : cell.kind === "markdown" ? null : (
                <p className="text-ui font-bold text-ink">{cell.source}</p>
              )}
              {cell.kind === "markdown" && <div className="text-body leading-7 text-ink"><AnswerMarkdown>{cell.source}</AnswerMarkdown></div>}
              {cell.error && <p className="rounded-[var(--radius-control)] border border-red bg-red-tint px-3 py-2 text-meta text-red">{cell.error}</p>}
              {cell.kind === "ask" && cell.result?.answer && <p className="whitespace-pre-wrap text-body leading-7 text-ink">{cell.result.answer}</p>}
              {cell.kind === "sql" && cell.result?.columns && (
                <div className="overflow-x-auto rounded-[var(--radius-control)] bg-inset">
                  <div className="bg-inset px-3 py-2 text-meta text-ink-2">
                    {cell.result.rows?.length ? `Showing ${cell.result.rows.length} stored rows${typeof cell.result.total_rows === "number" ? ` of ${cell.result.total_rows}` : ""}` : "0 rows returned"}
                    {cell.result.capped ? " · truncated" : ""}
                  </div>
                  {(cell.result.rows?.length ?? 0) > 0 ? (
                    <table className="w-full text-left text-meta">
                      <thead><tr>{cell.result.columns.map(column => <th key={column} className="bg-surface px-3 py-2 font-bold text-ink-2">{column}</th>)}</tr></thead>
                      <tbody>{cell.result.rows?.map((row, rowIndex) => <tr key={rowIndex}>{row.map((value, columnIndex) => <td key={columnIndex} className={`px-3 py-2 text-ink-2 ${typeof value === "number" ? "text-right tabular-nums" : ""}`}>{cellValue(value)}</td>)}</tr>)}</tbody>
                    </table>
                  ) : <p className="px-3 py-4 text-ui text-ink-2">The query returned no rows.</p>}
                </div>
              )}
              {cell.kind !== "markdown" && !cell.result && !cell.error && <p className="text-meta text-ink-3">This cell had not run when the notebook was shared.</p>}
            </div>
          </section>
        ))}
      </div>
    </SharedFrame>
  );
}
