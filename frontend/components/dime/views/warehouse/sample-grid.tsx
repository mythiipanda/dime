"use client";

import { useMemo } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { columnSizingFeature, createColumnHelper, metaHelper, rowSortingFeature, tableFeatures, useTable, type SortingState } from "@tanstack/react-table";
import type { WarehouseColumn } from "@/lib/warehouse";
import { Tooltip } from "@/components/motion/tooltip";
import { analyticalColumnGroup, columnDecimalPrecision, columnLabel, columnScaleHint, defaultSortColumn, fmtCell, isFractionUnit, isIdColumn, isNumericType, type WarehouseColumnGroup } from "./format";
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

type ScaleHintLayout = { solo: (string | null)[]; runs: { start: number; length: number; hint: string }[] };

function scaleHintLayout(columns: WarehouseColumn[]): ScaleHintLayout {
  const hints = columns.map(column => columnScaleHint(column));
  const grouped = new Array<boolean>(columns.length).fill(false);
  const runs: ScaleHintLayout["runs"] = [];
  let index = 0;
  while (index < columns.length) {
    const hint = hints[index];
    if (!hint) {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < columns.length && hints[end] === hint) end += 1;
    if (end - index >= 2) {
      runs.push({ start: index, length: end - index, hint });
      for (let member = index; member < end; member += 1) grouped[member] = true;
    }
    index = end;
  }
  return { solo: hints.map((hint, columnIndex) => grouped[columnIndex] ? null : hint), runs };
}

const HINT_CHAR_WIDTH = 6.4;
const CELL_PADDING = 26;

function hintWidthNeed(hint: string | null): number {
  return hint ? hint.length * HINT_CHAR_WIDTH + CELL_PADDING : 0;
}

function cellContentLength(column: WarehouseColumn, rows: WarehouseRow[], precision: number | null): number {
  let cellLength = 0;
  rows.forEach(row => {
    const value = row[column.name];
    if (value != null) cellLength = Math.max(cellLength, fmtCell(value, precision).length);
  });
  return cellLength;
}

function headerTextNeed(column: WarehouseColumn, visibleHint: string | null): number {
  const labelNeed = columnLabel(column).length * 7.4 + 15;
  if (!visibleHint) return labelNeed;
  return Math.max(labelNeed, visibleHint.length * HINT_CHAR_WIDTH);
}

function columnNeed(column: WarehouseColumn, rows: WarehouseRow[], precision: number | null, visibleHint: string | null): number {
  const cellLength = cellContentLength(column, rows, precision);
  const headerLength = headerTextNeed(column, visibleHint);
  const contentLength = Math.max(headerLength, Math.min(cellLength, 24) * 7.7);
  return contentLength + CELL_PADDING;
}

const NUMERIC_WIDTH_CAP = 116;
const IDENTITY_WIDTH_CAP = 176;
const IDENTITY_WIDTH_MIN = 152;
const TEXT_WIDTH_CAP = 208;
const TEXT_WIDTH_MIN = 72;
const ORDINAL_WIDTH = 40;

const NUMERIC_WIDTHS: Record<WarehouseColumnGroup, { min: number; max: number; floor: number }> = {
  context: { min: 46, max: 68, floor: 42 },
  rating: { min: 88, max: 116, floor: 72 },
  shooting: { min: 64, max: 86, floor: 56 },
  production: { min: 64, max: 92, floor: 54 },
  other: { min: 68, max: 96, floor: 56 },
};

function numericWidthTarget(column: WarehouseColumn, need: number): number {
  const target = NUMERIC_WIDTHS[analyticalColumnGroup(column.name)];
  return Math.min(target.max, Math.max(target.min, need));
}

function numericWidthFloor(column: WarehouseColumn): number {
  return NUMERIC_WIDTHS[analyticalColumnGroup(column.name)].floor;
}

function columnWidthFloor(column: WarehouseColumn, visibleHint: string | null, index: number): number {
  const hintNeed = hintWidthNeed(visibleHint);
  if (!isNumericType(column.type)) return Math.max(index === 0 ? IDENTITY_WIDTH_MIN : TEXT_WIDTH_MIN, hintNeed);
  return Math.max(numericWidthFloor(column), hintNeed);
}

function contentWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>): Map<string, number> {
  const hints = scaleHintLayout(columns).solo;
  const widths = columns.map((column, index) => {
    const need = columnNeed(column, rows, precisionByColumn.get(column.name) ?? null, hints[index]);
    if (!isNumericType(column.type)) return Math.min(index === 0 ? IDENTITY_WIDTH_CAP : TEXT_WIDTH_CAP, need);
    return Math.max(numericWidthTarget(column, need), hintWidthNeed(hints[index]));
  });
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

function reduceTowardFloor(widths: number[], indexes: number[], floors: number[], amount: number): number {
  let remaining = amount;
  for (let round = 0; round < 8 && remaining > 0.5; round += 1) {
    const eligible = indexes.filter(index => widths[index] > floors[index] + 0.5);
    const excess = eligible.reduce((sum, index) => sum + widths[index] - floors[index], 0);
    if (!eligible.length || excess <= 0) break;
    const needed = remaining;
    let consumed = 0;
    eligible.forEach(index => {
      const reduction = Math.min(widths[index] - floors[index], needed * ((widths[index] - floors[index]) / excess));
      widths[index] -= reduction;
      consumed += reduction;
    });
    remaining -= consumed;
    if (consumed <= 0.5) break;
  }
  return remaining;
}

function shrunkWidths(columns: WarehouseColumn[], content: Map<string, number>, available: number): Map<string, number> {
  const hints = scaleHintLayout(columns).solo;
  const floors = columns.map((column, index) => columnWidthFloor(column, hints[index], index));
  const widths = columns.map(column => content.get(column.name) ?? 96);
  let deficit = widths.reduce((sum, width) => sum + width, 0) - available;
  const textIndexes = columns.map((column, index) => index).filter(index => !isNumericType(columns[index].type));
  const numericIndexes = columns.map((column, index) => index).filter(index => isNumericType(columns[index].type));
  deficit = reduceTowardFloor(widths, textIndexes.filter(index => index !== 0), floors, deficit);
  deficit = reduceTowardFloor(widths, textIndexes.filter(index => index === 0), floors, deficit);
  (["other", "production", "shooting", "rating", "context"] as WarehouseColumnGroup[]).forEach(group => {
    const indexes = numericIndexes.filter(index => analyticalColumnGroup(columns[index].name) === group);
    if (!indexes.length || deficit <= 0.5) return;
    deficit = reduceTowardFloor(widths, indexes, floors, deficit);
  });
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

function fittedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], availableWidth: number, precisionByColumn: Map<string, number | null>): Map<string, number> {
  if (availableWidth < 100) return new Map();
  const content = contentWidths(columns, rows, precisionByColumn);
  const widths = columns.map(column => content.get(column.name) ?? 96);
  const totalNeed = widths.reduce((sum, need) => sum + need, 0);
  const available = Math.max(320, availableWidth - ORDINAL_WIDTH - 1);
  if (totalNeed <= available) return content;
  return shrunkWidths(columns, content, available);
}

function numericPrecision(column: WarehouseColumn, rows: WarehouseRow[]): number | null {
  if (!isNumericType(column.type)) return null;
  if (/^floorprint(?:_|$)/i.test(column.name)) return 1;
  return columnDecimalPrecision(rows.map(row => row[column.name]));
}

export function countFittingColumns(columns: WarehouseColumn[], rows: WarehouseRow[], width: number, minimum: number): number {
  if (width < 100) return minimum;
  const budget = Math.max(320, width - ORDINAL_WIDTH - 4);
  const precisionByColumn = new Map<string, number | null>(columns.map(column => [column.name, numericPrecision(column, rows)]));
  const widths = contentWidths(columns, rows, precisionByColumn);
  let used = 0;
  let count = 0;
  for (const column of columns) {
    const need = widths.get(column.name) ?? NUMERIC_WIDTH_CAP;
    if (count >= minimum && used + need > budget) break;
    used += need;
    count += 1;
  }
  return Math.max(count, minimum);
}

function widthStyle(width: number | undefined): React.CSSProperties | undefined {
  return width ? { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` } : undefined;
}

function expandedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>): Map<string, number> {
  const content = contentWidths(columns, rows, precisionByColumn);
  return new Map(columns.map(column => {
    const minimum = isNumericType(column.type) ? numericWidthFloor(column) : 48;
    return [column.name, Math.min(280, Math.max(minimum, content.get(column.name) ?? minimum))];
  }));
}

function compareCellValues(valueA: unknown, valueB: unknown): number {
  if (typeof valueA === "number" && typeof valueB === "number") return valueA - valueB;
  return String(valueA).localeCompare(String(valueB), undefined, { numeric: true, sensitivity: "base" });
}

const IMPACT_METRIC_RE = /^(pie|per|obpm|dbpm|bpm|vorp)$/;

function isRateMetricColumn(name: string): boolean {
  const base = name.toLowerCase().replace(/^(e|sp_work)_/, "");
  return /^(off|def|net)(_rating|rtg)$/.test(base) || /^(o|d)?rtg$/.test(base) || /^(offensive|defensive)_rating$/.test(base) || IMPACT_METRIC_RE.test(base) || /^floorprint(?:_|$)/.test(base);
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
  return /plus_?minus|net_?rating|netrtg/i.test(name) || /(^|_)diff(erence)?$/i.test(name) || /^floorprint(?:_|$)/i.test(name);
}

function signedTone(value: number): string {
  if (value < 0) return "text-red";
  return "text-ink";
}

const CONTEXT_COLUMN_RE = /^(gp|g|gs|games|games_played|games_started|min|mpg|minutes|minutes_per_game|age|w|l|wins|losses)$/i;

function cellContent(raw: unknown, column: WarehouseColumn, shape: SampleShape, numeric: boolean, precision: number | null, lowSample: boolean): React.ReactNode {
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
    return <span className={`tabular-nums ${tone}`}>{text}</span>;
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
  floorprint: "Floorprint",
  floorprint_box: "Floorprint box component",
  floorprint_box_defense: "Floorprint defensive box component",
  floorprint_box_offense: "Floorprint offensive box component",
  floorprint_defense: "Floorprint defense",
  floorprint_lineup: "Floorprint lineup component",
  floorprint_offense: "Floorprint offense",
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
  prior_floorprint: "Prior Floorprint",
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

function scaleIsInExpansion(expansion: string | null, hint: string | null): boolean {
  return Boolean(expansion && hint?.startsWith("per ") && expansion.toLowerCase().endsWith(hint));
}

function headerTooltip(column: WarehouseColumn): string | null {
  const expansion = metricExpansion(column);
  const label = columnLabel(column);
  const hint = columnScaleHint(column);
  const expandsLabel = expansion != null && expansion.toLowerCase() !== label.toLowerCase();
  const scaleText = scaleIsInExpansion(expansion, hint) ? null : hint;
  if (!expandsLabel && !column.note && !scaleText) return null;
  const parts = [expansion ?? label];
  if (scaleText) parts.push(scaleDescription(scaleText));
  if (column.note) parts.push(column.note);
  return parts.join(" · ");
}

function SortCaret({ direction }: { direction: "asc" | "desc" }) {
  if (direction === "asc") return <ArrowUp aria-hidden="true" width={11} height={11} strokeWidth={2.4} className="shrink-0 text-accent-ink" />;
  return <ArrowDown aria-hidden="true" width={11} height={11} strokeWidth={2.4} className="shrink-0 text-accent-ink" />;
}

function HoverSortHint({ numeric }: { numeric: boolean }) {
  return <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 flex items-center ${numeric ? "left-0" : "right-0"}`}>
    <ArrowUpDown width={11} height={11} className="text-ink-3 opacity-0 transition-opacity duration-150 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60 motion-reduce:transition-none" />
  </span>;
}

function metricGroupStarts(columns: WarehouseColumn[]): boolean[] {
  let previous: WarehouseColumnGroup | null = null;
  return columns.map(column => {
    if (!isNumericType(column.type)) return false;
    const group = analyticalColumnGroup(column.name);
    const starts = previous !== group;
    previous = group;
    return starts;
  });
}

function minimumFittedWidth(columns: WarehouseColumn[]): number {
  const hints = scaleHintLayout(columns).solo;
  return ORDINAL_WIDTH + columns.reduce((sum, column, index) => sum + columnWidthFloor(column, hints[index], index), 0);
}

export function WarehouseSampleGrid({ columns, rows, shape, fitted, width, version, sorting, onSortingChange, sortable, stabilizedDefault, sampleBasisColumns = columns }: { columns: WarehouseColumn[]; rows: WarehouseRow[]; shape: SampleShape; fitted: boolean; width: number; version: unknown; sorting: SortingState; onSortingChange: React.Dispatch<React.SetStateAction<SortingState>>; sortable: boolean; stabilizedDefault?: boolean; sampleBasisColumns?: WarehouseColumn[] }) {
  const fitWidth = width;
  const forcedOverflow = fitted && width > 0 && fitWidth < minimumFittedWidth(columns);
  const useFitted = fitted && !forcedOverflow;
  const precisionByColumn = useMemo(() => new Map<string, number | null>(columns.map(column => [column.name, numericPrecision(column, rows)])), [columns, rows]);
  const widths = useMemo(() => useFitted ? fittedWidths(columns, rows, fitWidth, precisionByColumn) : expandedWidths(columns, rows, precisionByColumn), [columns, rows, useFitted, fitWidth, precisionByColumn]);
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
  const fittedTableWidth = useMemo(() => ORDINAL_WIDTH + [...widths.values()].reduce((sum, columnWidth) => sum + columnWidth, 0), [widths]);
  const hintLayout = useMemo(() => scaleHintLayout(columns), [columns]);
  const hasSoloHints = hintLayout.solo.some(Boolean);
  const hasScaleTier = hasSoloHints || hintLayout.runs.length > 0;
  const groupStarts = useMemo(() => metricGroupStarts(columns), [columns]);
  const keyColumn = sorting[0]?.id ?? defaultSortColumn(columns);
  return <>
  <TableScrollRegion label="Table rows" maxHeight="max-h-[30rem]" version={version} fadeStart={firstColumnWidth} compact bottomReserve={0}>
      <table style={useFitted ? { width: `${fittedTableWidth}px` } : undefined} className={`border-separate border-spacing-0 text-left text-ui ${useFitted ? "table-fixed" : "w-max"}`}>
      <colgroup><col style={widthStyle(ORDINAL_WIDTH)} />{columns.map(column => <col key={column.name} style={widthStyle(widths.get(column.name))} />)}</colgroup>
      <thead className="sticky top-0 z-20 bg-page">
      {hasScaleTier ? <tr aria-hidden="true">
        <th style={widthStyle(ORDINAL_WIDTH)} className="px-1 pb-0.5 pt-1" />
        {columns.map((column, columnIndex) => {
          const run = hintLayout.runs.find(entry => entry.start === columnIndex);
          const insideRun = hintLayout.runs.some(entry => columnIndex > entry.start && columnIndex < entry.start + entry.length);
          if (insideRun) return null;
          const pinned = columnIndex === 0 && !useFitted;
          const pinnedChrome = pinned ? "sticky left-0 z-30 border-r border-line bg-page" : "";
          const soloHint = hintLayout.solo[columnIndex];
          if (!run && !soloHint) return <th key={column.name} className={`px-2 pb-0.5 pt-1 ${pinnedChrome}`} />;
          if (!run) return <th key={column.name} className={`overflow-hidden whitespace-nowrap border-x border-b border-line-strong px-2 pb-0.5 pt-1 text-center align-bottom text-meta font-medium leading-3 text-ink-2 ${pinnedChrome}`}>{soloHint}</th>;
          return <th key={column.name} colSpan={run.length} className={`overflow-hidden whitespace-nowrap border-x border-b border-line-strong px-2 pb-0.5 pt-1 text-center align-bottom text-meta font-medium leading-3 text-ink-2 ${pinnedChrome}`}>{run.hint}</th>;
        })}
      </tr> : null}
      {table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id}>
        <th scope="col" aria-label="Row position" style={widthStyle(ORDINAL_WIDTH)} className={`border-b border-line-strong px-1 ${hasScaleTier ? "pb-1 pt-0.5" : "py-1"} text-center align-bottom font-head text-meta font-semibold text-ink-3`}><span aria-hidden="true">#</span></th>
        {headerGroup.headers.map((header, columnIndex) => {
        const meta = header.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const pinned = columnIndex === 0 && !useFitted;
        const activeSort = sorting.find(entry => entry.id === column.name);
        const sorted: false | "asc" | "desc" = sortable && activeSort ? (activeSort.desc ? "desc" : "asc") : false;
        const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : sortable ? "none" : undefined;
        const labelContent = <span className={`flex w-full min-w-0 items-center gap-1 whitespace-nowrap leading-4 ${numeric ? "justify-end text-right" : "justify-start text-left"}`}>
          <span className="min-w-0 truncate">{columnLabel(column)}</span>
          {sortable && sorted ? <SortCaret direction={sorted} /> : null}
        </span>;
        const tooltip = headerTooltip(column);
        const expansion = metricExpansion(column);
        const accessibleLabel = expansion ?? columnLabel(column);
        const rawHint = columnScaleHint(column);
        const buttonLabel = rawHint && !scaleIsInExpansion(expansion, rawHint) ? `${accessibleLabel}, ${scaleDescription(rawHint)}` : expansion ? accessibleLabel : undefined;
        const sortControl = <button type="button" aria-label={buttonLabel} onClick={() => onSortingChange(current => nextSortingState(current, column, numeric))} className="group/sort relative flex min-h-0 w-full min-w-0 cursor-pointer touch-manipulation rounded-sm py-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {labelContent}
          {!sorted ? <HoverSortHint numeric={numeric} /> : null}
        </button>;
        const priority = keyColumn === column.name;
        const groupStart = groupStarts[columnIndex];
        const priorityChrome = `${priority ? "bg-surface" : ""}${groupStart ? " border-l border-ink-3/30 pl-4" : ""}`;
        return <th key={header.id} scope="col" aria-sort={ariaSort} aria-label={buttonLabel} className={`border-b border-line-strong px-2 ${hasScaleTier ? "pb-1 pt-0.5" : "py-1"} align-bottom font-head text-meta font-semibold ${sorted ? "text-accent-ink" : priority ? "text-ink" : "text-ink-2"} ${numeric ? "text-right" : "text-left"} ${priorityChrome} ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`}>
          {sortable ? tooltip ? <Tooltip content={tooltip} side="bottom" align={numeric ? "end" : "start"} sideOffset={5}>{sortControl}</Tooltip> : sortControl : labelContent}
        </th>;
      })}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map((row, rowIndex) => {
        const lowSample = rowIsLowSample(row.original, sampleKey);
        return <tr key={row.id} className="group transition-colors motion-reduce:transition-none hover:bg-hover">
          <td style={widthStyle(ORDINAL_WIDTH)} className={`border-b border-line px-1 py-2 text-center text-meta tabular-nums text-ink-3 transition-colors motion-reduce:transition-none`}>{rowIndex + 1}</td>
          {row.getAllCells().map((cell, columnIndex) => {
        const meta = cell.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const raw = cell.getValue();
        const cellWidth = widths.get(column.name);
        const pinned = columnIndex === 0 && !useFitted;
        const precision = precisionByColumn.get(column.name) ?? null;
        const titled = numeric && typeof raw === "number" ? fmtCell(displayNumber(raw, column, precision).value, displayNumber(raw, column, precision).precision) : fmtCell(raw);
        const priority = keyColumn === column.name;
        const groupStart = groupStarts[columnIndex];
        const priorityChrome = `${priority ? "bg-surface group-hover:bg-hover-2" : ""}${groupStart ? " border-l border-ink-3/30 pl-4" : ""}`;
        return <td key={cell.id} style={widthStyle(cellWidth)} className={`${pinned ? "sticky left-0 z-10 border-r border-line bg-page group-hover:bg-hover" : "relative"} border-b border-line truncate whitespace-nowrap px-2 py-2 transition-colors motion-reduce:transition-none ${priorityChrome} ${numeric ? "ds-data-cell text-right text-ink" : "text-ink-2"}`} title={titled}>
          <span className="relative">{cellContent(raw, column, shape, numeric, precision, lowSample)}</span>
        </td>;
      })}</tr>;
      })}</tbody>
      </table>
  </TableScrollRegion>
  </>;
}
