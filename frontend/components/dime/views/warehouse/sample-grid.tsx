"use client";

import { useMemo } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { columnSizingFeature, createColumnHelper, metaHelper, rowSortingFeature, tableFeatures, useTable, type SortingState } from "@tanstack/react-table";
import type { WarehouseColumn } from "@/lib/warehouse";
import { Tooltip } from "@/components/motion/tooltip";
import { columnDecimalPrecision, columnLabel, columnScaleHint, fmtCell, isFractionUnit, isIdColumn, isNumericType } from "./format";
import { TableScrollRegion } from "./scroll-region";

export type WarehouseRow = Record<string, unknown>;

export type SampleShape = {
  playerNameCol: string | null;
  teamCols: Set<string>;
};

type GridColumnMeta = {
  warehouseColumn: WarehouseColumn;
  numeric: boolean;
};

const gridFeatures = tableFeatures({
  columnSizingFeature,
  rowSortingFeature,
  columnMeta: metaHelper<GridColumnMeta>(),
});
const columnHelper = createColumnHelper<typeof gridFeatures, WarehouseRow>();
const getRowId = (_row: WarehouseRow, index: number) => String(index);

function cellContentLength(column: WarehouseColumn, rows: WarehouseRow[], precision: number | null): number {
  let cellLength = 0;
  rows.forEach(row => {
    const value = row[column.name];
    if (value != null) cellLength = Math.max(cellLength, fmtCell(value, precision).length);
  });
  return cellLength;
}

function columnNeed(column: WarehouseColumn, rows: WarehouseRow[], precision: number | null): number {
  const cellLength = cellContentLength(column, rows, precision);
  const headerLength = columnLabel(column).length * 7.4 + 15;
  const contentLength = Math.max(headerLength, Math.min(cellLength, 24) * 7.7);
  let width = contentLength + 26;
  if (isNumericType(column.type)) width = Math.max(width, 72);
  return width;
}

const NUMERIC_PITCH_CAP = 104;
const NUMERIC_PITCH_MIN = 72;
const NUMERIC_LABEL_CAP = 92;
const TEXT_WIDTH_CAP = 240;

function contentWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>): Map<string, number> {
  let pitch = NUMERIC_PITCH_MIN;
  columns.forEach(column => {
    if (!isNumericType(column.type)) return;
    const cellLength = cellContentLength(column, rows, precisionByColumn.get(column.name) ?? null);
    pitch = Math.max(pitch, Math.min(NUMERIC_PITCH_CAP, Math.min(cellLength, 24) * 7.7 + 26));
  });
  const widths = columns.map(column => {
    const need = columnNeed(column, rows, precisionByColumn.get(column.name) ?? null);
    if (!isNumericType(column.type)) return Math.min(TEXT_WIDTH_CAP, need);
    const headerNeed = Math.min(NUMERIC_LABEL_CAP, columnLabel(column).length * 7.4 + 15 + 26);
    return headerNeed > pitch + 6 ? headerNeed : pitch;
  });
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

function surplusCap(column: WarehouseColumn, index: number): number {
  if (index === 0) return 280;
  return isNumericType(column.type) ? NUMERIC_PITCH_CAP : TEXT_WIDTH_CAP;
}

function grownWidths(columns: WarehouseColumn[], content: Map<string, number>, available: number): Map<string, number> {
  const widths = columns.map(column => content.get(column.name) ?? NUMERIC_PITCH_CAP);
  let surplus = available - widths.reduce((sum, width) => sum + width, 0);
  for (let round = 0; round < 8 && surplus > 1; round += 1) {
    const eligible = columns.map((column, index) => index).filter(index => widths[index] < surplusCap(columns[index], index) - 0.5);
    if (!eligible.length) break;
    const share = surplus / eligible.length;
    let consumed = 0;
    eligible.forEach(index => {
      const added = Math.min(surplusCap(columns[index], index) - widths[index], share);
      widths[index] += added;
      consumed += added;
    });
    surplus -= consumed;
    if (consumed <= 0.5) break;
  }
  if (surplus > 1) {
    const evenShare = surplus / columns.length;
    columns.forEach((column, index) => {
      widths[index] += evenShare;
    });
  }
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

function fittedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], availableWidth: number, precisionByColumn: Map<string, number | null>): Map<string, number> {
  if (availableWidth < 100) return new Map();
  const content = contentWidths(columns, rows, precisionByColumn);
  const widths = columns.map(column => content.get(column.name) ?? 96);
  const totalNeed = widths.reduce((sum, need) => sum + need, 0);
  const available = Math.max(320, availableWidth - 1);
  if (totalNeed < available) return grownWidths(columns, content, available);
  if (totalNeed === available) return content;
  const scale = available / totalNeed;
  return new Map(columns.map((column, index) => [column.name, Math.max(64, widths[index] * scale)]));
}

export function countFittingColumns(columns: WarehouseColumn[], rows: WarehouseRow[], width: number, minimum: number): number {
  if (width < 100) return minimum;
  const budget = Math.max(320, width - 4);
  const precisionByColumn = new Map<string, number | null>(columns.map(column => [column.name, isNumericType(column.type) ? columnDecimalPrecision(rows.map(row => row[column.name])) : null]));
  const widths = contentWidths(columns, rows, precisionByColumn);
  let used = 0;
  let count = 0;
  for (const column of columns) {
    const need = widths.get(column.name) ?? NUMERIC_PITCH_CAP;
    if (count >= minimum && used + need > budget) break;
    used += need;
    count += 1;
  }
  return Math.max(count, minimum);
}

function widthStyle(width: number | undefined): React.CSSProperties | undefined {
  return width ? { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` } : undefined;
}

function expandedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>, availableWidth: number): Map<string, number> {
  const content = contentWidths(columns, rows, precisionByColumn);
  const base = new Map(columns.map((column, index) => {
    const minimum = index === 0 ? 176 : 84;
    return [column.name, Math.min(280, Math.max(minimum, content.get(column.name) ?? minimum))];
  }));
  const total = [...base.values()].reduce((sum, width) => sum + width, 0);
  const available = Math.max(0, availableWidth - 1);
  if (availableWidth >= 100 && total < available) return grownWidths(columns, base, available);
  return base;
}

function compareCellValues(valueA: unknown, valueB: unknown): number {
  if (typeof valueA === "number" && typeof valueB === "number") return valueA - valueB;
  return String(valueA).localeCompare(String(valueB), undefined, { numeric: true, sensitivity: "base" });
}

const IMPACT_METRIC_RE = /^(pie|per|obpm|dbpm|bpm|vorp)$/;

function isRateMetricColumn(name: string): boolean {
  const base = name.toLowerCase().replace(/^(e|sp_work)_/, "");
  return /^(off|def|net)(_rating|rtg)$/.test(base) || /^(o|d)?rtg$/.test(base) || /^(offensive|defensive)_rating$/.test(base) || IMPACT_METRIC_RE.test(base);
}

type SampleKey = { minutesOf: (row: WarehouseRow) => number | null; lowThreshold: number; legend: string } | null;

const TOTAL_MINUTES_FLOOR = 150;

function numericColumns(columns: WarehouseColumn[]): Set<string> {
  return new Set(columns.filter(column => isNumericType(column.type)).map(column => column.name.toLowerCase()));
}

function medianOf(rows: WarehouseRow[], key: string): number {
  const values = rows.map(row => row[key]).filter((value): value is number => typeof value === "number").sort((a, b) => a - b);
  return values.length ? values[Math.floor(values.length / 2)] : 0;
}

function sampleKeyFor(columns: WarehouseColumn[], rows: WarehouseRow[]): SampleKey {
  const numeric = numericColumns(columns);
  const games = columns.find(column => /^(gp|g|games|games_played)$/i.test(column.name) && numeric.has(column.name.toLowerCase()));
  const minutes = columns.find(column => /^(min|mpg|minutes|minutes_per_game)$/i.test(column.name) && numeric.has(column.name.toLowerCase()));
  if (minutes) {
    const perGame = medianOf(rows, minutes.name) < 60;
    if (perGame && games) return {
      lowThreshold: TOTAL_MINUTES_FLOOR,
      legend: `fewer than ${TOTAL_MINUTES_FLOOR} total minutes`,
      minutesOf: row => typeof row[games.name] === "number" && typeof row[minutes.name] === "number" ? (row[games.name] as number) * (row[minutes.name] as number) : null,
    };
    if (perGame) return {
      lowThreshold: 8,
      legend: "fewer than 8 minutes per game",
      minutesOf: row => typeof row[minutes.name] === "number" ? row[minutes.name] as number : null,
    };
    return {
      lowThreshold: TOTAL_MINUTES_FLOOR,
      legend: `fewer than ${TOTAL_MINUTES_FLOOR} minutes`,
      minutesOf: row => typeof row[minutes.name] === "number" ? row[minutes.name] as number : null,
    };
  }
  if (games) return {
    lowThreshold: 10,
    legend: "fewer than 10 games",
    minutesOf: row => typeof row[games.name] === "number" ? row[games.name] as number : null,
  };
  return null;
}

function qualifiedSort(rows: WarehouseRow[], entry: { id: string; desc: boolean }, sample: Exclude<SampleKey, null>): WarehouseRow[] {
  const qualified = (row: WarehouseRow): boolean => {
    const minutes = sample.minutesOf(row);
    return minutes != null && minutes >= sample.lowThreshold;
  };
  return [...rows].sort((rowA, rowB) => {
    const qualA = qualified(rowA);
    const qualB = qualified(rowB);
    if (qualA !== qualB) return qualA ? -1 : 1;
    const valueA = rowA[entry.id];
    const valueB = rowB[entry.id];
    if (typeof valueA !== "number" && typeof valueB !== "number") return 0;
    if (typeof valueA !== "number") return 1;
    if (typeof valueB !== "number") return -1;
    return entry.desc ? valueB - valueA : valueA - valueB;
  });
}

function sortWarehouseRows(rows: WarehouseRow[], sorting: SortingState, stabilized: boolean, sample: SampleKey): WarehouseRow[] {
  if (!sorting.length) return rows;
  if (stabilized && sorting.length === 1 && sample && isRateMetricColumn(sorting[0].id)) return qualifiedSort(rows, sorting[0], sample);
  return [...rows].sort((rowA, rowB) => {
    for (const entry of sorting) {
      const valueA = rowA[entry.id];
      const valueB = rowB[entry.id];
      if (valueA == null && valueB == null) continue;
      if (valueA == null) return 1;
      if (valueB == null) return -1;
      const delta = compareCellValues(valueA, valueB);
      if (delta) return entry.desc ? -delta : delta;
    }
    return 0;
  });
}

function nextSortingState(current: SortingState, column: WarehouseColumn, numeric: boolean): SortingState {
  const existing = current.find(entry => entry.id === column.name);
  if (!existing) return [{ id: column.name, desc: numeric }];
  if (numeric) return existing.desc ? [{ id: column.name, desc: false }] : [];
  return existing.desc ? [] : [{ id: column.name, desc: true }];
}

function displayNumber(raw: number, column: WarehouseColumn, precision: number | null): { value: number; precision: number | null } {
  if (!isFractionUnit(column.unit)) return { value: raw, precision };
  return { value: raw * 100, precision: precision == null ? null : Math.max(precision - 2, 0) };
}

function isSignedMetricColumn(name: string): boolean {
  return /plus_?minus|net_?rating|netrtg/i.test(name) || /(^|_)diff(erence)?$/i.test(name);
}

function signedTone(value: number): string {
  if (value < 0) return "text-red";
  return "text-ink";
}

const CONTEXT_COLUMN_RE = /^(gp|g|gs|games|games_played|games_started|min|mpg|minutes|minutes_per_game|age|w|l|wins|losses)$/i;

function cellContent(raw: unknown, column: WarehouseColumn, shape: SampleShape, numeric: boolean, precision: number | null, lowSample: boolean, emphasized: boolean): React.ReactNode {
  if (raw == null) return <span className="text-ink-3">-</span>;
  if (numeric && typeof raw === "number" && isIdColumn(column.name)) return <span className="font-mono text-ink-3">{String(raw)}</span>;
  if (!numeric && column.name === shape.playerNameCol && typeof raw === "string") return <span className={`font-medium ${lowSample ? "text-ink-2" : "text-ink"}`}>{raw}</span>;
  if (!numeric && shape.teamCols.has(column.name) && typeof raw === "string") return <span className="text-ink-3">{raw}</span>;
  if (numeric && typeof raw === "number") {
    const display = displayNumber(raw, column, precision);
    const signed = isSignedMetricColumn(column.name);
    const formatted = fmtCell(display.value, isIdColumn(column.name) ? null : display.precision);
    const text = signed && display.value > 0 ? `+${formatted}` : formatted;
    const tone = lowSample ? "text-ink-3" : signed ? signedTone(display.value) : CONTEXT_COLUMN_RE.test(column.name) ? "text-ink-2" : "text-ink";
    const weight = emphasized && !lowSample ? " font-medium" : "";
    return <span className={`tabular-nums ${tone}${weight}`}>{text}</span>;
  }
  return fmtCell(raw);
}

function rowIsLowSample(row: WarehouseRow, sample: SampleKey): boolean {
  if (!sample) return false;
  const minutes = sample.minutesOf(row);
  return minutes != null && minutes < sample.lowThreshold;
}

export function splitSmallSamples(columns: WarehouseColumn[], rows: WarehouseRow[]): { legend: string | null; small: WarehouseRow[]; standard: WarehouseRow[] } {
  const sample = sampleKeyFor(columns, rows);
  if (!sample) return { legend: null, small: [], standard: rows };
  const small: WarehouseRow[] = [];
  const standard: WarehouseRow[] = [];
  rows.forEach(row => {
    if (rowIsLowSample(row, sample)) small.push(row);
    else standard.push(row);
  });
  return { legend: small.length ? sample.legend : null, small, standard };
}

const METRIC_EXPANSIONS: Record<string, string> = {
  ast: "Assists",
  blk: "Blocks",
  bpm: "Box plus-minus",
  dbpm: "Defensive box plus-minus",
  defrtg: "Defensive rating",
  drtg: "Defensive rating",
  efg: "Effective field goal percentage",
  fg: "Field goal percentage",
  fg3: "Three-point percentage",
  ft: "Free throw percentage",
  gp: "Games played",
  min: "Minutes",
  mpg: "Minutes per game",
  netrtg: "Net rating",
  obpm: "Offensive box plus-minus",
  offrtg: "Offensive rating",
  ortg: "Offensive rating",
  per: "Player efficiency rating",
  pie: "Player impact estimate",
  pts: "Points",
  reb: "Rebounds",
  stl: "Steals",
  tov: "Turnovers",
  ts: "True shooting percentage",
  usg: "Usage rate",
  vorp: "Value over replacement player",
  ws: "Win shares",
};

function metricExpansion(column: WarehouseColumn): string | null {
  const raw = column.name.toLowerCase();
  const estimated = raw.startsWith("e_");
  const base = raw.replace(/^(e|sp_work)_/, "");
  const withoutScale = base.replace(/_(pct|percent)$/, "");
  const hadScaleSuffix = withoutScale !== base;
  const key = METRIC_EXPANSIONS[base] ? base : withoutScale;
  const expansion = METRIC_EXPANSIONS[key];
  if (!expansion) return null;
  const qualify = (text: string) => estimated ? `Estimated ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
  const unit = (column.unit ?? "").toLowerCase();
  const rateColumn = hadScaleSuffix || /^(fraction_0_1|pct_0_100|percent|pct)$/i.test(unit);
  if (!rateColumn) {
    if (key === "fg") return qualify("Field goals");
    if (key === "fg3") return qualify("Three-point field goals");
    if (key === "ft") return qualify("Free throws");
  }
  if (unit === "minutes_per_game" && key === "min") return qualify("Minutes per game");
  if (unit === "points_per_game" && key === "pts") return qualify("Points per game");
  if (unit === "rebounds_per_game" && key === "reb") return qualify("Rebounds per game");
  if (unit === "assists_per_game" && key === "ast") return qualify("Assists per game");
  return qualify(expansion);
}

function scaleDescription(hint: string): string {
  if (hint === "%") return "percent scale";
  if (hint === "per 100") return "per 100 possessions";
  if (hint === "0–1") return "0 to 1 scale";
  return hint;
}

function headerTooltip(column: WarehouseColumn): string | null {
  const expansion = metricExpansion(column);
  const label = columnLabel(column);
  const expandsLabel = expansion != null && expansion.toLowerCase() !== label.toLowerCase();
  if (!expandsLabel && !column.note) return null;
  const parts = [expansion ?? label];
  if (column.note) parts.push(column.note);
  return parts.join(" · ");
}

type ScaleSegment = {
  start: number;
  count: number;
  hint: string | null;
};

function scaleSegments(hints: (string | null)[]): ScaleSegment[] {
  const segments: ScaleSegment[] = [];
  let blankStart = 0;
  let blankCount = 0;
  const flushBlanks = () => {
    let start = blankStart;
    let count = blankCount;
    while (count) {
      const size = start === 0 ? 1 : count;
      segments.push({ start, count: size, hint: null });
      start += size;
      count -= size;
    }
    blankCount = 0;
  };
  const pushHintRun = (start: number, count: number, hint: string) => {
    let position = start;
    let remaining = count;
    if (position === 0) {
      segments.push({ start: 0, count: 1, hint });
      position = 1;
      remaining -= 1;
    }
    if (remaining > 0) segments.push({ start: position, count: remaining, hint });
  };
  let index = 0;
  while (index < hints.length) {
    const hint = hints[index];
    let end = index + 1;
    while (end < hints.length && hints[end] === hint) end += 1;
    const count = end - index;
    if (hint) {
      flushBlanks();
      pushHintRun(index, count, hint);
    } else {
      if (!blankCount) blankStart = index;
      blankCount += count;
    }
    index = end;
  }
  flushBlanks();
  return segments;
}

function SortCaret({ direction }: { direction: "asc" | "desc" }) {
  if (direction === "asc") return <ArrowUp aria-hidden="true" width={11} height={11} strokeWidth={2.4} className="shrink-0 text-ink" />;
  return <ArrowDown aria-hidden="true" width={11} height={11} strokeWidth={2.4} className="shrink-0 text-ink" />;
}

function HoverSortHint({ numeric }: { numeric: boolean }) {
  return <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 flex items-center ${numeric ? "left-0" : "right-0"}`}>
    <ArrowUpDown width={11} height={11} className="text-ink-3 opacity-0 transition-opacity duration-150 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60 motion-reduce:transition-none" />
  </span>;
}

export function WarehouseSampleGrid({ columns, rows, shape, fitted, width, version, sorting, onSortingChange, sortable, stabilizedDefault, sampleBasisColumns = columns }: { columns: WarehouseColumn[]; rows: WarehouseRow[]; shape: SampleShape; fitted: boolean; width: number; version: unknown; sorting: SortingState; onSortingChange: React.Dispatch<React.SetStateAction<SortingState>>; sortable: boolean; stabilizedDefault?: boolean; sampleBasisColumns?: WarehouseColumn[] }) {
  const fitWidth = width;
  const forcedOverflow = fitted && width > 0 && fitWidth < columns.length * 72;
  const useFitted = fitted && !forcedOverflow;
  const precisionByColumn = useMemo(() => new Map<string, number | null>(columns.map(column => [column.name, isNumericType(column.type) ? columnDecimalPrecision(rows.map(row => row[column.name])) : null])), [columns, rows]);
  const widths = useMemo(() => useFitted ? fittedWidths(columns, rows, fitWidth, precisionByColumn) : expandedWidths(columns, rows, precisionByColumn, fitWidth), [columns, rows, useFitted, fitWidth, precisionByColumn]);
  const tableColumns = useMemo(() => columnHelper.columns(columns.map(column => columnHelper.accessor(row => row[column.name], {
    id: column.name,
    header: columnLabel(column),
    meta: { warehouseColumn: column, numeric: isNumericType(column.type) },
    size: widths.get(column.name) ?? 120,
    sortDescFirst: isNumericType(column.type),
    sortUndefined: "last",
  }))), [columns, widths]);
  const sampleKey = useMemo(() => sampleKeyFor(sampleBasisColumns, rows), [sampleBasisColumns, rows]);
  const stabilized = Boolean(stabilizedDefault) && sortable;
  const sortedRows = useMemo(() => sortWarehouseRows(rows, sorting, stabilized, sampleKey), [rows, sorting, stabilized, sampleKey]);
  const table = useTable({ features: gridFeatures, columns: tableColumns, data: sortedRows, getRowId, state: { sorting }, onSortingChange, manualSorting: true, autoResetSorting: false });
  const firstColumnWidth = useFitted ? 0 : widths.get(columns[0]?.name ?? "") ?? 176;
  const fittedTableWidth = useMemo(() => [...widths.values()].reduce((sum, columnWidth) => sum + columnWidth, 0), [widths]);
  const scaleHints = useMemo(() => columns.map(column => columnScaleHint(column)), [columns]);
  const scaleHeaderSegments = useMemo(() => scaleSegments(scaleHints), [scaleHints]);
  const hasScaleHints = scaleHeaderSegments.some(segment => segment.hint);
  return <>
  <TableScrollRegion label="Table rows" maxHeight="max-h-[30rem]" version={version} fadeStart={firstColumnWidth} snapRows bottomReserve={0}>
    <div className="pb-5">
      <table style={useFitted ? { width: `${fittedTableWidth}px` } : undefined} className={`border-separate border-spacing-0 text-left text-ui ${useFitted ? "table-fixed" : "w-max"}`}>
      <colgroup>{columns.map(column => <col key={column.name} style={widthStyle(widths.get(column.name))} />)}</colgroup>
      <thead className="sticky top-0 z-20 bg-page">
      {hasScaleHints ? <tr>{scaleHeaderSegments.map(segment => {
        const pinned = segment.start === 0 && !useFitted;
        if (!segment.hint) return <th key={`scale-blank-${segment.start}`} colSpan={segment.count} aria-hidden="true" className={`h-4 border-b border-transparent px-2 py-0 ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`} />;
        return <th key={`scale-${segment.start}`} scope="colgroup" colSpan={segment.count} className={`h-4 border-b border-line px-2 py-0 text-center align-bottom font-head text-meta font-normal leading-4 text-ink-3 ${pinned ? "sticky left-0 z-30 border-r bg-page" : ""}`}>{segment.hint}</th>;
      })}</tr> : null}
      {table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id}>{headerGroup.headers.map((header, columnIndex) => {
        const meta = header.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const pinned = columnIndex === 0 && !useFitted;
        const activeSort = sorting.find(entry => entry.id === column.name);
        const sorted: false | "asc" | "desc" = sortable && activeSort ? (activeSort.desc ? "desc" : "asc") : false;
        const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : sortable ? "none" : undefined;
        const hint = scaleHints[columnIndex];
        const labelContent = <span className={`flex w-full min-w-0 items-center gap-1 whitespace-nowrap ${numeric ? "justify-end" : "justify-start"}`}>
          <span className="min-w-0 truncate">{columnLabel(column)}</span>
          {sortable && sorted ? <SortCaret direction={sorted} /> : null}
        </span>;
        const tooltip = headerTooltip(column);
        const expansion = metricExpansion(column);
        const accessibleLabel = expansion ?? columnLabel(column);
        const buttonLabel = hint ? `${accessibleLabel}, ${scaleDescription(hint)}` : expansion ? accessibleLabel : undefined;
        const sortControl = <button type="button" aria-label={buttonLabel} onClick={() => onSortingChange(current => nextSortingState(current, column, numeric))} className="group/sort relative flex w-full cursor-pointer touch-manipulation rounded-sm py-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {labelContent}
          {!sorted ? <HoverSortHint numeric={numeric} /> : null}
        </button>;
        return <th key={header.id} scope="col" aria-sort={ariaSort} className={`border-b border-line-strong px-2 py-1 align-bottom font-head text-meta font-semibold ${sorted ? "text-ink" : "text-ink-2"} ${numeric ? "text-right" : "text-left"} ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`}>
          {sortable ? tooltip ? <Tooltip content={tooltip} side="bottom" align={numeric ? "end" : "start"} sideOffset={5}>{sortControl}</Tooltip> : sortControl : labelContent}
        </th>;
      })}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(row => {
        const lowSample = rowIsLowSample(row.original, sampleKey);
        return <tr key={row.id} className="hover:bg-hover/60">{row.getAllCells().map((cell, columnIndex) => {
        const meta = cell.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const raw = cell.getValue();
        const cellWidth = widths.get(column.name);
        const pinned = columnIndex === 0 && !useFitted;
        const precision = precisionByColumn.get(column.name) ?? null;
        const titled = numeric && typeof raw === "number" ? fmtCell(displayNumber(raw, column, precision).value, displayNumber(raw, column, precision).precision) : fmtCell(raw);
        const emphasized = sortable && sorting.some(entry => entry.id === column.name);
        return <td key={cell.id} style={widthStyle(cellWidth)} className={`${pinned ? "sticky left-0 z-10 border-r border-line bg-page" : "relative"} truncate whitespace-nowrap border-b border-line px-2 py-1.5 ${numeric ? "text-right tabular-nums text-ink" : "text-ink-2"}`} title={titled}>
          <span className="relative">{cellContent(raw, column, shape, numeric, precision, lowSample, emphasized)}</span>
        </td>;
      })}</tr>;
      })}</tbody>
      </table>
    </div>
  </TableScrollRegion>
  </>;
}
