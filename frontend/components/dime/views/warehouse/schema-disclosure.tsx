import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { ChevronDown } from "lucide-react";
import { DataState } from "@/components/ds/DataState";
import { TableScrollRegion } from "./scroll-region";

export function SchemaDisclosure({ detail, schemaColumns, schemaHasNotes, query }: { detail: TableDetail; schemaColumns: WarehouseColumn[]; schemaHasNotes: boolean; query: string }) {
  return <details className="group relative">
    <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-control px-2 text-meta font-medium text-ink-2 transition-colors duration-100 hover:bg-hover-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
      <ChevronDown width={11} height={11} strokeWidth={2.2} className="-rotate-90 text-ink-3 transition-transform duration-150 group-open:rotate-0 motion-reduce:transition-none" />
      <span className="font-head text-ui">Schema</span>
      {query.trim() ? <span className="font-normal text-ink-3">{schemaColumns.length} of {detail.columns.length} columns matching search</span> : null}
    </summary>
    <div className="absolute left-0 top-full z-40 mt-1 w-[42rem] max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-3 shadow-overlay">
      {schemaColumns.length ? <TableScrollRegion label={`${detail.table} schema`} maxHeight="max-h-80" version={schemaColumns.length}>
        <table className="w-full border-separate border-spacing-0 text-left text-meta">
          <thead className="sticky top-0 z-10 bg-surface"><tr><th scope="col" className="sticky left-0 z-30 border-b border-line-strong border-r border-line bg-surface py-1.5 pr-3 text-left font-normal text-ink-2">Column</th><th scope="col" className="border-b border-line-strong px-3 py-1.5 text-left font-normal text-ink-2">Type</th><th scope="col" className="border-b border-line-strong px-3 py-1.5 text-left font-normal text-ink-2">Declared unit</th>{schemaHasNotes ? <th scope="col" className="border-b border-line-strong py-1.5 pl-3 text-left font-normal text-ink-2">Metadata note</th> : null}</tr></thead>
          <tbody>{schemaColumns.map(column => <tr key={column.name} className="hover:bg-hover/60"><td className="sticky left-0 z-10 whitespace-nowrap border-b border-line border-r border-line bg-surface py-1 pr-3 font-mono text-ink">{column.name}</td><td className="whitespace-nowrap border-b border-line px-3 py-1 font-mono tabular-nums text-ink-2">{column.type}</td><td className="border-b border-line px-3 py-1 text-ink-2">{column.unit || <span className="text-ink-3">—</span>}</td>{schemaHasNotes ? <td className="max-w-md border-b border-line py-1 pl-3 text-ink-3">{column.note ?? ""}</td> : null}</tr>)}</tbody>
        </table>
      </TableScrollRegion> : <DataState tone="absent" label="No columns match this search" />}
    </div>
  </details>;
}
