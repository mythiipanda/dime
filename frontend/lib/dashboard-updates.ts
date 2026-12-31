import type { SqlSource } from "./api";
import { getSource, type SourceSummary } from "./integrations";
import { payrollCells } from "./payroll-notebook";
import { researchCells } from "./source-research";
import { mapSqlIdentifiers } from "./sql-identifiers";
import { queryCell, type WaitNotice } from "./notebook-query";
import type { DashboardPin, Notebook, NotebookCell } from "./notebooks";

export type Tile = NotebookCell & { dashboard: DashboardPin };

type SourceChange = { from: SqlSource; to: SourceSummary };
export type UpdatePlan = { cell: NotebookCell; changes: SourceChange[] };
export type TilePreview = UpdatePlan & { next: NotebookCell };

export function sourceChangeLabel({ from, to }: { from: SqlSource; to: Pick<SourceSummary, "revision" | "title"> }) {
  const renamed = from.title !== to.title ? to.title + " · " : "";
  return `${from.title} · v${from.revision} → ${renamed}v${to.revision}`;
}

export function affectedTiles(cells: NotebookCell[], sources: SourceSummary[]): UpdatePlan[] {
  const latest = new Map(sources.map(source => [source.id, source]));
  return cells.flatMap(cell => {
    if (cell.kind !== "sql") return [];
    const saved = cell.result?.sources ?? [];
    const changes = saved.flatMap(from => {
      // Comparisons intentionally pin their baselines. Only advance a floating alias.
      if (from.table !== `src_${from.id}` && saved.some(other => other !== from && other.id === from.id)) return [];
      const to = latest.get(from.id);
      return to && to.project_id === from.project_id && to.revision > from.revision ? [{ from, to }] : [];
    });
    return changes.length ? [{ cell, changes }] : [];
  });
}

export function linkedUpdates(selected: UpdatePlan[], available: UpdatePlan[]) {
  const groups = new Set(selected.map(item => item.cell.analysis?.group).filter(Boolean));
  if (!groups.size) return selected;
  return available.filter(item => selected.includes(item) || groups.has(item.cell.analysis?.group));
}

export function sourceVersionsMatch(cell: NotebookCell, { sources = [], tables }: NotebookCell["result"] = {}, changes: SourceChange[] = []) {
  const saved = cell.result?.sources ?? [];
  const known = cell.result?.tables;
  if (!saved.length && !known) return true;
  const expected = (name: string) => {
    const change = changes.find(item => item.from.table === name);
    return change && name !== `src_${change.from.id}` ? `src_${change.from.id}_v${change.to.revision}` : name;
  };
  if (known && (!tables || tables.length !== known.length || !known.every(name => tables.includes(expected(name))))) return false;
  return sources.length === saved.length && saved.every(from => {
    const revision = changes.find(item => item.from.table === from.table)?.to.revision ?? from.revision;
    const table = expected(from.table);
    return sources.some(row => row.id === from.id && row.project_id === from.project_id && row.table === table && row.revision === revision);
  });
}

function nextQuery({ cell, changes }: UpdatePlan) {
  const pinned = new Map<string, string>();
  for (const { from, to } of changes) {
    if (from.table === `src_${from.id}`) continue;
    if (cell.result?.sources?.filter(other => other.id === from.id).length !== 1)
      throw new Error("This query compares versions of one source. Choose the versions in the notebook.");
    if (from.table !== `src_${from.id}_v${from.revision}` || !Number.isSafeInteger(to.revision))
      throw new Error("Check the source table in the notebook and run the query again.");
    pinned.set(from.table, `src_${from.id}_v${to.revision}`);
  }
  if (!pinned.size) return cell.source;
  return mapSqlIdentifiers(cell.source, name => pinned.get(name));
}

export class AnalysisUpdateError extends Error {
  constructor(message: string, readonly source: SourceSummary) { super(message); }
}

async function analysisReplacements(plan: UpdatePlan[], signal: AbortSignal) {
  const groups = new Map<string, NotebookCell[]>();
  const replacements = new Map<NotebookCell, NotebookCell>();
  for (const { cell, changes } of plan) {
    const link = cell.analysis;
    if (!link) continue;
    signal.throwIfAborted();
    const { to } = changes[0];
    let queries = groups.get(link.group);
    if (!queries) {
      const source = await getSource(to.id, to.revision, signal);
      signal.throwIfAborted();
      if (source.id !== to.id || source.revision !== to.revision || source.project_id !== to.project_id)
        throw new Error("The spreadsheet changed during review. Open the latest version and try again.");
      try {
        queries = link.kind === "payroll" ? payrollCells(source, link) : researchCells(source, link.view, link.selected);
      } catch (error) {
        throw new AnalysisUpdateError(error instanceof Error ? error.message : "Check the updated spreadsheet.", to);
      }
      groups.set(link.group, queries);
    }
    const query = queries.find(item => item.analysis?.output === link.output);
    if (!query) throw new Error("Reopen the saved analysis to check which rows to include.");
    if (link.kind === "research" && query.analysis?.kind === "research" && query.analysis.unit !== link.unit)
      throw new AnalysisUpdateError(`The units for “${link.view.metric}” changed. Check the column and save a new analysis.`, to);
    const next = { ...cell, source: query.source };
    if (link.output === "largest" && cell.dashboard?.value_column && query.dashboard?.value_column)
      next.dashboard = { ...cell.dashboard, value_column: query.dashboard.value_column };
    replacements.set(cell, next);
  }
  return replacements;
}

export async function previewUpdates(plan: UpdatePlan[], signal: AbortSignal, onWait?: WaitNotice) {
  const replacements = await analysisReplacements(plan, signal);
  const previews: TilePreview[] = [];
  for (const item of plan) {
    signal.throwIfAborted();
    const next = replacements.get(item.cell) ?? { ...item.cell, source: nextQuery(item) };
    const patch = await queryCell(next, item.cell.result?.offset ?? 0, signal, onWait);
    signal.throwIfAborted();
    if (patch.error) throw new Error(`“${item.cell.dashboard?.title || "Query"}” couldn’t run. ${patch.error}`);
    if (!sourceVersionsMatch(item.cell, patch.result, item.changes))
      throw new Error("The source versions changed while the preview was running. Check for updates and try again.");
    previews.push({ ...item, next: { ...next, ...patch } });
  }
  return previews;
}

export function applyUpdates(book: Notebook, previews: TilePreview[]): Notebook {
  const updates = new Map(previews.map(preview => [preview.cell.id, preview]));
  if (previews.some(({ cell }) => !book.cells.includes(cell))) return book;
  const groups = new Set(previews.map(item => item.cell.analysis?.group).filter(Boolean));
  const sources = previews.flatMap(item => item.changes.map(change => change.to));
  if (groups.size && affectedTiles(book.cells, sources).some(({ cell }) =>
    groups.has(cell.analysis?.group) && !updates.has(cell.id))) return book;
  return { ...book, cells: book.cells.map(cell => updates.get(cell.id)?.next ?? cell) };
}

export function sameResults({ cell, next }: Pick<TilePreview, "cell" | "next">) {
  const values = ({ result }: NotebookCell) =>
    [result?.columns, result?.rows, result?.offset ?? 0, result?.total_rows, !!result?.capped, !!result?.bytes_capped];
  return JSON.stringify(values(cell)) === JSON.stringify(values(next));
}
