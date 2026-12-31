import { artifactBlocks, day, exportDocumentHtml, exportDocumentMarkdown, provenanceLines, type ExportBlock, type ExportDocument } from "./export-document";
import { applyPinRerun, cardRequeries, updatePin, type Board, type BoardCell, type BoardMetric, type BoardPin, type PinRequery } from "./boards";
import { tradeLegs } from "../components/dime/views/trades/hydrate";
import type { ScenarioSnapshot } from "../components/dime/views/trades/trade-types";
import { asResolvedArtifacts } from "./stream/artifacts";
import { pinBlocks } from "./report-export";
import type { SharedReportSection } from "./shared";
import { isTradeExceptions } from "./trade-terms";

export type { ExportBlock as ReportBlock, ExportDocument as BoardReport } from "./export-document";

type FrozenPin = Extract<SharedReportSection, { kind: "pin" }>;

export function captureBoardPin(pin: BoardPin): FrozenPin | null {
  const raw = pin.artifact as unknown as Record<string, unknown>;
  const capture = (kind: string, payload: Record<string, unknown>): FrozenPin => ({
    kind: "pin", object_id: pin.id,
    captured: {
      object_id: pin.id, kind, title: pin.artifact.title.slice(0, 300), payload,
      captured_at: pin.refreshed_at ?? pin.pinned_at,
    },
  });
  if (raw.kind === "trade_scenario") {
    const { teams, packages, season, verdict } = raw as unknown as ScenarioSnapshot;
    if (!Array.isArray(teams) || !Array.isArray(packages) || !season) return null;
    return capture("trade_scenario", {
      season, legs: tradeLegs(teams, packages), verdict, issues: raw.issues,
      ...(isTradeExceptions(raw.tpes) ? { tpes: raw.tpes } : {}),
      provenance: raw.provenance,
    });
  }
  if (raw.kind === "cap_scenario" && Array.isArray(raw.moves)) {
    const { team, season, moves, pay_after } = raw;
    return capture("cap_scenario", { team, season, moves, pay_after });
  }
  const provenance = pin.artifact.provenance;
  const artifact = {
    ...pin.artifact,
    ...(provenance ? { provenance: {
      ...provenance, as_of: provenance.as_of ?? provenance.asOf,
      warehouse_id: provenance.warehouseId,
      live_sources: [...(provenance.liveSources ?? []), ...(provenance.liveSourceIds ?? [])],
    } } : {}),
  };
  const resolved = asResolvedArtifacts([artifact])[0];
  if (!resolved || resolved.kind === "report_link" || resolved.kind === "notebook_link") return null;
  return capture("artifact_ref", { artifact, evidence: [] });
}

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
    const kind = (pin.artifact as { kind: string }).kind;
    const meta = [kind.replace(/_/g, " "), `pinned ${day(pin.pinned_at)}`, ...(pin.refreshed_at ? [`data refreshed ${day(pin.refreshed_at)}`] : ["data as pinned"])];
    const scenario = kind === "trade_scenario" || kind === "cap_scenario" ? captureBoardPin(pin) : null;
    const sections = scenario ? pinBlocks(scenario) : artifactBlocks(pin.artifact);
    const [first, ...rest] = sections;
    blocks.push({ heading: pin.artifact.title, meta, table: first?.table, lines: [
      ...(first?.heading && first.heading !== pin.artifact.title ? [first.heading] : []),
      ...(first?.lines ?? []),
      ...(scenario ? [] : provenanceLines(pin.artifact.provenance)),
    ] });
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
