import type { SourceSnapshot, SourceSummary } from "./integrations";
import { queryCell, type WaitNotice } from "./notebook-query";
import { MAX_CELL_SOURCE, type DashboardPin, type NotebookCell } from "./notebooks";
import { selectedProjectId } from "./project-selection";
import { pinnedSourceTable } from "./sql-completions";

export function spreadsheet(source: SourceSummary) {
  return source.columns.length > 1 && ["csv", "tsv", "xlsx", "sheets", "drive"].includes(source.kind);
}

export function columnKey(name: string) {
  return name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function identifierColumn(name: string) {
  return /(^| )(id|identifier|key|uuid|code)( |$)/.test(columnKey(name));
}

export function nameColumn(columns: string[]) {
  const names = ["player", "player name", "full name", "name", "athlete", "athlete name"];
  for (const label of names) {
    const match = columns.find(column => columnKey(column) === label);
    if (match) return match;
  }
  return "";
}

export function quoted(name: string) {
  return '"' + name.replaceAll('"', '""') + '"';
}

export function literal(value: string | number) {
  return typeof value === "number" ? String(value) : "'" + value.replaceAll("'", "''") + "'";
}

export function versionedTable(source: SourceSummary) {
  const name = pinnedSourceTable(source);
  if (!name) throw new Error("Select a saved source version.");
  return name;
}

export function analysisQuery(title: string, display: DashboardPin["display"], source: string, options: Partial<DashboardPin> = {}): NotebookCell {
  if (source.length > MAX_CELL_SOURCE) throw new Error("The selection is too long to save. Narrow it and try again.");
  if (source.includes(";")) throw new Error("Rename columns or labels containing a semicolon before saving this query.");
  return { id: crypto.randomUUID(), kind: "sql", source, dashboard: { title: title.slice(0, 120), display, ...options } };
}

export async function evaluateAnalysis(snapshot: SourceSnapshot, cells: NotebookCell[], signal: AbortSignal, onWait?: WaitNotice) {
  const checkProject = () => {
    signal.throwIfAborted();
    if (selectedProjectId() !== snapshot.project_id) throw new Error("The project changed. Open the source in its original project.");
  };
  const table = versionedTable(snapshot);
  const evaluated: NotebookCell[] = [];
  for (const cell of cells) {
    checkProject();
    if (cell.kind !== "sql") {
      evaluated.push(cell);
      continue;
    }
    const patch = await queryCell(cell, 0, signal, onWait);
    checkProject();
    if (patch.error) throw new Error(patch.error);
    const source = patch.result?.sources?.find(item => item.table === table);
    if (!source || source.id !== snapshot.id || source.revision !== snapshot.revision || source.project_id !== snapshot.project_id)
      throw new Error("The query didn’t return the selected source version. Reopen your spreadsheet and try again.");
    evaluated.push({ ...cell, ...patch });
  }
  checkProject();
  return evaluated;
}
