"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { getWarehouseCatalog, type WarehouseCatalog } from "@/lib/warehouse";
import { consumeWarehouseShotHandoff } from "@/lib/warehouse-handoff";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Skeleton } from "@/components/ds/Skeleton";
import { TextField } from "@/components/ds/TextField";
import { tableMatches } from "./warehouse/format";
import { WarehouseTableList } from "./warehouse/table-list";
import { WarehouseDetailPanel } from "./warehouse/detail-panel";
import { useWarehouseDetailRows } from "./warehouse/use-detail-rows";

const LAYERS = ["all", "silver", "gold"] as const;
type LayerFilter = typeof LAYERS[number];

type CatalogState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; catalog: WarehouseCatalog };

function CatalogError({ onRetry }: { onRetry: () => void }) {
  return (
    <ErrorSurface
      compact
      level={2}
      title="The warehouse catalog couldn't be loaded"
      detail="The live table catalog is unreachable."
      onRetry={onRetry}
    />
  );
}

function CatalogLoading() {
  return <div className="grid flex-1 gap-4 p-5 sm:grid-cols-[288px_minmax(0,1fr)]" role="status" aria-label="Loading warehouse catalog"><div className="space-y-2">{Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="h-11" />)}</div><div className="space-y-3"><Skeleton className="h-8 w-2/5" /><Skeleton className="h-28" /><Skeleton className="h-72" /></div></div>;
}

export default function WarehouseView() {
  const [catalogState, setCatalogState] = useState<CatalogState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [columnQuery, setColumnQuery] = useState("");
  const [layer, setLayer] = useState<LayerFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [season, setSeason] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [shotPlayer, setShotPlayer] = useState("");
  const selectedRef = useRef<string | null>(null);
  const detailRegionRef = useRef<HTMLDivElement>(null);
  const focusSwitcherAfterSelect = useRef(false);
  const focusBrowserAfterBack = useRef(false);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

  useEffect(() => {
    const handoff = consumeWarehouseShotHandoff();
    if (!handoff) return;
    setSelected("silver_shots");
    setSeason("");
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


  const detailState = useWarehouseDetailRows(selected, season);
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
  };

  const changeSeason = (value: string) => {
    setSeason(value);
  };

  const selectTableFromBrowser = (name: string) => {
    focusSwitcherAfterSelect.current = true;
    selectTable(name);
  };

  const browseAllTables = () => {
    focusBrowserAfterBack.current = true;
    setSelected(null);
  };

  useEffect(() => {
    if (selected && focusSwitcherAfterSelect.current) {
      focusSwitcherAfterSelect.current = false;
      requestAnimationFrame(() => detailRegionRef.current?.querySelector<HTMLElement>('[aria-label^="Warehouse table:"]')?.focus());
    }
    if (!selected && focusBrowserAfterBack.current) {
      focusBrowserAfterBack.current = false;
      requestAnimationFrame(() => detailRegionRef.current?.querySelector<HTMLElement>('input[aria-label="Search tables and columns"]')?.focus());
    }
  }, [selected]);

  const controls = catalog ? (selected ? null : <>
    <span className="text-meta tabular-nums text-ink-3">{catalog.tables.length} tables</span>
    <div className="relative w-full min-w-40 sm:w-60">
      <MagnifyingGlassIcon aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
      <TextField type="search" aria-label="Search tables and columns" placeholder="Filter tables" value={query} onChange={event => setQuery(event.target.value)} className="pl-9" />
    </div>
    <SegmentedControl options={LAYERS} value={layer} onChange={setLayer} label="Warehouse layer" labels={{ all: "All", silver: "Core", gold: "Derived" }} className="shrink-0" />
  </>) : null;

  return <section className="flex min-h-0 min-w-0 flex-col lg:h-full lg:overflow-hidden" aria-label="Warehouse explorer">
    {catalogState.status === "error" ? <CatalogError onRetry={() => setAttempt(value => value + 1)} /> : catalogState.status === "loading" || !catalog ? <CatalogLoading /> : <div className="flex min-h-0 flex-1 flex-col lg:overflow-y-auto">
      <div className={`flex flex-col${selected ? "" : " lg:flex-row lg:items-start"}`}>
        {selected ? null : <WarehouseTableList visibleTables={visibleTables} layer={layer} onSelect={selectTableFromBrowser} />}
        <div ref={detailRegionRef} className={`min-w-0 flex-1${selected ? "" : " lg:border-l"}`}>
          <WarehouseDetailPanel selectedSummary={selectedSummary} tables={selected ? catalog.tables : visibleTables} onSelect={selectTable} onBack={selected ? browseAllTables : null} detailState={detailState} season={season} onSeasonChange={changeSeason} shotPlayer={shotPlayer} query={columnQuery} onQueryChange={setColumnQuery} controls={controls} />
        </div>
      </div>
    </div>}
  </section>;
}
