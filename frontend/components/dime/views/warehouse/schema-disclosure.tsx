import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { DataState } from "@/components/ds/DataState";
import { TableScrollRegion } from "./scroll-region";

export function SchemaTable({ detail, schemaColumns, schemaHasNotes }: { detail: TableDetail; schemaColumns: WarehouseColumn[]; schemaHasNotes: boolean }) {
  if (!schemaColumns.length) return <DataState tone="absent" label="No columns match this search" />;
  return <TableScrollRegion label={`${detail.table} schema`} maxHeight="max-h-72" version={schemaColumns.length}>
    <table className="w-full border-separate border-spacing-0 text-left text-meta">
      <thead className="sticky top-0 z-10 bg-surface"><tr><th scope="col" className="sticky left-0 z-30 border-b border-line-strong border-r border-line bg-surface py-1.5 pr-3 text-left font-normal text-ink-2">Column</th><th scope="col" className="border-b border-line-strong px-3 py-1.5 text-left font-normal text-ink-2">Type</th><th scope="col" className="border-b border-line-strong px-3 py-1.5 text-left font-normal text-ink-2">Declared unit</th>{schemaHasNotes ? <th scope="col" className="border-b border-line-strong py-1.5 pl-3 text-left font-normal text-ink-2">Metadata note</th> : null}</tr></thead>
      <tbody>{schemaColumns.map(column => <tr key={column.name} className="hover:bg-hover/60"><td className="sticky left-0 z-10 whitespace-nowrap border-b border-line border-r border-line bg-surface py-1 pr-3 font-mono text-ink">{column.name}</td><td className="whitespace-nowrap border-b border-line px-3 py-1 font-mono tabular-nums text-ink-2">{column.type}</td><td className="border-b border-line px-3 py-1 text-ink-2">{column.unit || <span className="text-ink-3">—</span>}</td>{schemaHasNotes ? <td className="max-w-md border-b border-line py-1 pl-3 text-ink-3">{column.note ?? ""}</td> : null}</tr>)}</tbody>
    </table>
  </TableScrollRegion>;
}
