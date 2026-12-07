"use client";

import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { WarehouseTableSummary } from "@/lib/warehouse";
import { Button } from "@/components/ds/Button";
import { fmtRows, freshnessLabel } from "./format";
import { useOverflowEdges } from "./use-overflow";

export function WarehouseTableStrip({ tables, selected, onSelect }: { tables: WarehouseTableSummary[]; selected: string | null; onSelect: (name: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const edges = useOverflowEdges(ref, `${tables.length}:${selected ?? ""}`);
  const scroll = (direction: -1 | 1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(180, el.clientWidth * 0.72), behavior: "smooth" });
  };
  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!el || !active) return;
    const activeStart = active.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    el.scrollLeft = Math.max(0, activeStart - (el.clientWidth - active.clientWidth) / 2);
  }, [selected, tables.length, edges.clientWidth]);
  const scrollable = edges.maxScroll > 1;
  return <div className="flex items-center gap-1 px-2 pb-2 pt-1">
    <Button variant="secondary" size="icon" aria-label="Scroll table list backward" disabled={!scrollable || !edges.left} onClick={() => scroll(-1)} className="size-7 shrink-0 rounded-full"><ChevronLeft width={14} height={14} /></Button>
    <div ref={ref} style={{ scrollbarWidth: "none" }} className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-scrollbar]:hidden" role="region" aria-label="Warehouse table list" tabIndex={0}>
      <ul className="flex w-max items-center gap-1 px-0.5 py-0.5">{tables.map(table => {
        const active = table.name === selected;
        return <li key={table.name} className="shrink-0">
          <button type="button" onClick={() => onSelect(table.name)} aria-current={active ? "true" : undefined} title={`${table.name} · ${table.layer} · ${table.column_count} columns · ${freshnessLabel(table)}`} className={`flex min-h-9 touch-manipulation items-baseline gap-2 rounded-full px-3 py-1.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "bg-accent-tint text-accent-ink shadow-hairline" : "text-ink hover:bg-hover/70"}`}>
            <span className="whitespace-nowrap font-mono text-meta font-semibold leading-snug">{table.name}</span>
            <span className={`shrink-0 text-meta tabular-nums ${active ? "text-accent-ink/80" : "text-ink-3"}`}>{fmtRows(table.row_count)}</span>
          </button>
        </li>;
      })}</ul>
    </div>
    <Button variant="secondary" size="icon" aria-label="Scroll table list forward" disabled={!scrollable || !edges.right} onClick={() => scroll(1)} className="size-7 shrink-0 rounded-full"><ChevronRight width={14} height={14} /></Button>
  </div>;
}
