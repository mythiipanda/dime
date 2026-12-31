import type { DimeArtifact, DimeProvenance, TradeVerdictArtifactPayload, TradeVerdictPlayerSalaryPayload } from "./dime-stream";
import { sharedDate } from "./shared-date";
import { formatHistogramAdaptive, histogramEdgeDecimalPlaces } from "./histogram-format";
import { exactMoney } from "./money";
import { isTradeExceptions, sharedTradeVerdict, tradePayrollAfter, tradePickLabel } from "./trade-terms";
import type { TradeConstructionSeed } from "./workbench-navigation";
import { markdownLiteral, portableSql } from "./notebook-snapshot";

export interface ExportBlock {
  heading: string;
  meta?: string[];
  lines?: string[];
  table?: { columns: string[]; rows: string[][] };
  query?: string;
  metric?: string;
  bars?: { column: number; domain: readonly [number, number]; values: (number | null)[] };
  wide?: boolean;
  literal?: boolean;
}

export interface ExportDocument {
  title: string;
  subtitle: string;
  generated: string;
  dashboard?: boolean;
  blocks: ExportBlock[];
}

export const day = sharedDate;
export const num = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "-";

export function provenanceLines(provenance: DimeProvenance | undefined): string[] {
  if (!provenance) return [];
  const capability = provenance.capability === "sql_rerun" ? "SQL query" : provenance.capability;
  const parts = [capability, provenance.dataset, provenance.season, provenance.as_of ?? provenance.asOf].filter((part): part is string => typeof part === "string" && part.length > 0);
  const lines: string[] = [];
  if (parts.length) lines.push(`Source: ${parts.join(" · ")}`);
  for (const source of provenance.liveSources ?? []) lines.push(`Source: ${source}`);
  if (typeof provenance.sql === "string") lines.push(`SQL: ${portableSql(provenance.sql).query}`);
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

export function tradeConstructionLines(legs: TradeConstructionSeed["legs"], tpes: unknown): string[] {
  const lines = legs.map((leg, index) => {
    const names = Array.isArray(leg.players) ? leg.players.join(", ") : leg.players;
    const assets = [names, ...(leg.picks ?? []).map(tradePickLabel)].filter(Boolean).join(" · ");
    return `${index + 1}. ${leg.from} sends ${assets || "no assets"}${leg.to ? ` to ${leg.to}` : ""}`;
  });
  if (isTradeExceptions(tpes)) for (const tpe of tpes) {
    const terms = [tpe.kind, tpe.origin_year, tpe.exactness].filter(Boolean).join(" · ");
    lines.push(`${tpe.team} uses a ${exactMoney(tpe.amount)} trade exception${terms ? ` (${terms})` : ""}`);
  }
  return lines;
}

function verdictLines(artifact: TradeVerdictArtifactPayload): string[] {
  const lines = [sharedTradeVerdict(artifact), ...(artifact.issues ?? [])];
  const cap = artifact.capLines;
  if (cap) {
    const source = [cap.season, cap.source, cap.projected ? "projected" : undefined].filter(Boolean).join(" · ");
    lines.push(`Salary cap ${exactMoney(cap.cap)} · tax ${exactMoney(cap.tax)} · first apron ${exactMoney(cap.apron1)} · second apron ${exactMoney(cap.apron2)}${source ? ` (${source})` : ""}`);
  }
  const margin = artifact.decisiveMargin;
  if (margin) lines.push(`${margin.team} · ${margin.rule} · margin ${exactMoney(margin.margin)}`);
  const players = (names: string[], details?: TradeVerdictPlayerSalaryPayload[]) => names.map(name => {
    const detail = details?.find(row => row.player === name);
    return detail ? `${name} (${exactMoney(detail.salary)})` : name;
  });
  for (const team of artifact.teams) {
    const outgoing = [...players(team.playersOut, team.playersOutDetail), ...(team.picksOut ?? []).map(tradePickLabel)];
    const incoming = [...players(team.playersIn, team.playersInDetail), ...(team.picksIn ?? []).map(tradePickLabel)];
    if (outgoing.length || team.outgoing !== undefined) lines.push(`${team.team} sends ${outgoing.join(", ") || "no players"} · ${exactMoney(team.outgoing)}`);
    if (incoming.length || team.incoming !== undefined) lines.push(`${team.team} receives ${incoming.join(", ") || "no players"} · ${exactMoney(team.incoming)}`);
    if (team.payrollBefore !== undefined || team.payrollAfter !== undefined)
      lines.push(`${team.team} payroll ${exactMoney(team.payrollBefore)} → ${tradePayrollAfter(team)}`);
    for (const line of team.hardCapLines ?? []) {
      const room = line.room === null ? `at most ${exactMoney(line.room_upper_bound)}` : exactMoney(line.room);
      lines.push(`${team.team} · ${line.apron} hard cap ${exactMoney(line.amount)} · room ${room}`);
    }
    if (team.matchRule) lines.push(`${team.team} · ${team.matchRule}`);
  }
  if (artifact.construction) lines.push(...tradeConstructionLines(artifact.construction.legs, artifact.construction.tpes));
  for (const check of artifact.checks ?? []) lines.push([check.rule, check.note].filter(Boolean).join(" · "));
  return lines;
}

export function artifactBlocks(artifact: DimeArtifact): ExportBlock[] {
  if (artifact.kind === "trade_verdict" || artifact.kind === "cap_summary") {
    const lines = artifact.kind === "trade_verdict" ? verdictLines(artifact) : [
      `${artifact.team} payroll ${exactMoney(artifact.payrollBefore)} → ${exactMoney(artifact.payrollAfter)}`,
      ...(artifact.capRoom !== undefined ? [`Cap room ${exactMoney(artifact.capRoom)}`] : []),
      ...(artifact.steps ?? []).map(step => [step.detail, step.delta !== undefined ? exactMoney(step.delta) : null, step.payroll !== undefined ? `payroll ${exactMoney(step.payroll)}` : null].filter(Boolean).join(" · ")),
      ...(artifact.issues ?? []),
      ...(artifact.restrictions ?? []).map(item => `${item.threshold} · ${item.rule}`),
    ];
    const season = artifact.construction?.season ?? (artifact.kind === "cap_summary" ? artifact.season : artifact.capLines?.season);
    lines.push(`Source: ${[artifact.evaluationTool, artifact.sourceRef, season].filter(Boolean).join(" · ")}`);
    return [{ heading: artifact.title, lines }];
  }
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

function markdownRow(values: string[]) {
  const escaped = values.map(value => value.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(/\r?\n/g, "<br>"));
  return `| ${escaped.join(" | ")} |`;
}

export function exportDocumentMarkdown(report: ExportDocument): string {
  const out = [`# ${report.title}`, "", `*${report.subtitle} · exported ${day(report.generated)}*`, ""];
  for (const block of report.blocks) {
    const format = (value: string) => block.literal ? markdownLiteral(value) : value;
    out.push(`## ${format(block.heading)}`, "");
    if (block.meta?.length) out.push(`*${format(block.meta.join(" · "))}*`, "");
    if (block.table) {
      out.push(markdownRow(block.table.columns), `| ${block.table.columns.map(() => "---").join(" | ")} |`);
      for (const row of block.table.rows) out.push(markdownRow(row));
      out.push("");
    }
    if (block.query) {
      const fence = "`".repeat(Math.max(3, ...(block.query.match(/`+/g) ?? []).map(s => s.length + 1)));
      out.push(fence + "sql", block.query, fence, "");
    }
    for (const line of block.lines ?? []) out.push(line.includes("\n") ? format(line) : `- ${format(line)}`);
    if (block.lines?.length) out.push("");
  }
  return out.join("\n");
}

function tableHtml(table: NonNullable<ExportBlock["table"]>, bars: ExportBlock["bars"]) {
  const header = table.columns.map(column => `<th scope="col">${escapeHtml(column)}</th>`).join("");
  const rows = table.rows.map((row, i) => {
    const cells = row.map((text, j) => {
      const amount = bars?.values[i];
      const value = escapeHtml(text);
      if (!bars || j !== bars.column || amount == null) return `<td>${value}</td>`;
      const [low, high] = bars.domain;
      const start = (Math.min(0, amount) - low) * 100 / (high - low);
      const width = Math.abs(amount) * 100 / (high - low);
      return `<td class="amount"><span style="left:${start}%;width:${width}%"></span>${value}</td>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  });
  return `<div class="records"><table><thead><tr>${header}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

export function exportDocumentHtml(report: ExportDocument): string {
  const parts = report.blocks.map(block => {
    const meta = block.meta?.length ? `<p class="meta">${block.meta.map(escapeHtml).join(" · ")}</p>` : "";
    const metric = block.metric ? `<strong>${escapeHtml(block.metric)}</strong>` : "";
    const table = block.table ? tableHtml(block.table, block.bars) : "";
    const query = block.query ? `<details><summary>Query</summary><pre>${escapeHtml(block.query)}</pre></details>` : "";
    const lines = (block.lines ?? []).map(line => `<p>${escapeHtml(line)}</p>`).join("");
    return `<section${block.wide ? ' class="wide"' : ""}><h2>${escapeHtml(block.heading)}</h2>${metric}${table}${lines}${meta}${query}</section>`;
  }).join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(report.title)}</title><style>
:root{--meta:.8125rem;--ui:.875rem;--section:1.125rem;--title:1.875rem;--metric:2rem;--card:1rem;--control:.5rem}
*{box-sizing:border-box}
body{max-width:1080px;margin:48px auto;padding:0 24px;color:#191919;background:#fafafa;font:var(--ui)/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
header{margin-bottom:24px}h1,h2,p{margin:0}h1{font-size:var(--title);letter-spacing:-.035em}
header p,.meta,summary{color:#606060;font-size:var(--meta)}header p{margin-top:4px}
main{display:grid;gap:16px}section{min-width:0;padding:24px;border:1px solid #e4e4e4;border-radius:var(--card);background:white}
h2{font-size:var(--section);letter-spacing:-.015em}strong{display:block;font-size:var(--metric);margin-top:8px;letter-spacing:-.04em}
section p{margin-top:12px;white-space:pre-wrap}details{margin-top:12px}summary{cursor:pointer;width:fit-content}
pre{white-space:pre-wrap;background:#f6f6f6;padding:12px;font-size:var(--meta);border-radius:var(--control);overflow-wrap:anywhere}
.records{overflow-x:auto;margin-top:12px}table{border-collapse:collapse;width:100%;font-size:var(--meta)}
th,td{border-bottom:1px solid #eee;padding:8px;text-align:left;min-width:6em}th{color:#555;font-weight:500}
.amount{position:relative;text-align:right;isolation:isolate}.amount span{position:absolute;top:4px;bottom:4px;z-index:-1;background:#d9ecff}
@media(min-width:840px){.dashboard{grid-template-columns:1fr 1fr}.wide,.dashboard section:only-child{grid-column:1/-1}}
@media(max-width:600px){body{padding:0 12px;margin:24px auto}section{padding:16px}h1{font-size:1.5rem}}
@media print{body{margin:0;padding:0;background:white;font-size:10pt}main{display:block}section{margin:0 0 16px;padding:0;border:none}h2{break-after:avoid}.records{overflow:visible}table{table-layout:fixed;font-size:9pt}tr{break-inside:avoid}th,td{padding:4px;min-width:0}details{display:none}@page{margin:16mm}}
</style></head><body><header><h1>${escapeHtml(report.title)}</h1><p>${escapeHtml(report.subtitle)} · exported ${escapeHtml(day(report.generated))}</p></header>
<main${report.dashboard ? ' class="dashboard"' : ""}>${parts}</main></body></html>`;
}
