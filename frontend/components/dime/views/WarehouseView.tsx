"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { getTableDetail, getWarehouseCatalog, type TableDetail, type WarehouseCatalog, type WarehouseColumn, type WarehouseTableSummary } from "@/lib/warehouse";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { ShotsExplorer } from "@/components/shell/ShotsExplorer";
import { consumeWarehouseShotHandoff } from "@/lib/warehouse-handoff";
import { Button } from "@/components/ds/Button";
import { DataBar } from "@/components/ds/DataBar";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Skeleton } from "@/components/ds/Skeleton";
import { TextField } from "@/components/ds/TextField";

const PAGE_SIZE = 25;
const PRIORITY_COLUMN_COUNT = 8;
const LAYERS = ["all", "silver", "gold"] as const;
type LayerFilter = typeof LAYERS[number];

type CatalogState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; catalog: WarehouseCatalog };

type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: TableDetail };

function fmtRows(n: number) {
  return n.toLocaleString("en-US");
}

function fmtTime(iso: string | null): string {
  if (!iso) return "Not recorded";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
}

function fmtDate(iso: string | null): string {
  if (!iso) return "Not recorded";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(ms);
}

function fmtCell(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "number") return Number.isInteger(value) ? value.toLocaleString("en-US") : String(Number(value.toPrecision(5)));
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function isNumericType(type: string): boolean {
  return /^(BIGINT|INTEGER|SMALLINT|TINYINT|HUGEINT|DOUBLE|FLOAT|REAL|DECIMAL|NUMERIC|UBIGINT|UINTEGER|USMALLINT|UTINYINT)/i.test(type);
}

function tableMatches(table: WarehouseTableSummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (table.name.toLowerCase().includes(q)) return true;
  return table.columns.some(column => `${column.name} ${column.type} ${column.unit ?? ""}`.toLowerCase().includes(q));
}

function freshnessLabel(table: WarehouseTableSummary): string {
  if (table.freshness.state === "recorded") return table.freshness.last_fetch ? fmtDate(table.freshness.last_fetch) : `Through ${table.freshness.data_through}`;
  if (table.freshness.state === "partial") return "Partial metadata";
  return "No freshness metadata";
}

function coverageText(detail: TableDetail): string {
  if (!detail.coverage.season_count) return "No season coverage column is recorded.";
  if (detail.coverage.season_min === detail.coverage.season_max) return `${detail.coverage.season_count} season: ${detail.coverage.season_max}`;
  return `${detail.coverage.season_count} seasons: ${detail.coverage.season_min} through ${detail.coverage.season_max}`;
}

const PLAYER_ID_RE = /^player_?id$/i;
const PLAYER_NAME_RE = /^(player|player_name|name|full_name)$/i;
const TEAM_RE = /^(team|team_abbrev|team_abbreviation|team_abbr|team_tricode|orig_team)$/i;
const ID_RE = /(^id$|_id$)/i;
const CAMEL_ID_RE = /[a-z]ID$/;

function isIdColumn(name: string): boolean {
  return ID_RE.test(name) || CAMEL_ID_RE.test(name);
}
const NO_BAR_RE = /(^|_)(id|season|year)$/i;

const UPPER_TOKENS = new Set(["w", "l", "g", "gp", "gs", "pts", "reb", "ast", "stl", "blk", "tov", "to", "pf", "fg", "fga", "fgm", "fg2", "fg2a", "fg2m", "fg3", "fg3a", "fg3m", "ft", "fta", "ftm", "oreb", "dreb", "min", "usg", "ts", "efg", "pie", "ortg", "drtg", "ws", "bpm", "vorp", "per", "id", "nba", "dd", "td"]);
const LABEL_ALIASES: Record<string, string> = {
  team_abbreviation: "Team",
  team_abbrev: "Team",
  team_abbr: "Team",
  team_tricode: "Team",
  player_name: "Player",
  full_name: "Player",
};

function columnLabel(column: WarehouseColumn): string {
  const alias = LABEL_ALIASES[column.name.toLowerCase()];
  if (alias) return alias;
  const tokens = column.name.split(/[_\s]+/).filter(Boolean);
  const percentish = /^(fraction_0_1|percent|pct)$/i.test(column.unit ?? "") || tokens.some(token => /^(pct|percent)$/i.test(token));
  const words = tokens.filter(token => !/^(pct|percent)$/i.test(token)).map(token => {
    const lower = token.toLowerCase();
    if (UPPER_TOKENS.has(lower) || /^\d/.test(lower)) return lower.toUpperCase();
    return lower[0].toUpperCase() + lower.slice(1);
  });
  const label = words.join(" ");
  if (percentish) return label ? `${label}%` : "%";
  return label || column.name;
}

function columnFullLabel(column: WarehouseColumn): string {
  return column.unit ? `${column.name} (${column.unit})` : column.name;
}

function columnNumericRange(rows: Record<string, unknown>[], name: string): { max: number; min: number } {
  let max = 0;
  let min = Infinity;
  rows.forEach(row => {
    const value = row[name];
    if (typeof value === "number" && Number.isFinite(value)) {
      max = Math.max(max, Math.abs(value));
      min = Math.min(min, Math.abs(value));
    }
  });
  return { max, min };
}

function PlayerCell({ id, name }: { id: unknown; name: string }) {
  const url = playerHeadshotUrl(id);
  return <span className="flex min-w-0 items-center gap-2">
    {url ? <img src={url} alt="" loading="lazy" width={30} height={22} className="h-[22px] w-[30px] shrink-0 rounded-[4px] bg-inset object-cover object-top" onError={event => { (event.target as HTMLImageElement).style.display = "none"; }} /> : null}
    <span className="min-w-0 truncate">{name}</span>
  </span>;
}

function TeamCell({ value }: { value: string }) {
  const color = teamColor(value);
  return <span className="inline-flex items-center gap-1.5">
    {color ? <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} /> : null}
    {value}
  </span>;
}

function unitCount(columns: WarehouseColumn[]): number {
  return columns.filter(column => column.unit).length;
}

function useOverflowEdges(ref: React.RefObject<HTMLElement | null>, version: unknown = 0) {
  const [edges, setEdges] = useState({ left: false, right: false, scrollLeft: 0, maxScroll: 0, clientWidth: 0, scrollWidth: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      setEdges(current => {
        const next = { left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1, scrollLeft: el.scrollLeft, maxScroll, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth };
        return current.left === next.left && current.right === next.right && current.scrollLeft === next.scrollLeft && current.maxScroll === next.maxScroll && current.clientWidth === next.clientWidth && current.scrollWidth === next.scrollWidth ? current : next;
      });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    Array.from(el.children).forEach(child => observer.observe(child));
    return () => { el.removeEventListener("scroll", update); observer.disconnect(); };
  }, [ref, version]);
  return edges;
}

function useVerticalOverflowEdges(ref: React.RefObject<HTMLDivElement | null>, version: number) {
  const [edges, setEdges] = useState({ top: false, bottom: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const next = { top: el.scrollTop > 1, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1 };
      setEdges(current => current.top === next.top && current.bottom === next.bottom ? current : next);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    Array.from(el.children).forEach(child => observer.observe(child));
    return () => { el.removeEventListener("scroll", update); observer.disconnect(); };
  }, [ref, version]);
  return edges;
}

function TableScrollRegion({ label, maxHeight, persistentHorizontal = false, children }: { label: string; maxHeight: string; persistentHorizontal?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const edges = useOverflowEdges(ref);
  const scrollAxis = persistentHorizontal ? "overflow-x-scroll overflow-y-auto" : "overflow-auto";
  const thumbWidth = edges.clientWidth > 0 && edges.scrollWidth > edges.clientWidth ? Math.max(44, (edges.clientWidth / edges.scrollWidth) * edges.clientWidth) : 44;
  const leftFadeStart = persistentHorizontal ? "left-44" : "left-0";
  const keyboardStep = Math.max(1, Math.round(edges.clientWidth / 8));
  const scrollbarChrome = persistentHorizontal ? "[&::-webkit-scrollbar]:hidden" : "[&::-webkit-scrollbar]:h-3! [&::-webkit-scrollbar]:w-3! [&::-webkit-scrollbar-track]:bg-inset! [&::-webkit-scrollbar-thumb]:rounded-full! [&::-webkit-scrollbar-thumb]:bg-ink-3!";
  const slider = persistentHorizontal && edges.maxScroll > 1 ? <div className="flex items-center gap-3 py-2">
    <input type="range" min={0} max={Math.ceil(edges.maxScroll)} step={keyboardStep} value={Math.round(edges.scrollLeft)} aria-label={`${label} horizontal scroll`} style={{ "--scroll-thumb-width": `${thumbWidth}px` } as React.CSSProperties} onChange={event => { if (ref.current) ref.current.scrollLeft = Number(event.target.value); }} className="h-2 min-w-0 flex-1 cursor-pointer touch-manipulation appearance-none bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:w-[var(--scroll-thumb-width)] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-ink-3/70 [&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-line [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-line [&::-webkit-slider-thumb]:mt-[-2px] [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:w-[var(--scroll-thumb-width)] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-ink-3/70" />
    <span aria-hidden="true" className="shrink-0 text-meta tabular-nums text-ink-3">{Math.round((edges.scrollLeft / edges.maxScroll) * 100)}% across</span>
  </div> : null;
  return <div>
    {slider}
    <div className="relative">
      <div ref={ref} style={persistentHorizontal ? { scrollbarWidth: "none" } : { scrollbarWidth: "auto", scrollbarColor: "var(--ink-3) var(--inset)" }} className={`${maxHeight} ${scrollAxis} border-t border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${scrollbarChrome}`} role="region" aria-label={label} tabIndex={0}>{children}</div>
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 ${leftFadeStart} z-30 w-16 bg-gradient-to-r from-page via-page/90 to-transparent transition-opacity duration-200 ${edges.left ? "opacity-100" : "opacity-0"}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 right-0 z-30 w-28 bg-gradient-to-l from-page from-15% via-page/85 to-transparent transition-opacity duration-200 ${edges.right ? "opacity-100" : "opacity-0"}`} />
    </div>
  </div>;
}

export default function WarehouseView() {
  const [catalogState, setCatalogState] = useState<CatalogState>({ status: "loading" });
  const [detailState, setDetailState] = useState<DetailState>({ status: "idle" });
  const [query, setQuery] = useState("");
  const [layer, setLayer] = useState<LayerFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [season, setSeason] = useState("");
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [shotPlayer, setShotPlayer] = useState("");
  const [showTechnical, setShowTechnical] = useState(false);
  const [showAllColumns, setShowAllColumns] = useState(false);

  useEffect(() => {
    const handoff = consumeWarehouseShotHandoff();
    if (!handoff) return;
    setSelected("silver_shots");
    setSeason("");
    setPage(0);
    setShotPlayer(handoff.player);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setCatalogState({ status: "loading" });
    getWarehouseCatalog()
      .then(catalog => {
        if (cancelled) return;
        setCatalogState({ status: "ready", catalog });
        setSelected(current => current ?? catalog.tables[0]?.name ?? null);
      })
      .catch(() => { if (!cancelled) setCatalogState({ status: "error" }); });
    return () => { cancelled = true; };
  }, [attempt]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setDetailState({ status: "loading" });
    getTableDetail(selected, season, page * PAGE_SIZE, PAGE_SIZE)
      .then(detail => { if (!cancelled) setDetailState({ status: "ready", detail }); })
      .catch(() => { if (!cancelled) setDetailState({ status: "error", message: "Could not load this table. Check the warehouse connection and try again." }); });
    return () => { cancelled = true; };
  }, [selected, season, page]);

  const catalog = catalogState.status === "ready" ? catalogState.catalog : null;
  const visibleTables = useMemo(() => {
    const tables = catalog?.tables ?? [];
    return tables.filter(table => (layer === "all" || table.layer === layer) && tableMatches(table, query));
  }, [catalog, layer, query]);
  const selectedSummary = catalog?.tables.find(table => table.name === selected) ?? null;
  const detail = detailState.status === "ready" ? detailState.detail : null;
  const schemaColumns = useMemo(() => {
    if (!detail) return [];
    const q = query.trim().toLowerCase();
    if (!q || detail.table.toLowerCase().includes(q)) return detail.columns;
    return detail.columns.filter(column => `${column.name} ${column.type} ${column.unit ?? ""}`.toLowerCase().includes(q));
  }, [detail, query]);
  const schemaHasNotes = useMemo(() => schemaColumns.some(column => column.note), [schemaColumns]);
  const listRef = useRef<HTMLDivElement>(null);
  const listEdges = useVerticalOverflowEdges(listRef, visibleTables.length);
  const stripRef = useRef<HTMLUListElement>(null);
  const stripEdges = useOverflowEdges(stripRef, `${visibleTables.length}:${selected ?? ""}`);
  const sampleShape = useMemo(() => {
    if (!detail) return { maxima: new Map<string, number>(), playerIdCol: null as string | null, playerNameCol: null as string | null, teamCols: new Set<string>() };
    const maxima = new Map<string, number>();
    detail.columns.forEach(column => {
      if (!isNumericType(column.type) || NO_BAR_RE.test(column.name)) return;
      const { max, min } = columnNumericRange(detail.rows, column.name);
      if (max > 0 && !(min > 0 && max / min < 3)) maxima.set(column.name, max);
    });
    const playerIdCol = detail.columns.find(column => PLAYER_ID_RE.test(column.name))?.name ?? null;
    const playerNameCol = detail.columns.find(column => PLAYER_NAME_RE.test(column.name))?.name ?? null;
    const teamCols = new Set(detail.columns.filter(column => TEAM_RE.test(column.name)).map(column => column.name));
    return { maxima, playerIdCol, playerNameCol, teamCols };
  }, [detail]);
  const sampleNoise = useMemo(() => {
    if (!detail) return new Set<string>();
    return new Set(detail.columns.filter(column => {
      if (isIdColumn(column.name)) return true;
      if (/^nickname$/i.test(column.name) && sampleShape.playerNameCol) return true;
      return false;
    }).map(column => column.name));
  }, [detail, sampleShape.playerNameCol]);
  const sampleColumns = useMemo(() => {
    if (!detail) return [];
    const ordered = sampleShape.playerNameCol
      ? [
          ...detail.columns.filter(column => column.name === sampleShape.playerNameCol),
          ...detail.columns.filter(column => column.name !== sampleShape.playerNameCol),
        ]
      : detail.columns;
    if (showTechnical || !sampleNoise.size) return ordered;
    const visible = ordered.filter(column => !sampleNoise.has(column.name));
    return visible.length ? visible : ordered;
  }, [detail, sampleShape.playerNameCol, sampleNoise, showTechnical]);
  const gridColumns = useMemo(() => {
    if (showAllColumns || sampleColumns.length <= PRIORITY_COLUMN_COUNT + 2) return sampleColumns;
    return sampleColumns.slice(0, PRIORITY_COLUMN_COUNT);
  }, [sampleColumns, showAllColumns]);
  const gridExpanded = gridColumns.length === sampleColumns.length && sampleColumns.length > PRIORITY_COLUMN_COUNT;
  const gridFitted = !gridExpanded;
  const sampleSectionRef = useRef<HTMLElement | null>(null);
  const [gridWidth, setGridWidth] = useState(0);
  useEffect(() => {
    const el = sampleSectionRef.current;
    if (!el) return undefined;
    const update = () => setGridWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [detail]);
  const fittedWidths = useMemo(() => {
    if (!gridFitted || !gridColumns.length || !detail || gridWidth < 100) return new Map<string, number>();
    const needOf = (column: WarehouseColumn): number => {
      let cellLen = 0;
      detail.rows.forEach(row => {
        const value = row[column.name];
        if (value == null) return;
        cellLen = Math.max(cellLen, fmtCell(value).length);
      });
      const headerPx = columnLabel(column).length * 7.8;
      const cellPx = Math.min(cellLen, 8) * 8;
      let px = Math.max(headerPx, Math.min(cellPx, 100)) + 14;
      if (column.name === sampleShape.playerNameCol) px += 34;
      if (sampleShape.teamCols.has(column.name)) px += 18;
      return px;
    };
    const needs = gridColumns.map(column => needOf(column));
    const totalNeed = needs.reduce((sum, need) => sum + need, 0);
    const available = gridWidth - 18;
    if (totalNeed >= available) {
      const scale = available / totalNeed;
      return new Map(gridColumns.map((column, index) => [column.name, needs[index] * scale]));
    }
    const extra = available - totalNeed;
    const numericIndexes = gridColumns.map((column, index) => isNumericType(column.type) ? index : -1).filter(index => index >= 0);
    const growth = numericIndexes.length ? numericIndexes : gridColumns.map((_, index) => index);
    const growthNeed = growth.reduce((sum, index) => sum + needs[index], 0);
    return new Map(gridColumns.map((column, index) => {
      const share = growth.includes(index) && growthNeed > 0 ? extra * (needs[index] / growthNeed) : 0;
      return [column.name, needs[index] + share];
    }));
  }, [gridFitted, gridColumns, detail, gridWidth, sampleShape.playerNameCol]);
  const goldLayer = catalog?.layers.gold;
  const silverLayer = catalog?.layers.silver;
  const offset = detail?.offset ?? page * PAGE_SIZE;
  const canPrevious = page > 0 && detailState.status === "ready";
  const canNext = !!detail && offset + detail.returned < detail.count && detailState.status === "ready";

  const selectTable = (name: string) => {
    setSelected(name);
    setSeason("");
    setPage(0);
    setShowTechnical(false);
    setShowAllColumns(false);
  };

  return <section className="flex min-h-0 min-w-0 flex-col lg:h-full lg:overflow-hidden" aria-label="Warehouse explorer">
    <div className="flex flex-wrap items-center gap-4 border-b border-line pb-4">
      <div className="min-w-48 flex-1">
        <h2 className="font-head text-body font-bold text-ink">Warehouse explorer</h2>
      </div>
      <SegmentedControl options={LAYERS} value={layer} onChange={setLayer} label="Warehouse layer" labels={{ all: "All layers", silver: "Silver", gold: "Gold" }} />
      <div className="relative w-full sm:w-72">
        <Search aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
        <TextField type="search" aria-label="Search tables and columns" placeholder="Table or column name" value={query} onChange={event => setQuery(event.target.value)} className="pl-9" />
      </div>
    </div>

    {catalogState.status === "error" ? <div className="px-5 py-8"><DataState tone="error" label="Could not load the warehouse catalog" detail="No substitute inventory is shown." /><Button size="sm" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> : catalogState.status === "loading" ? <div className="grid flex-1 gap-4 p-5 sm:grid-cols-[288px_minmax(0,1fr)]" role="status" aria-label="Loading warehouse catalog"><div className="space-y-2">{Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="h-11" />)}</div><div className="space-y-3"><Skeleton className="h-8 w-2/5" /><Skeleton className="h-28" /><Skeleton className="h-72" /></div></div> : <div className="flex min-h-0 flex-1 flex-col lg:overflow-y-auto">
      <div className={`flex flex-col${selected ? "" : " lg:flex-row lg:items-start"}`}>
      <aside className={`relative w-full shrink-0 border-b border-line${selected ? "" : " lg:sticky lg:top-0 lg:w-72 lg:border-b-0 lg:pr-4"}`} aria-label="Warehouse tables">
        <div ref={listRef} style={{ scrollbarWidth: "thin", scrollbarColor: "var(--ink-3) transparent" }} className={selected ? "overscroll-contain" : "max-h-[36dvh] overflow-y-auto overscroll-contain lg:max-h-[calc(100dvh-13rem)]"}>
          <div className={`text-meta text-ink-2${selected ? " flex flex-wrap gap-x-4 px-3 pt-2" : " space-y-0.5 py-3"}`}>
            <div>{silverLayer ? `${silverLayer.table_count} silver tables` : "Silver layer unavailable"}</div>
            <div>{goldLayer?.available ? `${goldLayer.table_count} gold tables` : "No published gold tables"}</div>
          </div>
          {visibleTables.length ? <div className="relative"><ul ref={stripRef} style={selected ? { scrollbarWidth: "none" } : undefined} className={selected ? "flex items-center gap-1 overflow-x-auto px-3 pb-2 pt-1" : "pb-3"}>{visibleTables.map(table => {
            const active = table.name === selected;
            if (selected) return <li key={table.name} className="shrink-0">
              <button type="button" onClick={() => selectTable(table.name)} aria-current={active ? "true" : undefined} title={`${table.name} · ${table.layer} · ${table.column_count} columns · ${freshnessLabel(table)}`} className={`flex min-h-9 touch-manipulation items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-150 ${active ? "bg-hover shadow-hairline" : "hover:bg-hover/60"}`}>
                <span className="whitespace-nowrap font-mono text-meta font-semibold leading-snug text-ink">{table.name}</span>
                <span className="shrink-0 text-meta tabular-nums text-ink-3">{fmtRows(table.row_count)}</span>
              </button>
            </li>;
            return <li key={table.name}>
              <button type="button" onClick={() => selectTable(table.name)} aria-current={active ? "true" : undefined} className={`relative flex min-h-11 w-full touch-manipulation flex-col justify-center border-t border-line px-3 py-2 text-left transition-colors duration-150 ${active ? "bg-hover" : "hover:bg-hover/60"}`}>
                <span className="relative block min-w-0 break-all font-mono text-meta font-semibold leading-snug text-ink" title={table.name}>{table.name}</span>
                <span className="relative mt-1 flex items-baseline justify-between gap-3 text-meta text-ink-2"><span className="min-w-0 truncate">{table.layer} · {table.column_count} columns · {freshnessLabel(table)}</span><span className="shrink-0 tabular-nums text-ink">{fmtRows(table.row_count)}</span></span>
              </button>
            </li>;
          })}</ul>{selected ? <>
            <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-page to-transparent transition-opacity duration-200 ${stripEdges.left ? "opacity-100" : "opacity-0"}`} />
            <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 right-0 z-10 w-20 bg-gradient-to-l from-page from-10% via-page/85 to-transparent transition-opacity duration-200 ${stripEdges.right ? "opacity-100" : "opacity-0"}`} />
          </> : null}</div> : <div className="px-4 py-8"><DataState tone="absent" label={layer === "gold" ? "No gold tables are present" : "No tables match this search"} detail={layer === "gold" ? "This warehouse does not include a published gold layer." : undefined} /></div>}
        </div>
        <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-8 bg-gradient-to-b from-page to-transparent transition-opacity duration-200 ${listEdges.top ? "opacity-100" : "opacity-0"}`} />
        <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-12 bg-gradient-to-t from-page via-page/85 to-transparent transition-opacity duration-200 ${listEdges.bottom ? "opacity-100" : "opacity-0"}`} />
      </aside>

      <div className={`min-w-0 flex-1${selected ? "" : " lg:border-l"}`}>
        <div className="px-4 py-5 lg:px-5">
        {!selectedSummary ? <DataState tone="absent" label="Select a warehouse table" /> : <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="break-all font-mono text-body font-bold text-ink">{selectedSummary.name}</h3>
              <p className="mt-1 text-meta text-ink-2">{selectedSummary.layer} layer · {fmtRows(selectedSummary.row_count)} rows · {selectedSummary.column_count} columns · {unitCount(selectedSummary.columns)} units</p>
            </div>
            {detail?.seasons.length ? <label className="flex items-center gap-2 text-ui text-ink-2">Season <select aria-label="Filter sample rows by season" className="h-8 rounded-lg bg-field px-2 text-ui text-ink shadow-hairline" value={season} onChange={event => { setSeason(event.target.value); setPage(0); }}><option value="">All seasons</option>{detail.seasons.map(value => <option key={value} value={value}>{value}</option>)}</select></label> : null}
          </div>

          {(selected === "silver_shots" || selected === "silver_zone_splits") && detail ? <div className="mt-5"><ShotsExplorer key={`${selected}:${shotPlayer}`} season={season || detail.seasons[0] || ""} seasons={detail.seasons} initialPlayer={shotPlayer} /></div> : null}

          {detailState.status === "loading" ? <div className="mt-6 space-y-3" role="status" aria-label="Loading table detail"><Skeleton className="h-24" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div> : detailState.status === "error" ? <div className="mt-6"><DataState tone="error" label="Could not load table detail" detail={detailState.message} /></div> : detail ? <>
            <dl aria-label="Freshness and provenance" className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 border-y border-line py-2 text-meta">
              <div className="flex items-baseline gap-1.5"><dt className="font-semibold uppercase tracking-[0.07em] text-ink-3">Latest fetch</dt><dd className="text-ink">{fmtTime(detail.freshness.last_fetch)}</dd></div>
              <div className="flex items-baseline gap-1.5"><dt className="font-semibold uppercase tracking-[0.07em] text-ink-3">Data through</dt><dd className="text-ink">{detail.freshness.data_through || "Not recorded"}</dd></div>
              <div className="flex items-baseline gap-1.5"><dt className="font-semibold uppercase tracking-[0.07em] text-ink-3">Coverage</dt><dd className="text-ink">{coverageText(detail)}</dd></div>
              <div className="flex min-w-0 items-baseline gap-1.5"><dt className="shrink-0 font-semibold uppercase tracking-[0.07em] text-ink-3">Source attribution</dt><dd className="break-words text-ink">{detail.sources.length ? detail.sources.join(", ") : detail.freshness.metadata_columns.source ? "No source values recorded" : "No source column recorded"}</dd></div>
            </dl>

            <QuietDetails className="mt-3 border-b border-line pb-2" label={<><span className="font-head text-ui">Schema</span> <span className="font-normal text-ink-3">{schemaColumns.length} of {detail.columns.length} columns{query.trim() ? " matching search" : ""}</span></>}>
              {schemaColumns.length ? <TableScrollRegion label={`${detail.table} schema`} maxHeight="max-h-80">
                <table className="w-full text-left text-meta">
                  <thead className="sticky top-0 z-10 bg-page"><tr><th scope="col" className="border-b border-line-strong py-1.5 pr-3 text-left font-normal text-ink-2">Column</th><th scope="col" className="border-b border-line-strong px-3 py-1.5 text-left font-normal text-ink-2">Type</th><th scope="col" className="border-b border-line-strong px-3 py-1.5 text-left font-normal text-ink-2">Declared unit</th>{schemaHasNotes ? <th scope="col" className="border-b border-line-strong py-1.5 pl-3 text-left font-normal text-ink-2">Metadata note</th> : null}</tr></thead>
                  <tbody>{schemaColumns.map(column => <tr key={column.name} className="hover:bg-hover/60"><td className="break-all border-b border-line py-1 pr-3 font-mono text-ink">{column.name}</td><td className="whitespace-nowrap border-b border-line px-3 py-1 font-mono text-ink-2">{column.type}</td><td className="border-b border-line px-3 py-1 text-ink-2">{column.unit || <span className="text-ink-3">—</span>}</td>{schemaHasNotes ? <td className="max-w-md border-b border-line py-1 pl-3 text-ink-3">{column.note ?? ""}</td> : null}</tr>)}</tbody>
                </table>
              </TableScrollRegion> : <DataState tone="absent" label="No columns match this search" />}
            </QuietDetails>

            </> : null}
        </>}
        </div>
        {detail ? <div className="border-t border-line px-4 py-5 lg:px-5">
          <section ref={sampleSectionRef} aria-labelledby="warehouse-sample-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-baseline gap-2.5"><h4 id="warehouse-sample-heading" className="font-head text-ui font-bold text-ink">Sample rows</h4><span className="text-meta tabular-nums text-ink-3">{gridColumns.length} of {detail.columns.length} columns</span></div>
              <div className="flex items-center gap-2">{sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 ? <Button variant="quiet" size="sm" aria-pressed={showAllColumns} onClick={() => setShowAllColumns(value => !value)}>{showAllColumns ? `Show ${PRIORITY_COLUMN_COUNT} priority columns` : `Show all ${sampleColumns.length} columns`}</Button> : null}{sampleNoise.size ? <Button variant="quiet" size="sm" aria-pressed={showTechnical} onClick={() => setShowTechnical(value => !value)}>{showTechnical ? "Hide technical columns" : `Show ${sampleNoise.size} technical columns`}</Button> : null}<Button variant="quiet" size="sm" disabled={!canPrevious} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronLeft width={13} height={13} /> Previous</Button><span className="text-meta tabular-nums text-ink-3">{fmtRows(offset + 1)}-{fmtRows(offset + detail.returned)} of {fmtRows(detail.count)}</span><Button variant="quiet" size="sm" disabled={!canNext} onClick={() => setPage(value => value + 1)}>Next <ChevronRight width={13} height={13} /></Button></div>
            </div>
            {detail.rows.length ? <TableScrollRegion label={`${detail.table} sample rows`} maxHeight="max-h-[30rem]" persistentHorizontal={gridExpanded}>
              <table className={`w-full text-left text-meta ${gridExpanded ? "min-w-max" : "table-fixed"}`}>
                <thead className="sticky top-0 z-10 bg-page"><tr>{gridColumns.map((column, columnIndex) => <th key={column.name} scope="col" style={gridFitted && fittedWidths.size ? { width: `${fittedWidths.get(column.name) ?? 80}px`, overflowWrap: "break-word" } : gridFitted ? { overflowWrap: "break-word" } : undefined} title={columnFullLabel(column)} aria-label={columnFullLabel(column)} className={`${gridFitted ? "align-bottom" : "whitespace-nowrap"} border-b border-line-strong px-1.5 py-2 font-head font-semibold uppercase tracking-[0.05em] text-ink-3 ${isNumericType(column.type) ? "text-right" : "text-left"} ${columnIndex === 0 ? `sticky left-0 z-30 bg-page shadow-[inset_-1px_0_0_var(--line)] ${gridExpanded ? "min-w-44" : ""}` : ""}`}>{columnLabel(column)}</th>)}</tr></thead>
                <tbody>{detail.rows.map((row, rowIndex) => <tr key={`${offset}-${rowIndex}`} className="hover:bg-hover/60">{gridColumns.map((column, columnIndex) => {
                  const raw = row[column.name];
                  const numeric = isNumericType(column.type);
                  const max = sampleShape.maxima.get(column.name) ?? 0;
                  let content: React.ReactNode = raw == null ? <span className="text-ink-3">-</span> : numeric && typeof raw === "number" ? <span className="text-ui font-semibold leading-none tabular-nums text-ink">{fmtCell(raw)}</span> : fmtCell(raw);
                  if (raw != null && numeric && typeof raw === "number" && isIdColumn(column.name)) content = <span className="font-mono text-ink-3">{String(raw)}</span>;
                  if (raw != null && !numeric && sampleShape.teamCols.has(column.name) && typeof raw === "string" && teamColor(raw)) content = <TeamCell value={raw} />;
                  if (raw != null && !numeric && column.name === sampleShape.playerNameCol && typeof raw === "string") content = <PlayerCell id={sampleShape.playerIdCol ? row[sampleShape.playerIdCol] : null} name={raw} />;
                  const barValue = raw != null && numeric && typeof raw === "number" && max > 0 ? Math.abs(raw) : null;
                  return <td key={column.name} className={`relative max-w-64 truncate whitespace-nowrap border-b border-line px-1.5 py-1.5 ${numeric ? "text-right tabular-nums text-ink" : "text-ink-2"} ${columnIndex === 0 ? "sticky left-0 z-10 min-w-44 bg-page shadow-[inset_-1px_0_0_var(--line)]" : ""}`} title={fmtCell(raw)}>{barValue != null ? <DataBar value={barValue} domain={[0, max]} anchor="right" labelPosition="hidden" className="pointer-events-none absolute inset-x-1.5 bottom-0" trackClassName="h-0.5" barClassName="bg-ink/40" /> : null}<span className="relative">{content}</span></td>;
                })}</tr>)}</tbody>
              </table>
            </TableScrollRegion> : <DataState tone="absent" label="No rows match this selection" />}
          </section>
        </div> : null}
      </div>
      </div>
    </div>}
  </section>;
}
