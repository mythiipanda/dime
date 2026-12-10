"use client";

import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { columnSizingFeature, createColumnHelper, metaHelper, tableFeatures, useTable } from "@tanstack/react-table";
import type { WarehouseColumn } from "@/lib/warehouse";
import { Button } from "@/components/ds/Button";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { columnDecimalPrecision, columnFullLabel, columnLabel, fmtCell, isIdColumn, isNumericType } from "./format";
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
  columnMeta: metaHelper<GridColumnMeta>(),
});
const columnHelper = createColumnHelper<typeof gridFeatures, WarehouseRow>();
const getRowId = (_row: WarehouseRow, index: number) => String(index);

function PlayerCell({ id, name }: { id: unknown; name: string }) {
  const url = playerHeadshotUrl(id);
  return <span className="flex min-w-0 items-center gap-2">
    {url ? <img src={url} alt="" loading="lazy" width={30} height={22} className="h-[22px] w-[30px] shrink-0 rounded bg-inset object-cover object-top" onError={event => { (event.target as HTMLImageElement).style.display = "none"; }} /> : null}
    <span className="min-w-0 truncate font-medium text-ink">{name}</span>
  </span>;
}

function TeamCell({ value }: { value: string }) {
  const color = teamColor(value);
  return <span className="inline-flex items-center gap-1.5">
    {color ? <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} /> : null}
    {value}
  </span>;
}

const COMPACT_UNITS: Record<string, string> = {
  fraction_0_1: "0–1",
  games_played: "games",
  minutes_per_game: "min/game",
  pct: "%",
  percent: "%",
  years: "yrs",
};

function compactUnit(unit: string | null | undefined): string {
  if (!unit) return "";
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
  const headerLength = Math.max(columnLabel(column).length * 7.4, unit ? unit.length * 6.4 : 0);
  const contentLength = Math.max(headerLength, Math.min(cellLength, 24) * 7.1);
  let width = contentLength + 26;
  if (column.name === shape.playerNameCol) width += 38;
  if (shape.teamCols.has(column.name)) width += 18;
  if (isNumericType(column.type)) width = Math.max(width, 82);
  return width;
}

function fittedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], shape: SampleShape, availableWidth: number, precisionByColumn: Map<string, number | null>): Map<string, number> {
  if (availableWidth < 100) return new Map();
  const needs = columns.map(column => columnNeed(column, rows, shape, precisionByColumn.get(column.name) ?? null));
  const totalNeed = needs.reduce((sum, need) => sum + need, 0);
  const available = Math.max(320, availableWidth - 4);
  if (totalNeed >= available) {
    const scale = available / totalNeed;
    return new Map(columns.map((column, index) => [column.name, Math.max(58, needs[index] * scale)]));
  }
  const extra = available - totalNeed;
  return new Map(columns.map((column, index) => [column.name, needs[index] + extra * (needs[index] / totalNeed)]));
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

function cellContent(raw: unknown, column: WarehouseColumn, row: WarehouseRow, shape: SampleShape, numeric: boolean, precision: number | null): React.ReactNode {
  if (raw == null) return <span className="text-ink-3">-</span>;
  if (numeric && typeof raw === "number" && isIdColumn(column.name)) return <span className="font-mono text-ink-3">{String(raw)}</span>;
  if (!numeric && shape.teamCols.has(column.name) && typeof raw === "string" && teamColor(raw)) return <TeamCell value={raw} />;
  if (!numeric && column.name === shape.playerNameCol && typeof raw === "string") return <PlayerCell id={shape.playerIdCol ? row[shape.playerIdCol] : null} name={raw} />;
  if (numeric && typeof raw === "number") return <span className="text-ui font-medium leading-none tabular-nums text-ink-2">{fmtCell(raw, isIdColumn(column.name) ? null : precision)}</span>;
  return fmtCell(raw);
}

export const SAMPLE_CONTINUATION_WIDTH = 56;

export function WarehouseSampleGrid({ columns, rows, shape, fitted, width, tableName, version, hiddenColumns = 0, continuationColumn = null, onExpandColumns }: { columns: WarehouseColumn[]; rows: WarehouseRow[]; shape: SampleShape; fitted: boolean; width: number; tableName: string; version: unknown; hiddenColumns?: number; continuationColumn?: WarehouseColumn | null; onExpandColumns?: () => void }) {
  const showContinuation = fitted && hiddenColumns > 0 && !!continuationColumn && !!onExpandColumns;
  const fitWidth = showContinuation ? width - SAMPLE_CONTINUATION_WIDTH : width;
  const forcedOverflow = fitted && width > 0 && fitWidth < columns.length * 72;
  const useFitted = fitted && !forcedOverflow;
  const precisionByColumn = useMemo(() => new Map<string, number | null>(columns.map(column => [column.name, isNumericType(column.type) ? columnDecimalPrecision(rows.map(row => row[column.name])) : null])), [columns, rows]);
  const widths = useMemo(() => useFitted ? fittedWidths(columns, rows, shape, fitWidth, precisionByColumn) : expandedWidths(columns, rows, shape, precisionByColumn), [columns, rows, shape, useFitted, fitWidth, precisionByColumn]);
  const continuationVisible = showContinuation && useFitted;
  const tableColumns = useMemo(() => columnHelper.columns(columns.map(column => columnHelper.accessor(row => row[column.name], {
    id: column.name,
    header: columnLabel(column),
    meta: { warehouseColumn: column, numeric: isNumericType(column.type) },
    size: widths.get(column.name) ?? 120,
  }))), [columns, widths]);
  const table = useTable({ features: gridFeatures, columns: tableColumns, data: rows, getRowId });
  const firstColumnWidth = useFitted ? 0 : widths.get(columns[0]?.name ?? "") ?? 176;
  const continuationNumeric = continuationColumn ? isNumericType(continuationColumn.type) : false;
  const continuationPrecision = useMemo(() => continuationColumn && continuationNumeric ? columnDecimalPrecision(rows.map(row => row[continuationColumn.name])) : null, [continuationColumn, continuationNumeric, rows]);
  return <TableScrollRegion label={`${tableName} sample rows`} maxHeight="max-h-[30rem]" version={version} fadeStart={firstColumnWidth} snapRows bottomReserve={72}>
    <table className={`border-separate border-spacing-0 text-left text-meta ${useFitted ? "w-full table-fixed" : "w-max min-w-full"}`}>
      <thead className="sticky top-0 z-20 bg-page">{table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id}>{headerGroup.headers.map((header, columnIndex) => {
        const meta = header.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const cellWidth = widths.get(column.name);
        const pinned = columnIndex === 0 && !useFitted;
        const unit = unitText(column);
        return <th key={header.id} scope="col" style={widthStyle(cellWidth)} title={columnFullLabel(column)} aria-label={columnFullLabel(column)} className={`border-b border-line-strong px-2 py-2 align-bottom font-head font-semibold text-ink-2 ${numeric ? "text-right" : "text-left"} ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`}>
          <span className={`flex min-w-0 flex-col gap-0.5 ${numeric ? "items-end" : "items-start"}`}>
            <span className={`${useFitted ? "min-w-0 break-words" : "whitespace-nowrap"}`}>{columnLabel(column)}</span>
            {unit ? <span className="shrink-0 font-ui text-meta font-normal normal-case leading-none tracking-normal text-ink-3">{unit}</span> : null}
          </span>
        </th>;
      })}{continuationVisible && continuationColumn ? <th scope="col" style={widthStyle(SAMPLE_CONTINUATION_WIDTH)} aria-label={`${hiddenColumns} more columns hidden`} className="border-b border-l border-line-strong bg-inset/50 px-1 py-1.5 align-bottom">
        <span className="block truncate px-0.5 font-head text-meta font-semibold text-ink-2" title={columnFullLabel(continuationColumn)}>{columnLabel(continuationColumn)}</span>
        <Button variant="secondary" size="xs" onClick={onExpandColumns} title={`Show all columns (${hiddenColumns} more)`} className="mt-1 w-full gap-0.5 rounded-full px-1 text-meta tabular-nums shadow-hairline">+{hiddenColumns}<ChevronRight aria-hidden="true" width={11} height={11} /></Button>
      </th> : null}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(row => <tr key={row.id} className="hover:bg-hover/60">{row.getAllCells().map((cell, columnIndex) => {
        const meta = cell.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const raw = cell.getValue();
        const cellWidth = widths.get(column.name);
        const pinned = columnIndex === 0 && !useFitted;
        return <td key={cell.id} style={widthStyle(cellWidth)} className={`${pinned ? "sticky left-0 z-10 border-r border-line bg-page" : "relative"} truncate whitespace-nowrap border-b border-line px-2 py-1.5 ${numeric ? "text-right tabular-nums text-ink" : "text-ink-2"}`} title={fmtCell(raw)}>
          <span className="relative">{cellContent(raw, column, row.original, shape, numeric, precisionByColumn.get(column.name) ?? null)}</span>
        </td>;
      })}{continuationVisible && continuationColumn ? <td style={widthStyle(SAMPLE_CONTINUATION_WIDTH)} className={`truncate whitespace-nowrap border-b border-l border-line bg-inset/35 px-1 py-1.5 ${continuationNumeric ? "text-right tabular-nums text-ink" : "text-ink-2"}`} title={fmtCell(row.original[continuationColumn.name])}>
        {cellContent(row.original[continuationColumn.name], continuationColumn, row.original, shape, continuationNumeric, continuationPrecision)}
      </td> : null}</tr>)}</tbody>
    </table>
  </TableScrollRegion>;
}
