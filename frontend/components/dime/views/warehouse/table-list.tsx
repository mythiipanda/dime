"use client";

import { useRef } from "react";
import type { WarehouseCatalog, WarehouseTableSummary } from "@/lib/warehouse";
import { DataState } from "@/components/ds/DataState";
import { fmtRows, freshnessLabel } from "./format";
import { tableDisplayName } from "./table-identity";
import { useVerticalOverflowEdges } from "./use-overflow";

function VerticalTableButton({ table, onSelect }: { table: WarehouseTableSummary; onSelect: (name: string) => void }) {
  return <button type="button" onClick={() => onSelect(table.name)} className="relative flex min-h-11 w-full touch-manipulation flex-col justify-center border-t border-line px-3 py-2 text-left transition-colors duration-150 hover:bg-hover/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
    <span className="relative block min-w-0 break-words text-meta font-semibold leading-snug text-ink" title={table.name}>{tableDisplayName(table)}</span>
    <span className="relative mt-1 flex items-baseline justify-between gap-3 text-meta text-ink-2"><span className="min-w-0 truncate">{table.layer === "gold" ? "Gold" : "Silver"} · {table.column_count} columns · {freshnessLabel(table)}</span><span className="shrink-0 tabular-nums text-ink">{fmtRows(table.row_count)}</span></span>
  </button>;
}

export function WarehouseTableList({ catalog, visibleTables, layer, onSelect }: { catalog: WarehouseCatalog; visibleTables: WarehouseTableSummary[]; layer: string; onSelect: (name: string) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  const listEdges = useVerticalOverflowEdges(listRef, visibleTables.length);
  const silverLayer = catalog.layers.silver;
  const goldLayer = catalog.layers.gold;
  return <aside className="relative w-full shrink-0 border-b border-line lg:sticky lg:top-0 lg:w-72 lg:border-b-0 lg:pr-4" aria-label="Warehouse tables">
    <div ref={listRef} style={{ scrollbarWidth: "thin", scrollbarColor: "var(--ink-3) transparent" }} className="max-h-[36dvh] overflow-y-auto overscroll-contain lg:max-h-[calc(100dvh-13rem)]">
      <div className="space-y-0.5 py-3 text-meta text-ink-2">
        <div>{silverLayer ? `${silverLayer.table_count} silver tables` : "Silver layer unavailable"}</div>
        <div>{goldLayer?.available ? `${goldLayer.table_count} gold tables` : "No published gold tables"}</div>
      </div>
      {visibleTables.length ? <ul className="pb-3">{visibleTables.map(table => <li key={table.name}><VerticalTableButton table={table} onSelect={onSelect} /></li>)}</ul> : <div className="px-4 py-8"><DataState tone="absent" label={layer === "gold" ? "No gold tables are present" : "No tables match this search"} detail={layer === "gold" ? "This warehouse does not include a published gold layer." : undefined} /></div>}
    </div>
    <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-8 bg-gradient-to-b from-page to-transparent transition-opacity duration-200 ${listEdges.top ? "opacity-100" : "opacity-0"}`} />
    <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-12 bg-gradient-to-t from-page via-page/85 to-transparent transition-opacity duration-200 ${listEdges.bottom ? "opacity-100" : "opacity-0"}`} />
  </aside>;
}
