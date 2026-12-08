"use client";

import { useMemo } from "react";
import { columnSizingFeature, createColumnHelper, metaHelper, tableFeatures, useTable } from "@tanstack/react-table";
import type { WarehouseColumn } from "@/lib/warehouse";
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

function columnNeed(column: WarehouseColumn, rows: WarehouseRow[], shape: SampleShape, precision: number | null): number {
  let cellLength = 0;
  rows.forEach(row => {
    const value = row[column.name];
    if (value != null) cellLength = Math.max(cellLength, fmtCell(value, precision).length);
  });
  const metaLength = (column.unit ?? "").length;
  const contentLength = Math.max(columnLabel(column).length * 7.4, Math.min(cellLength, 24) * 7.1, metaLength * 6.4);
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
  const numericIndexes = columns.map((column, index) => isNumericType(column.type) ? index : -1).filter(index => index >= 0);
  const growth = numericIndexes.length ? numericIndexes : columns.map((_, index) => index);
  const growthNeed = growth.reduce((sum, index) => sum + needs[index], 0);
  return new Map(columns.map((column, index) => {
    const share = growth.includes(index) && growthNeed > 0 ? extra * (needs[index] / growthNeed) : 0;
    return [column.name, needs[index] + share];
  }));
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

function columnMetaText(column: WarehouseColumn): string {
  return column.unit ?? "";
}

export function WarehouseSampleGrid({ columns, rows, shape, fitted, width, tableName, version }: { columns: WarehouseColumn[]; rows: WarehouseRow[]; shape: SampleShape; fitted: boolean; width: number; tableName: string; version: unknown }) {
  const forcedOverflow = fitted && width > 0 && width < columns.length * 72;
  const useFitted = fitted && !forcedOverflow;
  const precisionByColumn = useMemo(() => new Map<string, number | null>(columns.map(column => [column.name, isNumericType(column.type) ? columnDecimalPrecision(rows.map(row => row[column.name])) : null])), [columns, rows]);
  const widths = useMemo(() => useFitted ? fittedWidths(columns, rows, shape, width, precisionByColumn) : expandedWidths(columns, rows, shape, precisionByColumn), [columns, rows, shape, useFitted, width, precisionByColumn]);
  const tableColumns = useMemo(() => columnHelper.columns(columns.map(column => columnHelper.accessor(row => row[column.name], {
    id: column.name,
    header: columnLabel(column),
    meta: { warehouseColumn: column, numeric: isNumericType(column.type) },
    size: widths.get(column.name) ?? 120,
  }))), [columns, widths]);
  const table = useTable({ features: gridFeatures, columns: tableColumns, data: rows, getRowId });
  const anyUnits = columns.some(column => Boolean(column.unit));
  const firstColumnWidth = useFitted ? 0 : widths.get(columns[0]?.name ?? "") ?? 176;
  return <TableScrollRegion label={`${tableName} sample rows`} maxHeight="max-h-[30rem]" version={version} fadeStart={firstColumnWidth} clampY={false}>
    <table className={`border-separate border-spacing-0 text-left text-meta ${useFitted ? "w-full table-fixed" : "w-max min-w-full"}`}>
      <thead className="sticky top-0 z-20 bg-page">{table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id}>{headerGroup.headers.map((header, columnIndex) => {
        const meta = header.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const cellWidth = widths.get(column.name);
        const pinned = columnIndex === 0 && !useFitted;
        return <th key={header.id} scope="col" style={widthStyle(cellWidth)} title={columnFullLabel(column)} aria-label={columnFullLabel(column)} className={`border-b border-line-strong px-2 py-2 align-top font-head font-semibold text-ink-2 ${numeric ? "text-right" : "text-left"} ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`}>
          <span className={`flex min-w-0 flex-col gap-0.5 ${numeric ? "items-end" : "items-start"}`}>
            <span className={`${useFitted ? "break-words" : "whitespace-nowrap"}`}>{columnLabel(column)}</span>
            {anyUnits ? <span className="max-w-full truncate font-ui font-normal normal-case tracking-normal text-ink-3" title={column.unit ? `${column.type} · ${column.unit}` : column.type}>{columnMetaText(column) || " "}</span> : null}
          </span>
        </th>;
      })}</tr>)}</thead>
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
      })}</tr>)}</tbody>
    </table>
  </TableScrollRegion>;
}
