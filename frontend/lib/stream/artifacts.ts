import { mergeProvenance, parseProvenance, provenanceSource } from "./provenance";
import type {
  ChartArtifactPayload,
  ChartSeriesPayload,
  ChartTone,
  CompareArtifactPayload,
  DimeArtifact,
  DimeProvenance,
  HistogramArtifactPayload,
  HistogramBinPayload,
  MemoAnchor,
  MemoArtifactPayload,
  ReportLinkArtifactPayload,
  NotebookLinkArtifactPayload,
  TradeVerdictArtifactPayload,
  CapSummaryArtifactPayload,
  TradeVerdictCapLinesPayload,
  TradeVerdictDecisiveMarginPayload,
  TradeVerdictHardCapLinePayload,
  TradeVerdictPlayerSalaryPayload,
  TradeVerdictTeamPayload,
  MemoSectionPayload,
  PlayerCardArtifactPayload,
  PlayerCardSectionPayload,
  TeamCardArtifactPayload,
  ScatterArtifactPayload,
  ShotChartArtifactPayload,
  TimelineArtifactPayload,
  TableArtifactPayload,
} from "./types";

interface EvidenceRow {
  metric: string;
  subject: string;
  value: number | null;
  unit: string;
  provenance: DimeProvenance;
}

const VALID_CHART_TONES: ReadonlySet<ChartTone> = new Set([
  "ink",
  "muted",
  "accent",
  "good",
  "warn",
]);

function finiteNumber(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
}

function parseChartTone(raw: unknown): ChartTone | undefined {
  return typeof raw === "string" && VALID_CHART_TONES.has(raw as ChartTone)
    ? (raw as ChartTone)
    : undefined;
}

function parseChartSeries(raw: unknown): ChartSeriesPayload[] {
  const series: ChartSeriesPayload[] = [];
  for (const line of Array.isArray(raw) ? raw : []) {
    if (typeof line !== "object" || line === null) continue;
    const record = line as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name : "";
    const tone = parseChartTone(record.tone);
    const rollingAverageWindow = finiteNumber(record.rollingAverageWindow);
    const values = (Array.isArray(record.values) ? record.values : [])
      .map(value => finiteNumber(value) ?? null);
    const valueLabels = Array.isArray(record.valueLabels)
      ? record.valueLabels.map(value => {
          if (value === null) return null;
          if (typeof value === "string" && value) return value;
          const number = finiteNumber(value);
          return number !== undefined ? number : null;
        })
      : undefined;
    if (name && values.some(value => value !== null)) {
      series.push({
        name,
        values,
        ...(valueLabels && valueLabels.length === values.length ? { valueLabels } : {}),
        ...(tone ? { tone } : {}),
        ...(rollingAverageWindow !== undefined && Number.isInteger(rollingAverageWindow) && rollingAverageWindow >= 2 ? { rollingAverageWindow } : {}),
      });
    }
  }
  return series;
}

function resolveChart(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): ChartArtifactPayload | null {
  const series = parseChartSeries(entry.series);
  if (series.length === 0) return null;
  const unit = typeof entry.unit === "string" ? entry.unit : undefined;
  const xLabels = Array.isArray(entry.xLabels)
    ? entry.xLabels.map((lbl) => typeof lbl === "string" || finiteNumber(lbl) !== undefined ? String(lbl) : "")
    : undefined;
  const footnote =
    typeof entry.footnote === "string" && entry.footnote ? entry.footnote : undefined;
  const textField = (key: string) =>
    typeof entry[key] === "string" && entry[key] ? (entry[key] as string) : undefined;
  const marks = (Array.isArray(entry.marks) ? entry.marks : [])
    .map((raw) => {
      const m = raw as Record<string, unknown>;
      const value = finiteNumber(m?.value);
      const label = typeof m?.label === "string" ? m.label : "";
      return value !== undefined && label ? { value, label } : null;
    })
    .filter((m): m is { value: number; label: string } => m !== null);
  const annotations = (Array.isArray(entry.annotations) ? entry.annotations : [])
    .map((raw) => {
      const a = raw as Record<string, unknown>;
      const index = finiteNumber(a?.index);
      const text = typeof a?.text === "string" ? a.text : "";
      return index !== undefined && Number.isInteger(index) && index >= 0 && text
        ? { index, text }
        : null;
    })
    .filter((a): a is { index: number; text: string } => a !== null);
  const variant = entry.variant === "bar" ? "bar" : entry.variant === "line" ? "line" : entry.variant === "percentile" ? "percentile" : undefined;
  if (variant === "percentile") {
    const profile = series[0];
    if (
      series.length !== 1 ||
      !xLabels?.length ||
      xLabels.length !== profile.values.length ||
      !profile.valueLabels ||
      profile.values.some(value => value !== null && (value < 0 || value > 100)) ||
      marks.some(mark => mark.value < 0 || mark.value > 100)
    ) return null;
  }
  return {
    kind: "chart",
    title,
    series,
    source: provenanceSource(provenance),
    provenance,
    footnote,
    ...(unit !== undefined ? { unit } : {}),
    ...(xLabels && xLabels.length > 0 ? { xLabels } : {}),
    ...(textField("subtitle") ? { subtitle: textField("subtitle") } : {}),
    ...(textField("xLabel") ? { xLabel: textField("xLabel") } : {}),
    ...(textField("yLabel") ? { yLabel: textField("yLabel") } : {}),
    ...(variant ? { variant } : {}),
    ...(marks.length ? { marks } : {}),
    ...(annotations.length ? { annotations } : {}),
    ...(entry.labelValues === true ? { labelValues: true } : {}),
  };
}

function parseHistogramBins(raw: unknown): HistogramBinPayload[] | null {
  const bins: HistogramBinPayload[] = [];
  for (const line of Array.isArray(raw) ? raw : []) {
    if (typeof line !== "object" || line === null) return null;
    const bin = line as Record<string, unknown>;
    const start = finiteNumber(bin.start);
    const end = finiteNumber(bin.end);
    const count = bin.count === null ? null : finiteNumber(bin.count);
    if (start === undefined || end === undefined || end <= start || count === undefined || count !== null && (!Number.isInteger(count) || count < 0)) return null;
    bins.push({ start, end, count });
  }
  if (bins.length < 2 || !bins.some(bin => typeof bin.count === "number" && bin.count > 0)) return null;
  bins.sort((a, b) => a.start - b.start || a.end - b.end);
  const width = bins[0].end - bins[0].start;
  const scale = Math.max(1, Math.abs(bins[0].start), Math.abs(bins[bins.length - 1].end));
  const tolerance = Math.max(scale * Number.EPSILON * 16, width * 1e-9);
  for (let index = 0; index < bins.length; index += 1) {
    if (Math.abs((bins[index].end - bins[index].start) - width) > tolerance) return null;
    if (index > 0 && Math.abs(bins[index - 1].end - bins[index].start) > tolerance) return null;
  }
  return bins;
}

function resolveHistogram(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): HistogramArtifactPayload | null {
  const bins = parseHistogramBins(entry.bins);
  if (!bins) return null;
  const textField = (key: string) =>
    typeof entry[key] === "string" && entry[key] ? (entry[key] as string) : undefined;
  return {
    kind: "histogram",
    title,
    bins,
    source: provenanceSource(provenance),
    provenance,
    ...(textField("subtitle") ? { subtitle: textField("subtitle") } : {}),
    ...(textField("unit") ? { unit: textField("unit") } : {}),
    ...(textField("xLabel") ? { xLabel: textField("xLabel") } : {}),
    ...(textField("yLabel") ? { yLabel: textField("yLabel") } : {}),
    ...(textField("footnote") ? { footnote: textField("footnote") } : {}),
  };
}

function parseShotZone(
  line: unknown,
): { x: number; y: number; att: number; pct: number; label?: string; zone?: string; league_pct?: number; makes?: number; delta?: number } | null {
  if (typeof line !== "object" || line === null) return null;
  const z = line as Record<string, unknown>;
  const x = finiteNumber(z.x);
  const y = finiteNumber(z.y);
  const att = finiteNumber(z.att);
  const pct = finiteNumber(z.pct);
  if (x === undefined || y === undefined || att === undefined || pct === undefined) {
    return null;
  }
  const parsed: { x: number; y: number; att: number; pct: number; label?: string; zone?: string; league_pct?: number; makes?: number; delta?: number } = { x, y, att, pct };
  if (typeof z.label === "string" && z.label) parsed.label = z.label;
  if (typeof z.zone === "string" && z.zone) parsed.zone = z.zone;
  const leaguePct = finiteNumber(z.league_pct);
  if (leaguePct !== undefined) parsed.league_pct = leaguePct;
  const makes = finiteNumber(z.makes);
  if (makes !== undefined) parsed.makes = makes;
  const delta = finiteNumber(z.delta) ?? finiteNumber(z.delta_pp);
  if (delta !== undefined) parsed.delta = delta;
  return parsed;
}

function resolveShotChart(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): ShotChartArtifactPayload {
  const zones: { x: number; y: number; att: number; pct: number; label?: string; zone?: string; league_pct?: number; makes?: number; delta?: number }[] = [];
  for (const line of Array.isArray(entry.zones) ? entry.zones : []) {
    const parsed = parseShotZone(line);
    if (parsed) zones.push(parsed);
  }
  return {
    kind: "shot_chart",
    title,
    zones,
    source: provenanceSource(provenance),
    provenance,
    footnote:
      typeof entry.footnote === "string" && entry.footnote ? entry.footnote : undefined,
  };
}

function parseTableColumns(
  raw: unknown,
): { key: string; label: string; numeric?: boolean; sparkline?: boolean }[] {
  const columns: { key: string; label: string; numeric?: boolean; sparkline?: boolean }[] = [];
  for (const col of Array.isArray(raw) ? raw : []) {
    if (typeof col !== "object" || col === null) continue;
    const c = col as Record<string, unknown>;
    const key = typeof c.key === "string" ? c.key : "";
    if (!key) continue;
    const label = typeof c.label === "string" ? c.label : key;
    const numeric = typeof c.numeric === "boolean" ? c.numeric : undefined;
    const sparkline = typeof c.sparkline === "boolean" ? c.sparkline : undefined;
    columns.push({ key, label, ...(numeric !== undefined ? { numeric } : {}), ...(sparkline !== undefined ? { sparkline } : {}) });
  }
  return columns;
}

function tableCell(val: unknown, sparkline?: boolean): string | number | number[] {
  if (sparkline && Array.isArray(val)) {
    const points = val.map((item) => finiteNumber(item)).filter((item): item is number => item !== undefined);
    if (points.length >= 2) return points;
    return "";
  }
  return finiteNumber(val) !== undefined ? (val as number) : String(val ?? "");
}

function parseTableRows(
  raw: unknown,
  columns: { key: string; label: string; numeric?: boolean; sparkline?: boolean }[],
): (string | number | number[])[][] {
  const rows: (string | number | number[])[][] = [];
  for (const row of Array.isArray(raw) ? raw : []) {
    if (Array.isArray(row)) {
      rows.push(row.map((cell, i) => tableCell(cell, columns[i]?.sparkline)));
    } else if (typeof row === "object" && row !== null) {
      const r = row as Record<string, unknown>;
      rows.push(columns.map((col) => tableCell(r[col.key], col.sparkline)));
    }
  }
  return rows;
}

function resolveTable(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): TableArtifactPayload | null {
  const columns = parseTableColumns(entry.columns);
  const rows = parseTableRows(entry.rows, columns);
  if (columns.length === 0 || rows.length === 0) return null;
  const footnote =
    typeof entry.footnote === "string" && entry.footnote ? entry.footnote : undefined;
  return {
    kind: "table",
    title,
    columns,
    rows,
    source: provenanceSource(provenance),
    provenance,
    ...(footnote ? { footnote } : {}),
  };
}

function resolveCompare(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): CompareArtifactPayload | null {
  const aName = typeof entry.aName === "string" ? entry.aName : "Player A";
  const bName = typeof entry.bName === "string" ? entry.bName : "Player B";
  const rows: { label: string; a: number; b: number }[] = [];
  for (const line of Array.isArray(entry.rows) ? entry.rows : []) {
    if (typeof line !== "object" || line === null) continue;
    const r = line as Record<string, unknown>;
    const label = typeof r.label === "string" ? r.label : "";
    if (!label) continue;
    rows.push({
      label,
      a: finiteNumber(r.a) ?? 0,
      b: finiteNumber(r.b) ?? 0,
    });
  }
  if (rows.length === 0) return null;
  return {
    kind: "compare",
    title,
    aName,
    bName,
    rows,
    source: provenanceSource(provenance),
    provenance,
  };
}

function parseScatterPoint(
  line: unknown,
): { label: string; x: number; y: number; highlight?: boolean; labelFew?: boolean } | null {
  if (typeof line !== "object" || line === null) return null;
  const p = line as Record<string, unknown>;
  const label = typeof p.label === "string" ? p.label : "";
  const x = finiteNumber(p.x);
  const y = finiteNumber(p.y);
  if (!label || x === undefined || y === undefined) return null;
  const highlight = typeof p.highlight === "boolean" ? p.highlight : undefined;
  const labelFew = typeof p.labelFew === "boolean" ? p.labelFew : undefined;
  return {
    label,
    x,
    y,
    ...(highlight !== undefined ? { highlight } : {}),
    ...(labelFew !== undefined ? { labelFew } : {}),
  };
}

function resolveScatter(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): ScatterArtifactPayload | null {
  const xLabel = typeof entry.xLabel === "string" ? entry.xLabel : "";
  const yLabel = typeof entry.yLabel === "string" ? entry.yLabel : "";
  const xMid = finiteNumber(entry.xMid);
  const yMid = finiteNumber(entry.yMid);
  const footnote =
    typeof entry.footnote === "string" && entry.footnote ? entry.footnote : undefined;
  const points: { label: string; x: number; y: number; highlight?: boolean; labelFew?: boolean }[] = [];
  for (const line of Array.isArray(entry.points) ? entry.points : []) {
    const parsed = parseScatterPoint(line);
    if (parsed) points.push(parsed);
  }
  if (points.length === 0) return null;
  return {
    kind: "scatter",
    title,
    xLabel,
    yLabel,
    points,
    ...(xMid !== undefined ? { xMid } : {}),
    ...(yMid !== undefined ? { yMid } : {}),
    ...(footnote ? { footnote } : {}),
    source: provenanceSource(provenance),
    provenance,
  };
}

function parseTimelineEvent(line: unknown) {
  if (typeof line !== "object" || line === null) return null;
  const event = line as Record<string, unknown>;
  const date = typeof event.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(event.date) ? event.date : "";
  const label = typeof event.label === "string" ? event.label : "";
  if (!date || !label) return null;
  const value = finiteNumber(event.value);
  return {
    date,
    label,
    ...(value !== undefined ? { value } : {}),
    ...(typeof event.valueLabel === "string" && event.valueLabel ? { valueLabel: event.valueLabel } : {}),
    ...(typeof event.detail === "string" && event.detail ? { detail: event.detail } : {}),
    ...(event.highlight === true ? { highlight: true } : {}),
  };
}

function resolveTimeline(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): TimelineArtifactPayload | null {
  const events = (Array.isArray(entry.events) ? entry.events : [])
    .map(parseTimelineEvent)
    .filter((event): event is NonNullable<ReturnType<typeof parseTimelineEvent>> => event !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (events.length === 0) return null;
  const textField = (key: string) =>
    typeof entry[key] === "string" && entry[key] ? (entry[key] as string) : undefined;
  return {
    kind: "timeline",
    title,
    events,
    ...(textField("xLabel") ? { xLabel: textField("xLabel") } : {}),
    ...(textField("yLabel") ? { yLabel: textField("yLabel") } : {}),
    ...(textField("footnote") ? { footnote: textField("footnote") } : {}),
    source: provenanceSource(provenance),
    provenance,
  };
}

type ArtifactResolver = (
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
) => DimeArtifact | null;

type CardMetric = { column: string; label: string; value: number | null; unit?: string };

function parseCardMetric(raw: unknown): CardMetric | null {
  if (!raw || typeof raw !== "object") return null;
  const metric = raw as Record<string, unknown>;
  if (typeof metric.column !== "string" || !metric.column || typeof metric.label !== "string" || !metric.label ||
      (metric.value !== null && finiteNumber(metric.value) === undefined)) return null;
  return { column: metric.column, label: metric.label, value: metric.value as number | null,
    ...(typeof metric.unit === "string" ? { unit: metric.unit } : {}) };
}

function parseCardSections(raw: unknown): PlayerCardSectionPayload[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 6) return null;
  const sections: PlayerCardSectionPayload[] = [];
  for (const rawSection of raw) {
    if (!rawSection || typeof rawSection !== "object") return null;
    const section = rawSection as Record<string, unknown>;
    if (typeof section.label !== "string" || !section.label ||
        typeof section.sourceRef !== "string" || !section.sourceRef ||
        typeof section.sourceRow !== "number" || !Number.isInteger(section.sourceRow) || section.sourceRow < 0 ||
        (section.metrics === undefined && section.fields === undefined)) return null;
    const resolved: PlayerCardSectionPayload = { label: section.label, sourceRef: section.sourceRef, sourceRow: section.sourceRow };
    if (section.metrics !== undefined) {
      if (!Array.isArray(section.metrics) || section.metrics.length === 0 || section.metrics.length > 6) return null;
      resolved.metrics = [];
      for (const rawMetric of section.metrics) {
        const metric = parseCardMetric(rawMetric);
        if (!metric) return null;
        resolved.metrics.push(metric);
      }
    }
    if (section.fields !== undefined) {
      if (!Array.isArray(section.fields) || section.fields.length === 0 || section.fields.length > 6) return null;
      resolved.fields = [];
      for (const rawField of section.fields) {
        if (!rawField || typeof rawField !== "object") return null;
        const item = rawField as Record<string, unknown>;
        if (typeof item.column !== "string" || !item.column || typeof item.label !== "string" || !item.label ||
            (item.value !== null && typeof item.value !== "string")) return null;
        resolved.fields.push({ column: item.column, label: item.label, value: item.value as string | null });
      }
    }
    if (typeof section.provenance === "object" && section.provenance !== null)
      resolved.provenance = parseProvenance(section.provenance);
    sections.push(resolved);
  }
  return sections;
}

function resolvePlayerCard(entry: Record<string, unknown>, title: string, provenance: DimeProvenance | undefined): PlayerCardArtifactPayload | null {
  if (typeof entry.playerName !== "string" || !entry.playerName.trim() ||
      typeof entry.sourceRef !== "string" || !entry.sourceRef ||
      typeof entry.sourceRow !== "number" || !Number.isInteger(entry.sourceRow) || entry.sourceRow < 0 ||
      typeof entry.nameColumn !== "string" || !entry.nameColumn ||
      !Array.isArray(entry.metrics) || entry.metrics.length === 0 || entry.metrics.length > 6) return null;
  const metrics: CardMetric[] = [];
  for (const raw of entry.metrics) {
    const metric = parseCardMetric(raw);
    if (!metric) return null;
    metrics.push(metric);
  }
  const sections = parseCardSections(entry.sections);
  if (sections === null) return null;
  return { kind: "player_card", title, playerName: entry.playerName,
    ...(typeof entry.team === "string" ? { team: entry.team } : {}),
    sourceRef: entry.sourceRef, sourceRow: entry.sourceRow, nameColumn: entry.nameColumn,
    ...(typeof entry.teamColumn === "string" ? { teamColumn: entry.teamColumn } : {}),
    metrics, ...(sections ? { sections } : {}),
    source: provenanceSource(provenance), provenance };
}

function resolveTeamCard(entry: Record<string, unknown>, title: string, provenance: DimeProvenance | undefined): TeamCardArtifactPayload | null {
  if (typeof entry.teamName !== "string" || !entry.teamName.trim() ||
      typeof entry.sourceRef !== "string" || !entry.sourceRef ||
      typeof entry.sourceRow !== "number" || !Number.isInteger(entry.sourceRow) || entry.sourceRow < 0 ||
      typeof entry.nameColumn !== "string" || !entry.nameColumn ||
      !Array.isArray(entry.metrics) || entry.metrics.length === 0 || entry.metrics.length > 6) return null;
  const metrics: CardMetric[] = [];
  for (const raw of entry.metrics) {
    const metric = parseCardMetric(raw);
    if (!metric) return null;
    metrics.push(metric);
  }
  const sections = parseCardSections(entry.sections);
  if (sections === null) return null;
  return { kind: "team_card", title, teamName: entry.teamName,
    sourceRef: entry.sourceRef, sourceRow: entry.sourceRow, nameColumn: entry.nameColumn,
    metrics, ...(sections ? { sections } : {}),
    source: provenanceSource(provenance), provenance };
}

function resolveMemo(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): MemoArtifactPayload | null {
  const allowedTopLevel = new Set(["kind", "title", "subtitle", "sections", "footnote", "provenance", "source", "sources", "text"]);
  if (Object.keys(entry).some(key => !allowedTopLevel.has(key))) return null;
  if (!Array.isArray(entry.sections) || entry.sections.length === 0) return null;
  const sections: MemoSectionPayload[] = [];
  for (const line of entry.sections) {
    if (typeof line !== "object" || line === null || Array.isArray(line)) return null;
    const s = line as Record<string, unknown>;
    if (Object.keys(s).some(key => !["heading", "body", "anchors"].includes(key))) return null;
    const heading = typeof s.heading === "string" ? s.heading : "";
    const body = typeof s.body === "string" ? s.body : "";
    if (!heading || !body) return null;
    const anchors: MemoAnchor[] = [];
    if (s.anchors !== undefined) {
      if (!Array.isArray(s.anchors) || s.anchors.length === 0) return null;
      for (const raw of s.anchors) {
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
        const a = raw as Record<string, unknown>;
        if (Object.keys(a).some(key => !["ref", "row", "columns"].includes(key))) return null;
        const ref = typeof a.ref === "string" ? a.ref : "";
        const row = finiteNumber(a.row);
        const columns = Array.isArray(a.columns) ? a.columns : [];
        if (!ref || row === undefined || !Number.isInteger(row) || row < 0 || columns.length === 0 || columns.some(c => typeof c !== "string" || c === "")) return null;
        anchors.push({ ref, row, columns: columns as string[] });
      }
    }
    sections.push({ heading, body, ...(anchors.length > 0 ? { anchors } : {}) });
  }
  const subtitle = typeof entry.subtitle === "string" && entry.subtitle ? entry.subtitle : undefined;
  const footnote = typeof entry.footnote === "string" && entry.footnote ? entry.footnote : undefined;
  return {
    kind: "memo",
    title,
    text: sections.map(s => `${s.heading}\n${s.body}`).join("\n\n"),
    sections,
    source: provenanceSource(provenance),
    provenance,
    ...(subtitle ? { subtitle } : {}),
    ...(footnote ? { footnote } : {}),
  };
}


function parseExactStringList(raw: unknown): string[] | null | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some(item => typeof item !== "string" || item === "")) return null;
  return raw as string[];
}

function parsePlayerSalaryRows(raw: unknown): TradeVerdictPlayerSalaryPayload[] | null | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return null;
  const rows: TradeVerdictPlayerSalaryPayload[] = [];
  for (const rawRow of raw) {
    if (!rawRow || typeof rawRow !== "object") return null;
    const entry = rawRow as Record<string, unknown>;
    const salary = finiteNumber(entry.salary);
    if (typeof entry.player !== "string" || !entry.player || salary === undefined) return null;
    const row: TradeVerdictPlayerSalaryPayload = { player: entry.player, salary };
    for (const key of ["baseSalary", "tradeKickerAmount"] as const) {
      if (entry[key] === undefined) continue;
      const value = finiteNumber(entry[key]);
      if (value === undefined) return null;
      row[key] = value;
    }
    rows.push(row);
  }
  return rows;
}

function parseHardCapLines(raw: unknown): TradeVerdictHardCapLinePayload[] | null | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return null;
  const lines: TradeVerdictHardCapLinePayload[] = [];
  for (const rawLine of raw) {
    if (!rawLine || typeof rawLine !== "object") return null;
    const entry = rawLine as Record<string, unknown>;
    const amount = finiteNumber(entry.amount);
    const room = finiteNumber(entry.room);
    if (typeof entry.apron !== "string" || !entry.apron || amount === undefined || room === undefined || typeof entry.violated !== "boolean") return null;
    const causes = parseExactStringList(entry.causes);
    if (causes === null) return null;
    lines.push({ apron: entry.apron, amount, room, violated: entry.violated, ...(causes?.length ? { causes } : {}) });
  }
  return lines;
}

function parseVerdictCapLines(raw: unknown): TradeVerdictCapLinesPayload | null | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const cap = finiteNumber(entry.cap);
  const tax = finiteNumber(entry.tax);
  const apron1 = finiteNumber(entry.apron1);
  const apron2 = finiteNumber(entry.apron2);
  if (cap === undefined || tax === undefined || apron1 === undefined || apron2 === undefined) return null;
  if (entry.source !== undefined && typeof entry.source !== "string") return null;
  if (entry.season !== undefined && typeof entry.season !== "string") return null;
  if (entry.projected !== undefined && typeof entry.projected !== "boolean") return null;
  return {
    cap, tax, apron1, apron2,
    ...(typeof entry.source === "string" && entry.source ? { source: entry.source } : {}),
    ...(typeof entry.season === "string" && entry.season ? { season: entry.season } : {}),
    ...(typeof entry.projected === "boolean" ? { projected: entry.projected } : {}),
  };
}

function parseDecisiveMargin(raw: unknown): TradeVerdictDecisiveMarginPayload | null | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const margin = finiteNumber(entry.margin);
  if (typeof entry.team !== "string" || !entry.team || typeof entry.rule !== "string" || !entry.rule || margin === undefined) return null;
  const out: TradeVerdictDecisiveMarginPayload = { team: entry.team, rule: entry.rule, margin };
  for (const key of ["incoming", "allowedIncoming", "payrollAfter", "line"] as const) {
    if (entry[key] === undefined) continue;
    const value = finiteNumber(entry[key]);
    if (value === undefined) return null;
    out[key] = value;
  }
  const causes = parseExactStringList(entry.causes);
  if (causes === null) return null;
  if (causes?.length) out.causes = causes;
  return out;
}

function parseVerdictTeam(raw: unknown): TradeVerdictTeamPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  if (typeof entry.team !== "string" || !entry.team) return null;
  if (!Array.isArray(entry.playersOut) || !Array.isArray(entry.playersIn)) return null;
  const playersOut = entry.playersOut.filter((p): p is string => typeof p === "string");
  const playersIn = entry.playersIn.filter((p): p is string => typeof p === "string");
  if (playersOut.length !== entry.playersOut.length || playersIn.length !== entry.playersIn.length) return null;
  const team: TradeVerdictTeamPayload = { team: entry.team, playersOut, playersIn };
  const numericKeys = ["outgoing", "outgoingMatching", "incoming", "payrollBefore", "payrollAfter", "allowedIncoming", "matchingMargin", "capRoomAfter", "taxRoomAfter", "apron1Room", "apron2Room"] as const;
  for (const key of numericKeys) {
    if (entry[key] === undefined) continue;
    const value = finiteNumber(entry[key]);
    if (value === undefined) return null;
    team[key] = value;
  }
  for (const key of ["playersOutDetail", "playersInDetail"] as const) {
    const rows = parsePlayerSalaryRows(entry[key]);
    if (rows === null) return null;
    if (rows?.length) team[key] = rows;
  }
  const hardCapLines = parseHardCapLines(entry.hardCapLines);
  if (hardCapLines === null) return null;
  if (hardCapLines?.length) team.hardCapLines = hardCapLines;
  if (typeof entry.matchRule === "string" && entry.matchRule) team.matchRule = entry.matchRule;
  if (typeof entry.hardCap === "string" && entry.hardCap) team.hardCap = entry.hardCap;
  for (const flag of ["overApron1", "overApron2", "matchingFailed", "aggregates"] as const) {
    if (entry[flag] === true) team[flag] = true;
  }
  if (entry.tpeCreation && typeof entry.tpeCreation === "object") {
    const tpe = entry.tpeCreation as Record<string, unknown>;
    const amount = finiteNumber(tpe.amount);
    if (amount !== undefined) {
      team.tpeCreation = { amount, ...(typeof tpe.condition === "string" && tpe.condition ? { condition: tpe.condition } : {}) };
    }
  }
  for (const key of ["picksOut", "picksIn"] as const) {
    if (entry[key] === undefined) continue;
    if (!Array.isArray(entry[key])) return null;
    const picks: { year: number; round: number; swap?: boolean; protection?: string }[] = [];
    for (const rawPick of entry[key] as unknown[]) {
      if (!rawPick || typeof rawPick !== "object") return null;
      const pick = rawPick as Record<string, unknown>;
      const year = finiteNumber(pick.year);
      const round = finiteNumber(pick.round);
      if (year === undefined || round === undefined) return null;
      picks.push({ year, round, ...(pick.swap === true ? { swap: true } : {}), ...(typeof pick.protection === "string" && pick.protection ? { protection: pick.protection } : {}) });
    }
    if (picks.length) team[key] = picks;
  }
  return team;
}


function resolveConstruction(entry: Record<string, unknown>): Record<string, unknown> | undefined {
  const raw = entry.construction;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  return raw as Record<string, unknown>;
}

function tradeConstructionOf(entry: Record<string, unknown>): import("@/lib/workbench-navigation").TradeConstructionSeed | undefined {
  const raw = resolveConstruction(entry);
  if (!raw || !Array.isArray(raw.legs) || raw.legs.length === 0 || typeof raw.season !== "string" || !raw.season) return undefined;
  const legs: import("@/lib/workbench-navigation").TradeConstructionSeed["legs"] = [];
  for (const rawLeg of raw.legs) {
    if (!rawLeg || typeof rawLeg !== "object") return undefined;
    const leg = rawLeg as Record<string, unknown>;
    if (typeof leg.from !== "string" || !leg.from || typeof leg.to !== "string" || !leg.to) return undefined;
    const out: { from: string; to: string; players?: string | string[]; picks?: Record<string, unknown>[] } = { from: leg.from, to: leg.to };
    if (typeof leg.players === "string" && leg.players) out.players = leg.players;
    else if (Array.isArray(leg.players) && leg.players.every(p => typeof p === "string")) out.players = leg.players as string[];
    if (Array.isArray(leg.picks)) out.picks = leg.picks.filter(p => p && typeof p === "object") as Record<string, unknown>[];
    legs.push(out);
  }
  return { legs, season: raw.season };
}

function capConstructionOf(entry: Record<string, unknown>): import("@/lib/workbench-navigation").CapScenarioSeed | undefined {
  const raw = resolveConstruction(entry);
  if (!raw || typeof raw.team !== "string" || !raw.team || typeof raw.season !== "string" || !raw.season) return undefined;
  if (!Array.isArray(raw.moves)) return undefined;
  const moves = raw.moves.filter(move => move && typeof move === "object" && !Array.isArray(move)) as Record<string, unknown>[];
  return { team: raw.team, season: raw.season, moves, ...(typeof raw.waiver_date === "string" && raw.waiver_date ? { waiver_date: raw.waiver_date } : {}) };
}

function resolveTradeVerdict(entry: Record<string, unknown>, title: string, provenance: DimeProvenance | undefined): TradeVerdictArtifactPayload | null {
  if (typeof entry.legal !== "boolean") return null;
  if (typeof entry.sourceRef !== "string" || !entry.sourceRef) return null;
  if (!Array.isArray(entry.teams) || entry.teams.length === 0) return null;
  const teams: TradeVerdictTeamPayload[] = [];
  for (const rawTeam of entry.teams) {
    const team = parseVerdictTeam(rawTeam);
    if (!team) return null;
    teams.push(team);
  }
  const issues = Array.isArray(entry.issues)
    ? entry.issues.filter((issue): issue is string => typeof issue === "string" && issue !== "")
    : [];
  const checks: { rule: string; note?: string }[] = [];
  if (Array.isArray(entry.checks)) {
    for (const rawCheck of entry.checks) {
      if (!rawCheck || typeof rawCheck !== "object") continue;
      const check = rawCheck as Record<string, unknown>;
      if (typeof check.rule !== "string" || !check.rule) continue;
      checks.push({ rule: check.rule, ...(typeof check.note === "string" && check.note ? { note: check.note } : {}) });
    }
  }
  const capLines = parseVerdictCapLines(entry.capLines);
  if (capLines === null) return null;
  const decisiveMargin = parseDecisiveMargin(entry.decisiveMargin);
  if (decisiveMargin === null) return null;
  return {
    kind: "trade_verdict", title, legal: entry.legal, teams,
    ...(issues.length ? { issues } : {}),
    ...(capLines ? { capLines } : {}),
    ...(decisiveMargin ? { decisiveMargin } : {}),
    ...(checks.length ? { checks } : {}),
    ...(typeof entry.evaluationTool === "string" && entry.evaluationTool ? { evaluationTool: entry.evaluationTool } : {}),
    sourceRef: entry.sourceRef,
    source: provenanceSource(provenance), provenance,
    ...(tradeConstructionOf(entry) ? { construction: tradeConstructionOf(entry) } : {}),
  };
}

function resolveCapSummary(entry: Record<string, unknown>, title: string, provenance: DimeProvenance | undefined): CapSummaryArtifactPayload | null {
  if (typeof entry.team !== "string" || !entry.team) return null;
  if (typeof entry.sourceRef !== "string" || !entry.sourceRef) return null;
  const payrollBefore = finiteNumber(entry.payrollBefore);
  const payrollAfter = finiteNumber(entry.payrollAfter);
  if (payrollBefore === undefined || payrollAfter === undefined) return null;
  const out: CapSummaryArtifactPayload = {
    kind: "cap_summary", title, team: entry.team, payrollBefore, payrollAfter,
    sourceRef: entry.sourceRef,
    source: provenanceSource(provenance), provenance,
  };
  for (const key of ["delta", "capRoom", "capRoomBefore", "taxRoom", "roomApron1", "roomApron2", "teamSalaryBefore", "teamSalaryAfter", "capHoldsAfter", "rosterChargesAfter", "rosterBefore", "rosterAfter"] as const) {
    if (entry[key] === undefined) continue;
    const value = finiteNumber(entry[key]);
    if (value === undefined) return null;
    out[key] = value;
  }
  if (typeof entry.season === "string" && entry.season) out.season = entry.season;
  const construction = capConstructionOf(entry);
  if (construction) out.construction = construction;
  if (typeof entry.hardCap === "string" && entry.hardCap) out.hardCap = entry.hardCap;
  if (typeof entry.evaluationTool === "string" && entry.evaluationTool) out.evaluationTool = entry.evaluationTool;
  for (const flag of ["overTax", "overApron1", "overApron2"] as const) {
    if (entry[flag] === true) out[flag] = true;
  }
  if (Array.isArray(entry.issues)) {
    const issues = entry.issues.filter((issue): issue is string => typeof issue === "string" && issue !== "");
    if (issues.length) out.issues = issues;
  }
  if (Array.isArray(entry.steps)) {
    const steps: { kind: string; detail: string; delta?: number; payroll?: number }[] = [];
    for (const rawStep of entry.steps) {
      if (!rawStep || typeof rawStep !== "object") return null;
      const step = rawStep as Record<string, unknown>;
      if (typeof step.detail !== "string" || !step.detail) return null;
      const kind = typeof step.kind === "string" && step.kind ? step.kind : "step";
      const parsed: { kind: string; detail: string; delta?: number; payroll?: number } = { kind, detail: step.detail };
      for (const key of ["delta", "payroll"] as const) {
        if (step[key] === undefined) continue;
        const value = finiteNumber(step[key]);
        if (value === undefined) return null;
        parsed[key] = value;
      }
      steps.push(parsed);
    }
    if (steps.length) out.steps = steps;
  }
  if (Array.isArray(entry.restrictions)) {
    const restrictions: { threshold: string; rule: string }[] = [];
    for (const rawRestriction of entry.restrictions) {
      if (!rawRestriction || typeof rawRestriction !== "object") return null;
      const restriction = rawRestriction as Record<string, unknown>;
      if (typeof restriction.threshold !== "string" || !restriction.threshold) return null;
      if (typeof restriction.rule !== "string" || !restriction.rule) return null;
      restrictions.push({ threshold: restriction.threshold, rule: restriction.rule });
    }
    if (restrictions.length) out.restrictions = restrictions;
  }
  return out;
}

function resolveReportLink(
  entry: Record<string, unknown>,
  title: string,
): ReportLinkArtifactPayload | null {
  const objectId = typeof entry.object_id === "string" && entry.object_id ? entry.object_id : "";
  if (!objectId) return null;
  return { kind: "report_link", title, object_id: objectId };
}

function resolveNotebookLink(
  entry: Record<string, unknown>,
  title: string,
): NotebookLinkArtifactPayload | null {
  const objectId = typeof entry.object_id === "string" && entry.object_id ? entry.object_id : "";
  if (!objectId) return null;
  return { kind: "notebook_link", title, object_id: objectId };
}

const ARTIFACT_RESOLVERS: Record<string, ArtifactResolver> = {
  report_link: resolveReportLink,
  notebook_link: resolveNotebookLink,
  chart: resolveChart,
  histogram: resolveHistogram,
  shot_chart: resolveShotChart,
  table: resolveTable,
  compare: resolveCompare,
  scatter: resolveScatter,
  timeline: resolveTimeline,
  player_card: resolvePlayerCard,
  team_card: resolveTeamCard,
  memo: resolveMemo,
  trade_verdict: resolveTradeVerdict,
  cap_summary: resolveCapSummary,};

export function memoToMarkdown(artifact: MemoArtifactPayload): string {
  const lines: string[] = [`# ${artifact.title}`];
  if (artifact.subtitle) lines.push(`\n_${artifact.subtitle}_`);
  if (!artifact.sections?.length) lines.push("", artifact.text);
  for (const section of artifact.sections ?? []) {
    lines.push("", `## ${section.heading}`, "", section.body);
    if (section.anchors?.length) {
      const refs = [...new Set(section.anchors.map(a => `${a.ref} row ${a.row}`))];
      lines.push("", `_Cited rows: ${refs.join(" · ")}_`);
    }
  }
  if (artifact.footnote) lines.push("", `---`, "", artifact.footnote);
  if (artifact.source) lines.push("", `Source: ${artifact.source}`);
  return lines.join("\n") + "\n";
}

export function asResolvedArtifacts(raw: unknown): DimeArtifact[] {
  if (!Array.isArray(raw)) return [];
  const artifacts: DimeArtifact[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    const kind = typeof entry.kind === "string" ? entry.kind : "";
    const resolver = Object.hasOwn(ARTIFACT_RESOLVERS, kind) ? ARTIFACT_RESOLVERS[kind] : undefined;
    const title = typeof entry.title === "string" ? entry.title : "";
    if (!resolver || !title) continue;
    const provenance =
      entry.provenance === undefined || entry.provenance === null
        ? undefined
        : parseProvenance(entry.provenance);
    const resolved = resolver(entry, title, provenance);
    if (resolved) artifacts.push(resolved);
  }
  return artifacts;
}

function parseEvidenceValue(raw: unknown): number | null {
  const num = finiteNumber(raw);
  if (num !== undefined) return num;
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asEvidenceRows(tables: unknown): EvidenceRow[] {
  if (!Array.isArray(tables)) return [];
  const rows: EvidenceRow[] = [];
  for (const item of tables) {
    if (typeof item !== "object" || item === null) continue;
    const row = item as Record<string, unknown>;
    const metric =
      typeof row.display_name === "string" && row.display_name
        ? row.display_name
        : typeof row.output_id === "string"
          ? row.output_id
          : "";
    if (!metric) continue;
    const subject =
      typeof row.subject_display_name === "string" && row.subject_display_name
        ? row.subject_display_name
        : "League";
    const unit = typeof row.unit === "string" && row.unit !== "unitless" ? row.unit : "";
    rows.push({
      metric,
      subject,
      value: parseEvidenceValue(row.value),
      unit,
      provenance: parseProvenance(row.provenance),
    });
  }
  return rows;
}

function formatMetricValue(value: number): string | number {
  return Number.isInteger(value) ? value : Math.round(value * 10) / 10;
}

function evidenceProvenance(rows: EvidenceRow[]): DimeProvenance {
  const summary = mergeProvenance(rows.map((row) => row.provenance));
  if (rows.length < 2) return summary;
  return {
    ...summary,
    evidence: rows.map((row) => ({
      label: `${row.subject} \u00b7 ${row.metric}`,
      provenance: row.provenance,
    })),
  };
}

export function deriveArtifacts(tables: unknown): DimeArtifact[] {
  const rows = asEvidenceRows(tables);
  if (!rows.length) return [];
  const artifacts: DimeArtifact[] = [];
  const byMetric = new Map<string, EvidenceRow[]>();
  for (const row of rows) {
    const group = byMetric.get(row.metric) ?? [];
    group.push(row);
    byMetric.set(row.metric, group);
  }
  const subjects = [...new Set(rows.map((r) => r.subject))];
  const sharedMetrics = [...byMetric.entries()].filter(
    ([, group]) =>
      subjects.length === 2 &&
      group.length === 2 &&
      group[0].subject !== group[1].subject &&
      group.every((r) => r.value !== null),
  );
  if (subjects.length === 2 && sharedMetrics.length > 0) {
    const [aName, bName] = subjects;
    const compared = sharedMetrics.flatMap(([, group]) => group);
    const provenance = evidenceProvenance(compared);
    artifacts.push({
      kind: "compare",
      title: "Head-to-head",
      source: provenanceSource(provenance),
      provenance,
      aName,
      bName,
      rows: sharedMetrics.map(([metric, group]) => {
        const aRow = group.find((r) => r.subject === aName) ?? group[0];
        const bRow = group.find((r) => r.subject === bName) ?? group[1];
        return {
          label: metric,
          a: aRow.value as number,
          b: bRow.value as number,
        };
      }),
    });
  }
  const compared = new Set(sharedMetrics.map(([metric]) => metric));
  const tableRows = rows.filter((r) => !compared.has(r.metric));
  if (tableRows.length > 0) {
    const provenance = evidenceProvenance(tableRows);
    artifacts.push({
      kind: "table",
      title: "Evidence",
      source: provenanceSource(provenance),
      provenance,
      columns: [
        { key: "metric", label: "Metric" },
        { key: "subject", label: "Subject" },
        { key: "value", label: "Value", numeric: true },
        { key: "unit", label: "Unit" },
      ],
      rows: tableRows.map((r) => [
        r.metric,
        r.subject,
        r.value === null ? "\u2014" : formatMetricValue(r.value),
        r.unit,
      ]),
    });
  }
  return artifacts;
}
