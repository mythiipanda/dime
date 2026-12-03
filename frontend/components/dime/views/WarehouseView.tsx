"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { getTableDetail, getWarehouseCatalog, type TableDetail, type WarehouseCatalog, type WarehouseColumn, type WarehouseTableSummary } from "@/lib/warehouse";
import { ShotsExplorer } from "@/components/shell/ShotsExplorer";
import { consumeWarehouseShotHandoff } from "@/lib/warehouse-handoff";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Skeleton } from "@/components/ds/Skeleton";
import { TextField } from "@/components/ds/TextField";

const PAGE_SIZE = 25;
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
  if (table.freshness.state === "recorded") return table.freshness.last_fetch ? fmtTime(table.freshness.last_fetch) : `Through ${table.freshness.data_through}`;
  if (table.freshness.state === "partial") return "Partial metadata";
  return "No freshness metadata";
}

function coverageText(detail: TableDetail): string {
  if (!detail.coverage.season_count) return "No season coverage column is recorded.";
  if (detail.coverage.season_min === detail.coverage.season_max) return `${detail.coverage.season_count} season: ${detail.coverage.season_max}`;
  return `${detail.coverage.season_count} seasons: ${detail.coverage.season_min} through ${detail.coverage.season_max}`;
}

function freshnessExplanation(detail: TableDetail): string {
  if (detail.freshness.state === "recorded") return "Freshness is reported from row-level warehouse metadata.";
  if (detail.freshness.state === "partial") return "This table carries some provenance columns, but no usable fetch timestamp or coverage date is recorded.";
  return "This table does not carry usable freshness metadata. Dime does not infer a snapshot time.";
}

function unitCount(columns: WarehouseColumn[]): number {
  return columns.filter(column => column.unit).length;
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
  const goldLayer = catalog?.layers.gold;
  const silverLayer = catalog?.layers.silver;
  const offset = detail?.offset ?? page * PAGE_SIZE;
  const canPrevious = page > 0 && detailState.status === "ready";
  const canNext = !!detail && offset + detail.returned < detail.count && detailState.status === "ready";

  const selectTable = (name: string) => {
    setSelected(name);
    setSeason("");
    setPage(0);
  };

  return <section className="flex min-h-0 min-w-0 flex-col lg:h-full lg:overflow-hidden" aria-label="Warehouse explorer">
    <div className="flex flex-wrap items-center gap-4 border-b border-line pb-4">
      <div className="min-w-48 flex-1">
        <h2 className="font-head text-body font-bold text-ink">Warehouse explorer</h2>
        <p className="mt-0.5 text-meta text-ink-3">Browse silver and gold tables with source and coverage metadata when the warehouse records it.</p>
      </div>
      <SegmentedControl options={LAYERS} value={layer} onChange={setLayer} label="Warehouse layer" labels={{ all: "All layers", silver: "Silver", gold: "Gold" }} />
      <div className="relative w-full sm:w-72">
        <Search aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
        <TextField type="search" aria-label="Search tables and columns" placeholder="Table or column name" value={query} onChange={event => setQuery(event.target.value)} className="pl-9" />
      </div>
    </div>

    {catalogState.status === "error" ? <div className="px-5 py-8"><DataState tone="error" label="Could not load the warehouse catalog" detail="No substitute inventory is shown." /><Button size="sm" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> : catalogState.status === "loading" ? <div className="grid flex-1 gap-4 p-5 sm:grid-cols-[280px_minmax(0,1fr)]" role="status" aria-label="Loading warehouse catalog"><div className="space-y-2">{Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="h-11" />)}</div><div className="space-y-3"><Skeleton className="h-8 w-2/5" /><Skeleton className="h-28" /><Skeleton className="h-72" /></div></div> : <div className="flex min-h-0 flex-1 flex-col lg:overflow-hidden lg:flex-row">
      <aside className="max-h-[36dvh] w-full shrink-0 overflow-y-auto overscroll-contain border-b border-line lg:max-h-none lg:w-80 lg:border-b-0 lg:border-r lg:pr-4" aria-label="Warehouse tables">
        <div className="py-3 text-meta text-ink-3">
          {silverLayer ? `${silverLayer.table_count} silver tables` : "Silver layer unavailable"} · {goldLayer?.available ? `${goldLayer.table_count} gold tables` : "No gold tables in this warehouse"}
        </div>
        {visibleTables.length ? <ul className="pb-3">{visibleTables.map(table => {
          const active = table.name === selected;
          return <li key={table.name}>
            <button type="button" onClick={() => selectTable(table.name)} aria-current={active ? "true" : undefined} className={`flex min-h-14 w-full touch-manipulation flex-col justify-center border-t border-line py-2.5 text-left transition-colors duration-150 ${active ? "shadow-[inset_2px_0_0_var(--accent)]" : "hover:bg-hover/60"}`}>
              <span className="flex min-w-0 items-baseline justify-between gap-3"><span className="min-w-0 truncate text-ui font-bold text-ink" title={table.name}>{table.name}</span><span className="shrink-0 text-meta tabular-nums text-ink-3">{fmtRows(table.row_count)}</span></span>
              <span className="mt-0.5 truncate text-meta text-ink-3">{table.layer} · {table.column_count} columns · {freshnessLabel(table)}</span>
            </button>
          </li>;
        })}</ul> : <div className="px-4 py-8"><DataState tone="absent" label={layer === "gold" ? "No gold tables are present" : "No tables match this search"} detail={layer === "gold" ? "This warehouse does not include a published gold layer." : "Try a table name, column name, type, or declared unit."} /></div>}
      </aside>

      <div className="min-w-0 py-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pl-6">
        {!selectedSummary ? <DataState tone="absent" label="Select a warehouse table" detail="Choose a table to inspect its schema, provenance, coverage and sample rows." /> : <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="break-all font-head text-body font-bold text-ink">{selectedSummary.name}</h3>
              <p className="mt-1 text-meta text-ink-3">{selectedSummary.layer} layer · {fmtRows(selectedSummary.row_count)} rows · {selectedSummary.column_count} columns · {unitCount(selectedSummary.columns)} units</p>
            </div>
            {detail?.seasons.length ? <label className="flex items-center gap-2 text-ui text-ink-2">Season <select aria-label="Filter sample rows by season" className="h-8 rounded-lg bg-field px-2 text-ui text-ink shadow-hairline" value={season} onChange={event => { setSeason(event.target.value); setPage(0); }}><option value="">All seasons</option>{detail.seasons.map(value => <option key={value} value={value}>{value}</option>)}</select></label> : null}
          </div>

          {(selected === "silver_shots" || selected === "silver_zone_splits") && detail ? <div className="mt-5"><ShotsExplorer key={`${selected}:${shotPlayer}`} season={season || detail.seasons[0] || ""} seasons={detail.seasons} initialPlayer={shotPlayer} /></div> : null}

          {detailState.status === "loading" ? <div className="mt-6 space-y-3" role="status" aria-label="Loading table detail"><Skeleton className="h-24" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div> : detailState.status === "error" ? <div className="mt-6"><DataState tone="error" label="Could not load table detail" detail={detailState.message} /></div> : detail ? <>
            <section className="mt-5 border-y border-line py-4" aria-labelledby="warehouse-provenance-heading">
              <h4 id="warehouse-provenance-heading" className="font-head text-ui font-bold text-ink">Freshness and provenance</h4>
              <p className="mt-1 text-meta leading-relaxed text-ink-3">{freshnessExplanation(detail)}</p>
              <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                <div><dt className="text-meta text-ink-3">Latest fetch</dt><dd className="mt-0.5 text-ui text-ink">{fmtTime(detail.freshness.last_fetch)}</dd></div>
                <div><dt className="text-meta text-ink-3">Data through</dt><dd className="mt-0.5 text-ui text-ink">{detail.freshness.data_through || "Not recorded"}</dd></div>
                <div><dt className="text-meta text-ink-3">Coverage</dt><dd className="mt-0.5 text-ui text-ink">{coverageText(detail)}</dd></div>
                <div><dt className="text-meta text-ink-3">Source attribution</dt><dd className="mt-0.5 break-words text-ui text-ink">{detail.sources.length ? detail.sources.join(", ") : detail.freshness.metadata_columns.source ? "No source values recorded" : "No source column recorded"}</dd></div>
              </dl>
            </section>

            <section className="mt-6" aria-labelledby="warehouse-schema-heading">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h4 id="warehouse-schema-heading" className="font-head text-ui font-bold text-ink">Schema</h4>
                <p className="text-meta text-ink-3">{schemaColumns.length} of {detail.columns.length} columns{query.trim() ? " matching search" : ""}</p>
              </div>
              {schemaColumns.length ? <div className="max-h-80 overflow-auto border-t border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent" role="region" aria-label={`${detail.table} schema`} tabIndex={0}>
                <table className="w-full text-left text-meta">
                  <thead className="sticky top-0 z-10 bg-page"><tr><th scope="col" className="border-b border-line-strong py-2 pr-3 text-left font-normal text-ink-3">Column</th><th scope="col" className="border-b border-line-strong px-3 py-2 text-left font-normal text-ink-3">Type</th><th scope="col" className="border-b border-line-strong px-3 py-2 text-left font-normal text-ink-3">Declared unit</th><th scope="col" className="border-b border-line-strong py-2 pl-3 text-left font-normal text-ink-3">Metadata note</th></tr></thead>
                  <tbody>{schemaColumns.map(column => <tr key={column.name} className="hover:bg-hover/60"><td className="break-all border-b border-line py-2 pr-3 text-ink">{column.name}</td><td className="whitespace-nowrap border-b border-line px-3 py-2 text-ink-3">{column.type}</td><td className="border-b border-line px-3 py-2 text-ink-2">{column.unit || <span className="text-ink-3">Not declared</span>}</td><td className="max-w-md border-b border-line py-2 pl-3 leading-relaxed text-ink-3">{column.note || "-"}</td></tr>)}</tbody>
                </table>
              </div> : <DataState tone="absent" label="No columns match this search" detail="Clear the search to inspect the full schema." />}
            </section>

            <section className="mt-6" aria-labelledby="warehouse-sample-heading">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div><h4 id="warehouse-sample-heading" className="font-head text-ui font-bold text-ink">Sample rows</h4><p className="mt-0.5 text-meta text-ink-3">Warehouse rows. Missing values are shown as dashes.</p></div>
                <div className="flex items-center gap-2"><Button variant="quiet" size="sm" disabled={!canPrevious} onClick={() => setPage(value => Math.max(0, value - 1))}><ChevronLeft width={13} height={13} /> Previous</Button><span className="text-meta tabular-nums text-ink-3">{fmtRows(offset + 1)}-{fmtRows(offset + detail.returned)} of {fmtRows(detail.count)}</span><Button variant="quiet" size="sm" disabled={!canNext} onClick={() => setPage(value => value + 1)}>Next <ChevronRight width={13} height={13} /></Button></div>
              </div>
              {detail.rows.length ? <div className="max-h-96 overflow-auto border-t border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent" role="region" aria-label={`${detail.table} sample rows`} tabIndex={0}>
                <table className="w-full min-w-max text-left text-meta">
                  <thead className="sticky top-0 z-10 bg-page"><tr>{detail.columns.map(column => <th key={column.name} scope="col" className={`whitespace-nowrap border-b border-line-strong px-3 py-2 text-left font-normal text-ink-3 ${isNumericType(column.type) ? "text-right" : ""}`}>{column.name}{column.unit ? <span className="ml-1 font-normal text-ink-3">({column.unit})</span> : null}</th>)}</tr></thead>
                  <tbody>{detail.rows.map((row, rowIndex) => <tr key={`${offset}-${rowIndex}`} className="hover:bg-hover/60">{detail.columns.map(column => <td key={column.name} className={`max-w-72 truncate whitespace-nowrap border-b border-line px-3 py-2 ${isNumericType(column.type) ? "text-right tabular-nums text-ink" : "text-ink-2"}`} title={fmtCell(row[column.name])}>{row[column.name] == null ? <span className="text-ink-3">-</span> : fmtCell(row[column.name])}</td>)}</tr>)}</tbody>
                </table>
              </div> : <DataState tone="absent" label="No rows match this selection" detail="The schema remains available. Choose another season or page." />}
            </section>
          </> : null}
        </>}
      </div>
    </div>}
  </section>;
}
