import type { DimeArtifact } from "./dime-stream";
import { artifactBlocks, day, exportDocumentHtml, exportDocumentMarkdown, num, provenanceLines, type ExportBlock, type ExportDocument } from "./export-document";
import { applyPinRerun, cardRequeries, updatePin, type Board, type BoardCell, type BoardMetric, type PinRequery } from "./boards";

export type { ExportBlock as ReportBlock, ExportDocument as BoardReport } from "./export-document";

function cellText(cell: BoardCell | undefined): string {
  if (!cell) return "-";
  return cell.value == null ? "-" : String(cell.value);
}

function citationLines(board: Board, metrics: BoardMetric[]): string[] {
  const lines: string[] = [];
  board.columns.forEach((column, index) => {
    const label = metrics.find(metric => metric.id === column.metric_id)?.label ?? column.metric_id;
    const cell = board.rows.map(row => board.cells[row.player_id]?.[column.metric_id]).find((item): item is BoardCell => !!item?.citation);
    if (!cell) return;
    const citation = cell.citation;
    lines.push(`[${index + 1}] ${label}: ${citation.table}.${citation.column} · ${citation.season} · ${citation.sql}${citation.params?.length ? ` (${citation.params.join(", ")})` : ""}`);
  });
  return lines;
}

export function buildBoardReport(board: Board, metrics: BoardMetric[]): ExportDocument {
  const blocks: ExportBlock[] = [];
  if (board.rows.length && board.columns.length) {
    blocks.push({
      heading: "Players",
      table: {
        columns: ["Player", "Team", ...board.columns.map(column => metrics.find(metric => metric.id === column.metric_id)?.label ?? column.metric_id)],
        rows: board.rows.map(row => [row.name, row.team || "-", ...board.columns.map(column => cellText(board.cells[row.player_id]?.[column.metric_id]))]),
      },
      lines: citationLines(board, metrics),
    });
  }
  for (const pin of board.pins ?? []) {
    const meta = [`${(pin.artifact as { kind: string }).kind.replace(/_/g, " ")}`, `pinned ${day(pin.pinned_at)}`, ...(pin.refreshed_at ? [`data refreshed ${day(pin.refreshed_at)}`] : ["data as pinned"])];
    const sections = artifactBlocks(pin.artifact);
    const [first, ...rest] = sections;
    blocks.push({ heading: pin.artifact.title, meta, table: first?.table, lines: [...(first?.heading === pin.artifact.title ? (first.lines ?? []) : first?.heading ? [first.heading, ...(first.lines ?? [])] : (first?.lines ?? [])), ...provenanceLines(pin.artifact.provenance)] });
    for (const extra of rest) blocks.push({ heading: `${pin.artifact.title} · ${extra.heading}`, table: extra.table, lines: extra.lines });
  }
  return { title: board.title, subtitle: `Player board · ${board.season}`, generated: new Date().toISOString(), blocks };
}

export const boardReportMarkdown = exportDocumentMarkdown;
export const boardReportHtml = exportDocumentHtml;

export async function refreshBoardPins(board: Board, rerun: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>): Promise<{ board: Board; ran: number; failed: string[] }> {
  let next = board;
  let ran = 0;
  const failed: string[] = [];
  for (const pin of board.pins ?? []) {
    const queries: PinRequery[] = cardRequeries(pin.artifact);
    if (!queries.length) continue;
    try {
      const rows = new Map<PinRequery["key"], Record<string, unknown> | undefined>();
      for (const query of queries) rows.set(query.key, (await rerun(query.sql)).rows[query.row]);
      next = updatePin(next, pin.id, applyPinRerun(pin.artifact, rows));
      ran += 1;
    } catch {
      failed.push(pin.artifact.title);
    }
  }
  return { board: next, ran, failed };
}
