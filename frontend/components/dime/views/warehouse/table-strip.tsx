"use client";

import { useEffect, useMemo, useRef } from "react";
import type { WarehouseTableSummary } from "@/lib/warehouse";
import { fmtRows, freshnessLabel } from "./format";

const DOMAINS: { label: string; keys: string[] }[] = [
  { label: "Cap & contracts", keys: ["cap", "contract", "free_agent", "exception", "apron", "luxury", "salary"] },
  { label: "Draft & prospects", keys: ["draft", "combine", "pick", "prospect"] },
  { label: "Player performance", keys: ["advanced", "boxscore", "bbref", "clutch", "four_factors", "shot", "hustle", "tracking", "playtype", "defense", "synergy", "gamelog", "lineup", "on_off", "onoff", "player"] },
  { label: "Team & league", keys: ["team", "coach", "standing", "schedule", "game", "roster", "franchise", "league", "injur", "award"] },
];

function stripLayerPrefix(table: WarehouseTableSummary) {
  const prefix = `${table.layer}_`;
  return table.name.startsWith(prefix) ? table.name.slice(prefix.length) : table.name;
}

function domainIndex(stripped: string) {
  for (let index = 0; index < DOMAINS.length; index += 1) {
    if (DOMAINS[index].keys.some(key => stripped.includes(key))) return index;
  }
  return -1;
}

type TableGroup = { label: string; tables: WarehouseTableSummary[] };

function groupTables(tables: WarehouseTableSummary[]): TableGroup[] {
  if (tables.length < 8) return [{ label: "", tables }];
  const buckets = new Map<number, WarehouseTableSummary[]>();
  for (const table of tables) {
    const index = domainIndex(stripLayerPrefix(table));
    const list = buckets.get(index) ?? [];
    list.push(table);
    buckets.set(index, list);
  }
  const displayRank = new Map<string, number>([["Player performance", 0], ["Cap & contracts", 1], ["Draft & prospects", 2], ["Team & league", 3]]);
  const groups: TableGroup[] = [];
  for (let index = 0; index < DOMAINS.length; index += 1) {
    const list = buckets.get(index);
    if (list?.length) groups.push({ label: DOMAINS[index].label, tables: list });
  }
  groups.sort((a, b) => (displayRank.get(a.label) ?? 9) - (displayRank.get(b.label) ?? 9));
  const rest = buckets.get(-1);
  if (rest?.length) groups.push({ label: "Reference", tables: rest });
  return groups;
}

export function WarehouseTableStrip({ tables, selected, onSelect }: { tables: WarehouseTableSummary[]; selected: string | null; onSelect: (name: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupTables(tables), [tables]);
  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!el || !active) return;
    const activeTop = active.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    el.scrollTop = Math.max(0, activeTop - (el.clientHeight - active.clientHeight) / 2);
  }, [selected, tables.length]);
  return <div ref={ref} style={{ scrollbarWidth: "thin", scrollbarColor: "var(--ink-3) transparent" }} className="max-h-40 overflow-y-auto overscroll-contain px-2 pb-2 pt-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:max-h-44" role="region" aria-label="Warehouse table list" tabIndex={0}>
    {groups.map(group => <div key={group.label || "all"} className="px-0.5 py-0.5">
      {group.label ? <div className="px-2 pt-1.5 text-meta font-medium uppercase tracking-wide text-ink-3">{group.label}</div> : null}
      <ul className="flex flex-wrap items-center gap-1 py-0.5">{group.tables.map(table => {
        const active = table.name === selected;
        return <li key={table.name}>
          <button type="button" onClick={() => onSelect(table.name)} aria-current={active ? "true" : undefined} title={`${table.name} · ${table.layer} · ${table.column_count} columns · ${freshnessLabel(table)}`} className={`flex min-h-9 touch-manipulation items-baseline gap-2 rounded-control px-3 py-1.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "bg-accent-tint text-accent-ink shadow-hairline" : "text-ink hover:bg-hover/70"}`}>
            <span className="whitespace-nowrap font-mono text-meta font-semibold leading-snug">{stripLayerPrefix(table)}</span>
            <span className={`shrink-0 text-meta tabular-nums ${active ? "text-accent-ink/80" : "text-ink-3"}`}>{fmtRows(table.row_count)}</span>
          </button>
        </li>;
      })}</ul>
    </div>)}
  </div>;
}
