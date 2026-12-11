"use client";

import { useMemo } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { columnSizingFeature, createColumnHelper, metaHelper, rowSortingFeature, tableFeatures, useTable, type SortingState } from "@tanstack/react-table";
import type { WarehouseColumn } from "@/lib/warehouse";
import { columnDecimalPrecision, columnFullLabel, columnGroupLabel, columnLabel, columnScaleHint, fmtCell, isFractionUnit, isIdColumn, isNumericType } from "./format";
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

function hintNeed(column: WarehouseColumn): number {
  const hint = columnScaleHint(column);
  return hint ? hint.length * 5.8 + 16 : 0;
}

function columnNeed(column: WarehouseColumn, rows: WarehouseRow[], precision: number | null): number {
  const cellLength = cellContentLength(column, rows, precision);
  const headerLength = Math.max(columnLabel(column).length * 7.4 + 15, hintNeed(column));
  const contentLength = Math.max(headerLength, Math.min(cellLength, 24) * 7.1);
  let width = contentLength + 26;
  if (isNumericType(column.type)) width = Math.max(width, 68);
  return width;
}

const NUMERIC_PITCH_CAP = 96;
const NUMERIC_PITCH_MIN = 68;
const NUMERIC_LABEL_CAP = 92;
const TEXT_WIDTH_CAP = 240;

function contentWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>): Map<string, number> {
  let pitch = NUMERIC_PITCH_MIN;
  columns.forEach(column => {
    if (!isNumericType(column.type)) return;
    const cellLength = cellContentLength(column, rows, precisionByColumn.get(column.name) ?? null);
    pitch = Math.max(pitch, Math.min(NUMERIC_PITCH_CAP, Math.min(cellLength, 24) * 7.1 + 26));
  });
  const widths = columns.map(column => {
    const need = columnNeed(column, rows, precisionByColumn.get(column.name) ?? null);
    if (!isNumericType(column.type)) return Math.min(TEXT_WIDTH_CAP, need);
    const headerNeed = Math.max(Math.min(NUMERIC_LABEL_CAP, columnLabel(column).length * 7.4 + 15 + 26), hintNeed(column));
    return headerNeed > pitch + 6 ? headerNeed : pitch;
  });
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

function fittedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], availableWidth: number, precisionByColumn: Map<string, number | null>): Map<string, number> {
  if (availableWidth < 100) return new Map();
  const content = contentWidths(columns, rows, precisionByColumn);
  const widths = columns.map(column => content.get(column.name) ?? 96);
  const totalNeed = widths.reduce((sum, need) => sum + need, 0);
  const available = Math.max(320, availableWidth - 1);
  if (totalNeed <= available) return content;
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

function expandedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>): Map<string, number> {
  const content = contentWidths(columns, rows, precisionByColumn);
  return new Map(columns.map((column, index) => {
    const minimum = index === 0 ? 176 : 84;
    return [column.name, Math.min(280, Math.max(minimum, content.get(column.name) ?? minimum))];
  }));
}

type GroupCell = { kind: "start"; label: string; span: number } | { kind: "covered" } | { kind: "empty" };

function groupCells(columns: WarehouseColumn[]): GroupCell[] {
  const cells: GroupCell[] = columns.map(() => ({ kind: "empty" }));
  let index = 0;
  while (index < columns.length) {
    const label = columnGroupLabel(columns[index]);
    if (!label) {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < columns.length && columnGroupLabel(columns[end]) === label) end += 1;
    if (end - index >= 2) {
      cells[index] = { kind: "start", label, span: end - index };
      for (let cover = index + 1; cover < end; cover += 1) cells[cover] = { kind: "covered" };
    }
    index = end;
  }
  return cells;
}

function compareCellValues(valueA: unknown, valueB: unknown): number {
  if (typeof valueA === "number" && typeof valueB === "number") return valueA - valueB;
  return String(valueA).localeCompare(String(valueB), undefined, { numeric: true, sensitivity: "base" });
}

function sortWarehouseRows(rows: WarehouseRow[], sorting: SortingState): WarehouseRow[] {
  if (!sorting.length) return rows;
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
  if (value > 0) return "text-green";
  if (value < 0) return "text-red";
  return "text-ink";
}

const CONTEXT_COLUMN_RE = /^(gp|g|gs|games|games_played|games_started|min|mpg|minutes|minutes_per_game|age|w|l|wins|losses)$/i;

function cellContent(raw: unknown, column: WarehouseColumn, shape: SampleShape, numeric: boolean, precision: number | null): React.ReactNode {
  if (raw == null) return <span className="text-ink-3">-</span>;
  if (numeric && typeof raw === "number" && isIdColumn(column.name)) return <span className="font-mono text-ink-3">{String(raw)}</span>;
  if (!numeric && column.name === shape.playerNameCol && typeof raw === "string") return <span className="font-medium text-ink">{raw}</span>;
  if (!numeric && shape.teamCols.has(column.name) && typeof raw === "string") return <span className="text-ink-3">{raw}</span>;
  if (numeric && typeof raw === "number") {
    const display = displayNumber(raw, column, precision);
    const signed = isSignedMetricColumn(column.name);
    const formatted = fmtCell(display.value, isIdColumn(column.name) ? null : display.precision);
    const text = signed && display.value > 0 ? `+${formatted}` : formatted;
    const tone = signed ? signedTone(display.value) : CONTEXT_COLUMN_RE.test(column.name) ? "text-ink-2" : "text-ink";
    return <span className={`tabular-nums ${tone}`}>{text}</span>;
  }
  return fmtCell(raw);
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

export function WarehouseSampleGrid({ columns, rows, shape, fitted, width, tableName, version, sorting, onSortingChange, sortable }: { columns: WarehouseColumn[]; rows: WarehouseRow[]; shape: SampleShape; fitted: boolean; width: number; tableName: string; version: unknown; sorting: SortingState; onSortingChange: React.Dispatch<React.SetStateAction<SortingState>>; sortable: boolean }) {
  const fitWidth = width;
  const forcedOverflow = fitted && width > 0 && fitWidth < columns.length * 72;
  const useFitted = fitted && !forcedOverflow;
  const precisionByColumn = useMemo(() => new Map<string, number | null>(columns.map(column => [column.name, isNumericType(column.type) ? columnDecimalPrecision(rows.map(row => row[column.name])) : null])), [columns, rows]);
  const widths = useMemo(() => useFitted ? fittedWidths(columns, rows, fitWidth, precisionByColumn) : expandedWidths(columns, rows, precisionByColumn), [columns, rows, useFitted, fitWidth, precisionByColumn]);
  const tableColumns = useMemo(() => columnHelper.columns(columns.map(column => columnHelper.accessor(row => row[column.name], {
    id: column.name,
    header: columnLabel(column),
    meta: { warehouseColumn: column, numeric: isNumericType(column.type) },
    size: widths.get(column.name) ?? 120,
    sortDescFirst: isNumericType(column.type),
    sortUndefined: "last",
  }))), [columns, widths]);
  const sortedRows = useMemo(() => sortWarehouseRows(rows, sorting), [rows, sorting]);
  const table = useTable({ features: gridFeatures, columns: tableColumns, data: sortedRows, getRowId, state: { sorting }, onSortingChange, manualSorting: true, autoResetSorting: false });
  const firstColumnWidth = useFitted ? 0 : widths.get(columns[0]?.name ?? "") ?? 176;
  const fittedTableWidth = useMemo(() => [...widths.values()].reduce((sum, columnWidth) => sum + columnWidth, 0), [widths]);
  const groups = useMemo(() => groupCells(columns), [columns]);
  const hasGroups = groups.some(cell => cell.kind === "start");
  return <TableScrollRegion label={`${tableName} sample rows`} maxHeight="max-h-[30rem]" version={version} fadeStart={firstColumnWidth} snapRows bottomReserve={0}>
    <div className="pb-5">
      <table style={useFitted ? { width: `${fittedTableWidth}px` } : undefined} className={`border-separate border-spacing-0 text-left text-meta ${useFitted ? "table-fixed" : "w-max"}`}>
      <colgroup>{columns.map(column => <col key={column.name} style={widthStyle(widths.get(column.name))} />)}</colgroup>
      <thead className="sticky top-0 z-20 bg-page">
      {hasGroups ? <tr>{columns.map((column, columnIndex) => {
        const cell = groups[columnIndex];
        if (cell.kind === "covered") return null;
        const pinned = columnIndex === 0 && !useFitted;
        const pinnedClass = pinned ? "sticky left-0 z-30 border-r border-line bg-page" : "";
        if (cell.kind === "start") return <th key={column.name} scope="colgroup" colSpan={cell.span} className="border-b border-line px-2 pt-1 text-center font-normal leading-4 text-ink-3">{cell.label}</th>;
        return <td key={column.name} className={`border-b border-line px-2 pt-1 ${pinnedClass}`} />;
      })}</tr> : null}
      {table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id}>{headerGroup.headers.map((header, columnIndex) => {
        const meta = header.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const pinned = columnIndex === 0 && !useFitted;
        const activeSort = sorting.find(entry => entry.id === column.name);
        const sorted: false | "asc" | "desc" = sortable && activeSort ? (activeSort.desc ? "desc" : "asc") : false;
        const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : sortable ? "none" : undefined;
        const hint = columnScaleHint(column);
        const labelContent = <span className={`flex w-full min-w-0 flex-col ${numeric ? "items-end" : "items-start"}`}>
          <span className={`flex w-full min-w-0 items-center gap-1 whitespace-nowrap ${numeric ? "justify-end" : "justify-start"}`}>
            <span className="min-w-0 truncate">{columnLabel(column)}</span>
            {sortable && sorted ? <SortCaret direction={sorted} /> : null}
          </span>
          {hint ? <span className="whitespace-nowrap font-normal leading-4 text-ink-3">{hint}</span> : null}
        </span>;
        return <th key={header.id} scope="col" title={columnFullLabel(column)} aria-label={columnFullLabel(column)} aria-sort={ariaSort} className={`border-b border-line-strong px-2 py-1 align-bottom font-head font-semibold text-ink-2 ${numeric ? "text-right" : "text-left"} ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`}>
          {sortable ? <button type="button" onClick={() => onSortingChange(current => nextSortingState(current, column, numeric))} className="group/sort relative flex w-full cursor-pointer touch-manipulation rounded-sm py-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            {labelContent}
            {!sorted ? <HoverSortHint numeric={numeric} /> : null}
          </button> : labelContent}
        </th>;
      })}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(row => <tr key={row.id} className="hover:bg-hover/60">{row.getAllCells().map((cell, columnIndex) => {
        const meta = cell.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const raw = cell.getValue();
        const cellWidth = widths.get(column.name);
        const pinned = columnIndex === 0 && !useFitted;
        const precision = precisionByColumn.get(column.name) ?? null;
        const titled = numeric && typeof raw === "number" ? fmtCell(displayNumber(raw, column, precision).value, displayNumber(raw, column, precision).precision) : fmtCell(raw);
        return <td key={cell.id} style={widthStyle(cellWidth)} className={`${pinned ? "sticky left-0 z-10 border-r border-line bg-page" : "relative"} truncate whitespace-nowrap border-b border-line px-2 py-1 ${numeric ? "text-right tabular-nums text-ink" : "text-ink-2"}`} title={titled}>
          <span className="relative">{cellContent(raw, column, shape, numeric, precision)}</span>
        </td>;
      })}</tr>)}</tbody>
      </table>
    </div>
  </TableScrollRegion>;
}
