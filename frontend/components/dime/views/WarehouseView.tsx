"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { getTableDetail, getWarehouseCatalog, type WarehouseCatalog } from "@/lib/warehouse";
import { consumeWarehouseShotHandoff } from "@/lib/warehouse-handoff";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Skeleton } from "@/components/ds/Skeleton";
import { TextField } from "@/components/ds/TextField";
import { PAGE_SIZE, tableMatches } from "./warehouse/format";
import { WarehouseTableList } from "./warehouse/table-list";
import { WarehouseDetailPanel, type DetailState } from "./warehouse/detail-panel";

const LAYERS = ["all", "silver", "gold"] as const;
type LayerFilter = typeof LAYERS[number];

type CatalogState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; catalog: WarehouseCatalog };

function CatalogError({ onRetry }: { onRetry: () => void }) {
  return <div className="px-5 py-8"><DataState tone="error" label="Could not load the warehouse catalog" detail="No substitute inventory is shown." /><Button size="sm" onClick={onRetry}>Try again</Button></div>;
}

function CatalogLoading() {
  return <div className="grid flex-1 gap-4 p-5 sm:grid-cols-[288px_minmax(0,1fr)]" role="status" aria-label="Loading warehouse catalog"><div className="space-y-2">{Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="h-11" />)}</div><div className="space-y-3"><Skeleton className="h-8 w-2/5" /><Skeleton className="h-28" /><Skeleton className="h-72" /></div></div>;
}

export default function WarehouseView() {
  const [catalogState, setCatalogState] = useState<CatalogState>({ status: "loading" });
  const [detailState, setDetailState] = useState<DetailState>({ status: "idle" });
  const [query, setQuery] = useState("");
  const [columnQuery, setColumnQuery] = useState("");
  const [layer, setLayer] = useState<LayerFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [season, setSeason] = useState("");
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [shotPlayer, setShotPlayer] = useState("");
  const selectedRef = useRef<string | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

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
        const first = catalog.tables[0];
        setSelected(current => current ?? first?.name ?? null);
        if (!selectedRef.current && first && first.coverage.season_count > 1 && first.coverage.season_max) setSeason(current => current || first.coverage.season_max || "");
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

  const selectTable = (name: string) => {
    const summary = catalog?.tables.find(table => table.name === name);
    setSelected(name);
    setSeason(summary && summary.coverage.season_count > 1 && summary.coverage.season_max ? summary.coverage.season_max : "");
    setColumnQuery("");
    setPage(0);
  };

  const changeSeason = (value: string) => {
    setSeason(value);
    setPage(0);
  };

  const controls = catalog ? (selected ? <>
    <div className="relative w-full min-w-40 sm:w-60">
      <Search aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
      <TextField type="search" aria-label="Filter columns in this table" placeholder="Filter columns" value={columnQuery} onChange={event => setColumnQuery(event.target.value)} className="pl-9" />
    </div>
  </> : <>
    <span className="text-meta tabular-nums text-ink-3">{catalog.tables.length} tables</span>
    <div className="relative w-full min-w-40 sm:w-60">
      <Search aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
      <TextField type="search" aria-label="Search tables and columns" placeholder="Filter tables" value={query} onChange={event => setQuery(event.target.value)} className="pl-9" />
    </div>
    <SegmentedControl options={LAYERS} value={layer} onChange={setLayer} label="Warehouse layer" labels={{ all: "All", silver: "Core", gold: "Derived" }} className="shrink-0" />
  </>) : null;

  return <section className="flex min-h-0 min-w-0 flex-col lg:h-full lg:overflow-hidden" aria-label="Warehouse explorer">
    {catalogState.status === "error" ? <CatalogError onRetry={() => setAttempt(value => value + 1)} /> : catalogState.status === "loading" || !catalog ? <CatalogLoading /> : <div className="flex min-h-0 flex-1 flex-col lg:overflow-y-auto">
      <div className={`flex flex-col${selected ? "" : " lg:flex-row lg:items-start"}`}>
        {selected ? null : <WarehouseTableList visibleTables={visibleTables} layer={layer} onSelect={selectTable} />}
        <div className={`min-w-0 flex-1${selected ? "" : " lg:border-l"}`}>
          <WarehouseDetailPanel key={selected ?? "none"} selectedSummary={selectedSummary} tables={selected ? catalog.tables : visibleTables} onSelect={selectTable} onBack={selected ? () => setSelected(null) : null} detailState={detailState} season={season} onSeasonChange={changeSeason} shotPlayer={shotPlayer} query={columnQuery} page={page} onPageChange={setPage} controls={controls} />
        </div>
      </div>
    </div>}
  </section>;
}
