"use client";

import { useEffect, useRef } from "react";
import type { WarehouseTableSummary } from "@/lib/warehouse";
import { fmtRows, freshnessLabel } from "./format";

export function WarehouseTableStrip({ tables, selected, onSelect }: { tables: WarehouseTableSummary[]; selected: string | null; onSelect: (name: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!el || !active) return;
    const activeTop = active.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    el.scrollTop = Math.max(0, activeTop - (el.clientHeight - active.clientHeight) / 2);
  }, [selected, tables.length]);
  return <div ref={ref} style={{ scrollbarWidth: "thin", scrollbarColor: "var(--ink-3) transparent" }} className="max-h-40 overflow-y-auto overscroll-contain px-2 pb-2 pt-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:max-h-44" role="region" aria-label="Warehouse table list" tabIndex={0}>
    <ul className="flex flex-wrap items-center gap-1 px-0.5 py-0.5">{tables.map(table => {
      const active = table.name === selected;
      return <li key={table.name}>
        <button type="button" onClick={() => onSelect(table.name)} aria-current={active ? "true" : undefined} title={`${table.name} · ${table.layer} · ${table.column_count} columns · ${freshnessLabel(table)}`} className={`flex min-h-9 touch-manipulation items-baseline gap-2 rounded-control px-3 py-1.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "bg-accent-tint text-accent-ink shadow-hairline" : "text-ink hover:bg-hover/70"}`}>
          <span className="whitespace-nowrap font-mono text-meta font-semibold leading-snug">{table.name}</span>
          <span className={`shrink-0 text-meta tabular-nums ${active ? "text-accent-ink/80" : "text-ink-3"}`}>{fmtRows(table.row_count)}</span>
        </button>
      </li>;
    })}</ul>
  </div>;
}
