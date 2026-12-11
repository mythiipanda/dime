"use client";

import { useMemo } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { columnSizingFeature, createColumnHelper, metaHelper, rowSortingFeature, tableFeatures, useTable, type SortingState } from "@tanstack/react-table";
import type { WarehouseColumn } from "@/lib/warehouse";
import { playerHeadshotUrl } from "@/lib/team-colors";
import { columnDecimalPrecision, columnFullLabel, columnLabel, fmtCell, isFractionUnit, isIdColumn, isNumericType, isPercentUnit } from "./format";
import { TableScrollRegion } from "./scroll-region";

export type WarehouseRow = Record<string, unknown>;

export type SampleShape = {
  playerIdCol: string | null;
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

function PlayerCell({ id, name }: { id: unknown; name: string }) {
  const url = playerHeadshotUrl(id);
  return <span className="flex min-w-0 items-center gap-2">
    {url ? <img src={url} alt="" loading="lazy" width={30} height={20} className="h-5 w-[30px] shrink-0 rounded bg-inset object-cover object-top" onError={event => { (event.target as HTMLImageElement).style.display = "none"; }} /> : null}
    <span className="min-w-0 truncate text-ink">{name}</span>
  </span>;
}

const COMPACT_UNITS: Record<string, string> = {
  games_played: "g",
  games: "g",
  minutes_per_game: "mpg",
  minutes: "min",
  years: "yrs",
};

function compactUnit(unit: string | null | undefined): string {
  if (!unit) return "";
  if (isPercentUnit(unit)) return "";
  const normalized = unit.trim().toLowerCase();
  return COMPACT_UNITS[normalized] ?? normalized.replace(/_per_/g, "/").replace(/_/g, " ");
}

function unitText(column: WarehouseColumn): string {
  return compactUnit(column.unit);
}

function columnNeed(column: WarehouseColumn, rows: WarehouseRow[], shape: SampleShape, precision: number | null): number {
  let cellLength = 0;
  rows.forEach(row => {
    const value = row[column.name];
    if (value != null) cellLength = Math.max(cellLength, fmtCell(value, precision).length);
  });
  const unit = unitText(column);
  const headerLength = columnLabel(column).length * 7.4 + (unit ? unit.length * 6.4 + 12 : 0) + 15;
  const contentLength = Math.max(headerLength, Math.min(cellLength, 24) * 7.1);
  let width = contentLength + 26;
  if (column.name === shape.playerNameCol) width += 38;
  if (isNumericType(column.type)) width = Math.min(120, Math.max(width, 68));
  return width;
}

function fittedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], shape: SampleShape, availableWidth: number, precisionByColumn: Map<string, number | null>): Map<string, number> {
  if (availableWidth < 100) return new Map();
  const needs = columns.map(column => columnNeed(column, rows, shape, precisionByColumn.get(column.name) ?? null));
  const totalNeed = needs.reduce((sum, need) => sum + need, 0);
  const available = Math.max(320, availableWidth - 1);
  if (totalNeed >= available) {
    const scale = available / totalNeed;
    return new Map(columns.map((column, index) => [column.name, Math.max(64, needs[index] * scale)]));
  }
  const widths = [...needs];
  const growthCaps = needs.map((need, index) => need + (index === 0 ? 28 : 40));
  let slack = available - totalNeed;
  for (let round = 0; round < 32 && slack > 0.5; round += 1) {
    const open = widths.map((width, index) => growthCaps[index] - width > 0.5 ? index : -1).filter(index => index >= 0);
    if (!open.length) break;
    const share = slack / open.length;
    let consumed = 0;
    open.forEach(index => {
      const grow = Math.min(share, growthCaps[index] - widths[index]);
      widths[index] += grow;
      consumed += grow;
    });
    if (consumed <= 0) break;
    slack -= consumed;
  }
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

export function countFittingColumns(columns: WarehouseColumn[], rows: WarehouseRow[], shape: SampleShape, width: number, minimum: number): number {
  if (width < 100) return minimum;
  const budget = Math.max(320, width - 4);
  let used = 0;
  let count = 0;
  for (const column of columns) {
    const precision = isNumericType(column.type) ? columnDecimalPrecision(rows.map(row => row[column.name])) : null;
    const need = columnNeed(column, rows, shape, precision);
    if (count >= minimum && used + need > budget) break;
    used += need;
    count += 1;
  }
  return Math.max(count, minimum);
}

function widthStyle(width: number | undefined): React.CSSProperties | undefined {
  return width ? { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` } : undefined;
}

function expandedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], shape: SampleShape, precisionByColumn: Map<string, number | null>): Map<string, number> {
  return new Map(columns.map((column, index) => {
    const need = columnNeed(column, rows, shape, precisionByColumn.get(column.name) ?? null);
    const minimum = index === 0 ? 176 : 84;
    return [column.name, Math.min(280, Math.max(minimum, need))];
  }));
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

function cellContent(raw: unknown, column: WarehouseColumn, row: WarehouseRow, shape: SampleShape, numeric: boolean, precision: number | null): React.ReactNode {
  if (raw == null) return <span className="text-ink-3">-</span>;
  if (numeric && typeof raw === "number" && isIdColumn(column.name)) return <span className="font-mono text-ink-3">{String(raw)}</span>;
  if (!numeric && column.name === shape.playerNameCol && typeof raw === "string") return <PlayerCell id={shape.playerIdCol ? row[shape.playerIdCol] : null} name={raw} />;
  if (numeric && typeof raw === "number") {
    const display = displayNumber(raw, column, precision);
    const signed = isSignedMetricColumn(column.name);
    const formatted = fmtCell(display.value, isIdColumn(column.name) ? null : display.precision);
    const text = signed && display.value > 0 ? `+${formatted}` : formatted;
    return <span className={`text-ui font-medium leading-none tabular-nums ${signed ? signedTone(display.value) : "text-ink"}`}>{text}</span>;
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
  const widths = useMemo(() => useFitted ? fittedWidths(columns, rows, shape, fitWidth, precisionByColumn) : expandedWidths(columns, rows, shape, precisionByColumn), [columns, rows, shape, useFitted, fitWidth, precisionByColumn]);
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
  return <TableScrollRegion label={`${tableName} sample rows`} maxHeight="max-h-[30rem]" version={version} fadeStart={firstColumnWidth} clampY={false}>
    <table style={useFitted ? { width: `${fittedTableWidth}px` } : undefined} className={`border-separate border-spacing-0 text-left text-meta ${useFitted ? "table-fixed" : "w-max"}`}>
      <thead className="sticky top-0 z-20 bg-page">{table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id}>{headerGroup.headers.map((header, columnIndex) => {
        const meta = header.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const cellWidth = widths.get(column.name);
        const pinned = columnIndex === 0 && !useFitted;
        const unit = unitText(column);
        const activeSort = sorting.find(entry => entry.id === column.name);
        const sorted: false | "asc" | "desc" = sortable && activeSort ? (activeSort.desc ? "desc" : "asc") : false;
        const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : sortable ? "none" : undefined;
        const unitFits = Boolean(unit) && (!cellWidth || cellWidth - 18 >= (unit?.length ?? 0) * 6.4 + 28);
        const labelContent = <span className={`flex w-full min-w-0 items-center gap-1 whitespace-nowrap ${numeric ? "justify-end" : "justify-start"}`}>
          <span className="min-w-0 truncate">{columnLabel(column)}</span>
          {unitFits ? <span className="shrink-0 font-ui text-meta font-normal normal-case leading-none tracking-normal text-ink-3">{unit}</span> : null}
          {sortable && sorted ? <SortCaret direction={sorted} /> : null}
        </span>;
        return <th key={header.id} scope="col" style={widthStyle(cellWidth)} title={columnFullLabel(column)} aria-label={columnFullLabel(column)} aria-sort={ariaSort} className={`border-b border-line-strong px-2 py-1.5 align-bottom font-head font-semibold text-ink-2 ${numeric ? "text-right" : "text-left"} ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`}>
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
          <span className="relative">{cellContent(raw, column, row.original, shape, numeric, precision)}</span>
        </td>;
      })}</tr>)}</tbody>
    </table>
  </TableScrollRegion>;
}
