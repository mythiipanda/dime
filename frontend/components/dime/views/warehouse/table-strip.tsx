"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, CaretDownIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { WarehouseTableSummary } from "@/lib/warehouse";
import { freshnessLabel } from "./format";
import { layerLabel, TABLE_DOMAINS, tableDisplayName, tableDomainIndex } from "./table-identity";

function displayNameFor(name: string, tables: WarehouseTableSummary[]): string {
  const summary = tables.find(table => table.name === name);
  if (summary) return tableDisplayName(summary);
  const layer = name.startsWith("gold_") ? "gold" : "silver";
  return tableDisplayName({ name, layer });
}

type TableGroup = { label: string; tables: WarehouseTableSummary[] };

function groupTables(tables: WarehouseTableSummary[]): TableGroup[] {
  if (tables.length < 8) return [{ label: "", tables }];
  const buckets = new Map<number, WarehouseTableSummary[]>();
  for (const table of tables) {
    const index = tableDomainIndex(table);
    const list = buckets.get(index) ?? [];
    list.push(table);
    buckets.set(index, list);
  }
  const displayRank = new Map<string, number>(TABLE_DOMAINS.map((domain, index) => [domain.label, index]));
  const groups: TableGroup[] = [];
  for (let index = 0; index < TABLE_DOMAINS.length; index += 1) {
    const list = buckets.get(index);
    if (list?.length) groups.push({ label: TABLE_DOMAINS[index].label, tables: list });
  }
  groups.sort((a, b) => (displayRank.get(a.label) ?? 9) - (displayRank.get(b.label) ?? 9));
  const rest = buckets.get(-1);
  if (rest?.length) groups.push({ label: "Reference", tables: rest });
  return groups;
}

export function WarehouseTableStrip({ tables, selected, onSelect, onBrowseAll, variant = "field" }: { tables: WarehouseTableSummary[]; selected: string | null; onSelect: (name: string) => void; onBrowseAll?: (() => void) | null; variant?: "field" | "title" }) {
  const ref = useRef<HTMLUListElement>(null);
  const groups = useMemo(() => groupTables(tables), [tables]);
  const selectedDomain = useMemo(() => groups.find(group => group.tables.some(table => table.name === selected))?.label ?? groups[0]?.label ?? "", [groups, selected]);
  const [domainChoice, setDomainChoice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { setDomainChoice(selectedDomain); }, [selectedDomain]);
  const activeGroup = groups.find(group => group.label === domainChoice) ?? groups.find(group => group.label === selectedDomain) ?? groups[0];
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[aria-current="true"]');
    if (!active) {
      el.scrollTop = 0;
      return;
    }
    const activeTop = active.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    el.scrollTop = Math.max(0, activeTop - (el.clientHeight - active.clientHeight) / 2);
  }, [selected, activeGroup?.label, tables.length, open]);
  if (!activeGroup) {
    if (variant === "title" && selected) return <span className="block min-w-0 truncate px-0 py-0.5 text-ink">{displayNameFor(selected, tables)}</span>;
    return null;
  }
  const chooseTable = (name: string) => {
    setOpen(false);
    onSelect(name);
  };
  const browseAll = () => {
    setOpen(false);
    onBrowseAll?.();
  };
  const title = selected ? displayNameFor(selected, tables) : "Select table";
  const showDomainControls = groups.length > 1;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      {variant === "title" ? <button type="button" aria-label={`Warehouse table: ${title}`} title="Switch table" className="-ml-1.5 inline-flex max-w-[min(44rem,calc(100vw-7rem))] touch-manipulation items-center gap-1.5 rounded-control px-1.5 py-0.5 text-left text-inherit transition-colors duration-150 hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <span className="min-w-0 truncate">{title}</span>
        <CaretDownIcon aria-hidden="true" className={`size-3.5 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none${open ? " rotate-180" : ""}`} />
      </button> : <button type="button" aria-label={`Warehouse table: ${title}`} className="flex h-8 w-full touch-manipulation items-center gap-2 rounded-control bg-field px-2.5 text-left text-ui text-ink shadow-hairline transition-colors duration-150 hover:bg-hover/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <span className="min-w-0 truncate text-ui font-medium">{title}</span>
        <CaretDownIcon aria-hidden="true" className={`ml-auto size-3.5 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none${open ? " rotate-180" : ""}`} />
      </button>}
    </PopoverTrigger>
    <PopoverContent align="start" sideOffset={6} collisionPadding={12} className="w-[42rem] max-w-[calc(100vw-2rem)] gap-3 p-3" aria-label="Warehouse table list">
      {showDomainControls ? <div className="flex flex-wrap items-center gap-1" aria-label="Warehouse table domains">
        {groups.map(group => {
          const active = group.label === activeGroup.label;
          return <button key={group.label || "all"} type="button" aria-pressed={active} onClick={() => setDomainChoice(group.label)} className={`flex h-7 touch-manipulation items-center gap-1.5 rounded-full px-2.5 text-meta font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "bg-surface text-ink shadow-hairline" : "text-ink-2 hover:bg-hover/70 hover:text-ink"}`}>
            <span>{group.label || "All tables"}</span>
            <span className="tabular-nums text-ink-3">{group.tables.length}</span>
          </button>;
        })}
      </div> : null}
      <ul ref={ref} className={`grid max-h-64 grid-cols-1 content-start gap-x-3 overflow-y-auto overscroll-contain pt-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:grid-cols-2 lg:grid-cols-3${showDomainControls ? " border-t border-line" : ""}`} aria-label={`${activeGroup.label || "All"} tables`} tabIndex={0}>
        {activeGroup.tables.length ? activeGroup.tables.map(table => {
          const active = table.name === selected;
          const displayName = tableDisplayName(table);
          const ambiguous = activeGroup.tables.some(other => other.name !== table.name && tableDisplayName(other) === displayName);
          return <li key={table.name}>
            <button type="button" onClick={() => chooseTable(table.name)} aria-current={active ? "true" : undefined} title={`${layerLabel(table.layer)} · ${table.column_count} columns · ${freshnessLabel(table)}`} className={`flex h-8 w-full touch-manipulation items-center gap-1.5 rounded-control px-2 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "bg-surface text-ink ring-1 ring-line-strong" : "text-ink-2 hover:bg-hover/70 hover:text-ink"}`}>
              <span className="min-w-0 truncate text-meta font-semibold leading-snug">{displayName}</span>
              {ambiguous ? <span className="ml-auto shrink-0 text-meta font-normal text-ink-3">{layerLabel(table.layer)}</span> : null}
              {active ? <CheckIcon aria-hidden="true" className={`size-3.5 shrink-0 text-accent-ink${ambiguous ? "" : " ml-auto"}`} /> : null}
            </button>
          </li>;
        }) : <li className="px-2 py-6 text-meta text-ink-2 sm:col-span-2 lg:col-span-3">No tables match this search</li>}
      </ul>
      {onBrowseAll ? <div className="border-t border-line pt-1">
        <button type="button" onClick={browseAll} className="flex h-8 w-full touch-manipulation items-center rounded-control px-2 text-left text-meta font-semibold text-ink-2 transition-colors duration-150 hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">All tables</button>
      </div> : null}
    </PopoverContent>
  </Popover>;
}
