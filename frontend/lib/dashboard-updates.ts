import type { SqlSource } from "./api";
import type { SourceSummary } from "./integrations";
import { queryCell, type WaitNotice } from "./notebook-query";
import type { DashboardPin, Notebook, NotebookCell } from "./notebooks";

export type Tile = NotebookCell & { dashboard: DashboardPin };

type SourceChange = { from: SqlSource; to: SourceSummary };
export type UpdatePlan = { cell: NotebookCell; changes: SourceChange[] };
export type TilePreview = UpdatePlan & { next: NotebookCell };

export function sourceChangeLabel({ from, to }: SourceChange) {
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
  if (/\$(?:\w*)\$|\/\*|\bE'/i.test(cell.source))
    throw new Error("This query uses complex SQL quoting. Update its source version in the notebook.");
  return cell.source.replace(/--[^\n\r]*|'(?:''|[^'])*'|"(?:""|[^"])*"|[\p{L}\p{N}_$]+/gu, token => {
    const quoted = token.startsWith('"');
    const next = pinned.get((quoted ? token.slice(1, -1) : token).toLowerCase());
    return next ? quoted ? `"${next}"` : next : token;
  });
}

export async function previewUpdates(plan: UpdatePlan[], signal: AbortSignal, onWait?: WaitNotice) {
  const previews: TilePreview[] = [];
  for (const item of plan) {
    signal.throwIfAborted();
    const next = { ...item.cell, source: nextQuery(item) };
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
  return { ...book, cells: book.cells.map(cell => updates.get(cell.id)?.next ?? cell) };
}

export function sameResults({ cell, next }: TilePreview) {
  const values = ({ result }: NotebookCell) => [result?.columns, result?.rows, result?.total_rows, result?.capped, result?.bytes_capped];
  return JSON.stringify(values(cell)) === JSON.stringify(values(next));
}
