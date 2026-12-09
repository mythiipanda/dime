"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { WarehouseTableSummary } from "@/lib/warehouse";
import { freshnessLabel } from "./format";

const DOMAINS: { label: string; keys: string[] }[] = [
  { label: "Player impact", keys: ["advanced", "impact", "leader", "rapm", "raptor_player", "preseason_projection", "player_dimension", "player_season", "hist_player_season"] },
  { label: "Game logs", keys: ["boxscore", "bbref_gamelog", "clutch", "four_factors", "gamelog"] },
  { label: "Shooting & tracking", keys: ["shot", "hustle", "tracking", "playtype", "defense", "zone_split"] },
  { label: "Lineups & possessions", keys: ["lineup", "on_off", "onoff", "wowy", "possession", "pbp"] },
  { label: "Cap & contracts", keys: ["cap", "contract", "free_agent", "exception", "apron", "luxury", "salar", "rookie_extension", "transaction", "stint"] },
  { label: "Draft & prospects", keys: ["draft", "combine", "pick", "prospect"] },
  { label: "Team & league", keys: ["team", "coach", "standing", "schedule", "game", "roster", "franchise", "league", "injur", "award", "playoff", "scoreboard", "news", "official"] },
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
  const displayRank = new Map<string, number>(DOMAINS.map((domain, index) => [domain.label, index]));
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
  if (!activeGroup) return null;
  const chooseTable = (name: string) => {
    setOpen(false);
    onSelect(name);
  };
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" aria-label={`Warehouse table: ${selected ?? "none selected"}`} className="flex h-8 w-full touch-manipulation items-center gap-2 rounded-control bg-field px-2.5 text-left text-ui text-ink shadow-hairline transition-colors duration-150 hover:bg-hover/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <span className="min-w-0 truncate font-mono text-meta font-semibold">{selected ?? "Select table"}</span>
        <ChevronDown aria-hidden="true" className={`ml-auto size-3.5 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none${open ? " rotate-180" : ""}`} />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" sideOffset={6} collisionPadding={12} className="w-[42rem] gap-3 p-3" aria-label="Warehouse table list">
      <div className="flex flex-wrap items-center gap-1" aria-label="Warehouse table domains">
        {groups.map(group => {
          const active = group.label === activeGroup.label;
          return <button key={group.label || "all"} type="button" aria-pressed={active} onClick={() => setDomainChoice(group.label)} className={`flex h-7 touch-manipulation items-center gap-1.5 rounded-full px-2.5 text-meta font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "bg-surface text-ink shadow-hairline" : "text-ink-2 hover:bg-hover/70 hover:text-ink"}`}>
            <span>{group.label || "All tables"}</span>
            <span className="tabular-nums text-ink-3">{group.tables.length}</span>
          </button>;
        })}
      </div>
      <ul ref={ref} style={{ scrollbarWidth: "thin", scrollbarColor: "var(--ink-3) transparent" }} className="grid max-h-64 grid-cols-1 content-start gap-x-3 overflow-y-auto overscroll-contain border-t border-line pt-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:grid-cols-2 lg:grid-cols-3" aria-label={`${activeGroup.label || "All"} tables`} tabIndex={0}>
        {activeGroup.tables.length ? activeGroup.tables.map(table => {
          const active = table.name === selected;
          return <li key={table.name}>
            <button type="button" onClick={() => chooseTable(table.name)} aria-current={active ? "true" : undefined} title={`${table.name} · ${table.layer} · ${table.column_count} columns · ${freshnessLabel(table)}`} className={`flex h-8 w-full touch-manipulation items-center gap-1.5 rounded-control px-2 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active ? "bg-surface text-ink ring-1 ring-line-strong" : "text-ink-2 hover:bg-hover/70 hover:text-ink"}`}>
              <span className="min-w-0 truncate font-mono text-meta font-semibold leading-snug">{active ? table.name : stripLayerPrefix(table)}</span>
              {active ? <Check aria-hidden="true" className="ml-auto size-3.5 shrink-0 text-accent-ink" /> : null}
            </button>
          </li>;
        }) : <li className="px-2 py-6 text-meta text-ink-2 sm:col-span-2 lg:col-span-3">No tables match this search</li>}
      </ul>
    </PopoverContent>
  </Popover>;
}
