import type { DimeArtifact, DimeProvenance } from "./dime-stream";
import { sharedDate } from "./shared-date";
import { formatHistogramAdaptive, histogramEdgeDecimalPlaces } from "./histogram-format";

export interface ExportBlock {
  heading: string;
  meta?: string[];
  lines?: string[];
  table?: { columns: string[]; rows: string[][] };
}

export interface ExportDocument {
  title: string;
  subtitle: string;
  generated: string;
  blocks: ExportBlock[];
}

export const day = sharedDate;
export const num = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "-";

export function provenanceLines(provenance: DimeProvenance | undefined): string[] {
  if (!provenance) return [];
  const parts = [provenance.capability, (provenance as { dataset?: string }).dataset, provenance.season, provenance.as_of].filter((part): part is string => typeof part === "string" && part.length > 0);
  const lines: string[] = [];
  if (parts.length) lines.push(`Source: ${parts.join(" · ")}`);
  if (typeof provenance.sql === "string") lines.push(`SQL: ${provenance.sql}`);
  return lines;
}

interface CardSection { label: string; metrics?: { column: string; label: string; value: number | null; unit?: string }[]; fields?: { column: string; label: string; value: string | null }[]; provenance?: DimeProvenance }

function cardBlocks(artifact: DimeArtifact & { playerName?: string; teamName?: string; metrics?: { label: string; value: number | null; unit?: string }[]; sections?: CardSection[] }): ExportBlock[] {
  const blocks: ExportBlock[] = [];
  const metrics = artifact.metrics ?? [];
  if (metrics.length) blocks.push({ heading: artifact.playerName ?? artifact.teamName ?? artifact.title, lines: metrics.map(metric => `${metric.label}: ${num(metric.value)}${metric.unit ? ` ${metric.unit}` : ""}`) });
  for (const section of artifact.sections ?? []) {
    const lines = [
      ...(section.fields ?? []).map(field => `${field.label}: ${field.value ?? "-"}`),
      ...(section.metrics ?? []).map(metric => `${metric.label}: ${num(metric.value)}${metric.unit ? ` ${metric.unit}` : ""}`),
      ...provenanceLines(section.provenance),
    ];
    blocks.push({ heading: section.label, lines });
  }
  return blocks;
}

export function artifactBlocks(artifact: DimeArtifact): ExportBlock[] {
  if (artifact.kind === "memo") return [{ heading: artifact.title, lines: [artifact.text] }];
  if (artifact.kind === "table") return [{ heading: artifact.title, table: { columns: artifact.columns.map(column => column.label), rows: artifact.rows.map(row => row.map(cell => String(cell))) } }];
  if (artifact.kind === "compare") return [{ heading: artifact.title, table: { columns: ["", artifact.aName, artifact.bName], rows: artifact.rows.map(row => [row.label, num(row.a), num(row.b)]) } }];
  if (artifact.kind === "chart") {
    const lines = artifact.series.map(series => `${series.name}: ${series.values.map(num).join(", ")}${artifact.unit ? ` ${artifact.unit}` : ""}`);
    if (artifact.footnote) lines.push(artifact.footnote);
    return [{ heading: artifact.title, lines }];
  }
  if (artifact.kind === "histogram") {
    const places = histogramEdgeDecimalPlaces(artifact.bins);
    const edge = (value: number) => formatHistogramAdaptive(value, places);
    const rows = artifact.bins.map(bin => [edge(bin.start), edge(bin.end), bin.count === null ? "-" : num(bin.count)]);
    const lines = artifact.footnote ? [artifact.footnote] : [];
    if (artifact.unit) lines.unshift(`Horizontal axis unit: ${artifact.unit}`);
    const unitSuffix = artifact.unit ? ` (${artifact.unit})` : "";
    return [{ heading: artifact.title, table: { columns: [`Bin start${unitSuffix}`, `Bin end${unitSuffix}`, artifact.yLabel ?? "Count"], rows }, lines }];
  }
  if (artifact.kind === "scatter") {
    const lines = artifact.points.map(point => `${point.label}: ${num(point.x)} ${artifact.xLabel}, ${num(point.y)} ${artifact.yLabel}`);
    if (artifact.footnote) lines.push(artifact.footnote);
    return [{ heading: artifact.title, lines }];
  }
  if (artifact.kind === "shot_chart") {
    const lines = artifact.zones.map(zone => `${zone.label ?? `(${zone.x}, ${zone.y})`}: ${zone.att} attempts, ${num(zone.pct)}%${zone.makes !== undefined ? `, ${zone.makes} makes` : ""}${zone.delta !== undefined ? `, ${zone.delta > 0 ? "+" : ""}${num(zone.delta)} pts vs league` : ""}`);
    if (artifact.footnote) lines.push(artifact.footnote);
    return [{ heading: artifact.title, lines }];
  }
  if (artifact.kind === "timeline") {
    const lines = artifact.events.map(event => `${event.date}: ${event.label}${event.valueLabel ? `, ${event.valueLabel}` : event.value !== undefined ? `, ${num(event.value)}` : ""}${event.detail ? `, ${event.detail}` : ""}`);
    if (artifact.footnote) lines.push(artifact.footnote);
    return [{ heading: artifact.title, lines }];
  }
  return cardBlocks(artifact as DimeArtifact & { playerName?: string; teamName?: string; metrics?: { label: string; value: number | null; unit?: string }[]; sections?: CardSection[] });
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function exportDocumentMarkdown(report: ExportDocument): string {
  const out = [`# ${report.title}`, "", `*${report.subtitle} · exported ${day(report.generated)}*`, ""];
  for (const block of report.blocks) {
    out.push(`## ${block.heading}`, "");
    if (block.meta?.length) out.push(`*${block.meta.join(" · ")}*`, "");
    if (block.table) {
      out.push(`| ${block.table.columns.join(" | ")} |`, `| ${block.table.columns.map(() => "---").join(" | ")} |`);
      for (const row of block.table.rows) out.push(`| ${row.join(" | ")} |`);
      out.push("");
    }
    for (const line of block.lines ?? []) out.push(`- ${line}`);
    if (block.lines?.length) out.push("");
  }
  return out.join("\n");
}

export function exportDocumentHtml(report: ExportDocument): string {
  const parts = report.blocks.map(block => {
    const meta = block.meta?.length ? `<p class="meta">${block.meta.map(escapeHtml).join(" · ")}</p>` : "";
    const table = block.table ? `<table><thead><tr>${block.table.columns.map(column => `<th>${escapeHtml(column)}</th>`).join("")}</tr></thead><tbody>${block.table.rows.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "";
    const lines = block.lines?.length ? `<ul>${block.lines.map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : "";
    return `<section><h2>${escapeHtml(block.heading)}</h2>${meta}${table}${lines}</section>`;
  }).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(report.title)}</title><style>
body{font-family:ui-serif,Georgia,serif;max-width:820px;margin:40px auto;padding:0 24px;color:#1a1a1a;line-height:1.5}
h1{font-size:20pt;margin:0 0 4px}h2{font-size:12pt;margin:28px 0 6px;border-bottom:1px solid #ddd;padding-bottom:4px}
.sub,.meta{color:#666;font-size:9pt;font-style:italic}ul{margin:8px 0;padding-left:20px}li{font-size:9.5pt;margin:2px 0}
table{border-collapse:collapse;width:100%;margin:8px 0;font-size:9pt}th,td{border:1px solid #ddd;padding:5px 8px;text-align:left}th{background:#f5f5f5;font-weight:700}
@media print{body{margin:0}@page{margin:18mm}}
</style></head><body><h1>${escapeHtml(report.title)}</h1><p class="sub">${escapeHtml(report.subtitle)} · exported ${escapeHtml(day(report.generated))}</p>${parts}</body></html>`;
}
