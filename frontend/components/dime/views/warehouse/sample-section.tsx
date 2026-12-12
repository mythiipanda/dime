"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import type { SortingState } from "@tanstack/react-table";
import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DataState } from "@/components/ds/DataState";
import { Checkbox } from "@/components/ds/Checkbox";
import { Tooltip } from "@/components/motion/tooltip";
import { fmtDate, fmtDateTime, fmtRelativeAge, fmtRows, PRIORITY_COLUMN_COUNT, sourceLabel } from "./format";
import { tableDomainLabel } from "./table-identity";
import { SchemaTable } from "./schema-disclosure";
import { countFittingColumns, splitSmallSamples, WarehouseSampleGrid, type SampleShape } from "./sample-grid";
import { detailComplete, rowsTarget } from "./use-detail-rows";

function ColumnToggle({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return <button type="button" aria-pressed={checked} onClick={onToggle} className="flex h-8 touch-manipulation items-center gap-2 rounded-control px-2 text-left text-ui text-ink-2 transition-colors duration-150 motion-reduce:transition-none hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
    <span className={`flex size-4 shrink-0 items-center justify-center rounded-sm border ${checked ? "border-ink-2" : "border-line-strong"}`}>{checked ? <Check aria-hidden="true" width={13} height={13} className="text-ink" /> : null}</span>
    <span>{label}</span>
  </button>;
}

function seasonOptions(seasons: string[]) {
  return [{ value: "", label: "All seasons" }, ...seasons.map(value => ({ value, label: value }))];
}

function SmallSampleToggle({ checked, legend, onChange }: { checked: boolean; legend: string; onChange: (checked: boolean) => void }) {
  const control = <label className="group flex h-8 touch-manipulation cursor-pointer items-center gap-2 rounded-control px-2 text-ui text-ink-2 transition-colors duration-150 motion-reduce:transition-none hover:bg-hover hover:text-ink">
    <Checkbox checked={checked} onChange={event => onChange(event.target.checked)} className="checked:border-ink-2 checked:bg-transparent checked:opacity-100 [&+svg]:text-ink" />
    <span>Include small samples</span>
  </label>;
  return <Tooltip content={`Small samples have ${legend}.`} side="bottom" align="start" sideOffset={5}>{control}</Tooltip>;
}

function FilterDivider() {
  return <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-line-strong sm:block" />;
}

function fmtDateOrRaw(value: string): string {
  const parsed = fmtDate(value);
  return parsed === "Not recorded" ? value : parsed;
}

function rowsTextFor(detail: TableDetail, settled: boolean): { text: string; detailText: string; loading: boolean } {
  const loaded = detail.rows.length;
  const target = rowsTarget(detail.count);
  const count = `${fmtRows(loaded)} of ${fmtRows(detail.count)} rows`;
  if (!settled && loaded < target) return { text: count, detailText: `${count} loaded`, loading: true };
  if (loaded < detail.count) return { text: count, detailText: `Showing ${count}`, loading: false };
  return { text: `${fmtRows(detail.count)} rows`, detailText: `${fmtRows(detail.count)} rows`, loading: false };
}

function coverageText(detail: TableDetail): string | null {
  if (!detail.coverage.season_count || !detail.coverage.season_max) return null;
  return !detail.coverage.season_min || detail.coverage.season_min === detail.coverage.season_max ? detail.coverage.season_max : `${detail.coverage.season_min} – ${detail.coverage.season_max}`;
}

function ProvenanceRow({ label, children, stale = false }: { label: string; children: ReactNode; stale?: boolean }) {
  return <div className="contents">
    <dt className="text-ink-3">{label}</dt>
    <dd className={`min-w-0 ${stale ? "text-orange" : "text-ink"}`}>{children}</dd>
  </div>;
}

function ProvenanceControl({ detail, settled }: { detail: TableDetail; settled: boolean }) {
  const rows = rowsTextFor(detail, settled);
  const sourceText = detail.sources.length ? detail.sources.map(sourceLabel).join(", ") : null;
  const sourceSummary = detail.sources.length === 1 ? sourceLabel(detail.sources[0]) : detail.sources.length > 1 ? `${detail.sources.length} sources` : null;
  const coverage = coverageText(detail);
  const dataThroughValue = detail.freshness.data_through || detail.coverage.data_through;
  const dataThrough = dataThroughValue ? fmtDateOrRaw(dataThroughValue) : null;
  const fetchedValue = detail.freshness.last_fetch ?? detail.last_fetch;
  const fetched = fetchedValue && Number.isFinite(Date.parse(fetchedValue)) ? fetchedValue : null;
  const age = fmtRelativeAge(fetched);
  const stale = fetched ? Date.now() - Date.parse(fetched) > 30 * 86400000 : false;
  const freshnessText = dataThrough ? `through ${dataThrough}` : fetched ? `fetched ${fmtDate(fetched)}` : null;
  const accessibleSummary = [rows.text, sourceSummary, freshnessText].filter(Boolean).join(", ");
  return <>
    {rows.loading ? <span role="status" className="sr-only">{rows.detailText}</span> : null}
    <Popover>
      <PopoverTrigger asChild><Button variant="quiet" size="sm" aria-label={`${accessibleSummary}. Show source and freshness details`} className="group ml-auto h-8 min-w-0 max-w-full shrink gap-1.5 px-2 font-normal text-ink-3 hover:text-ink [&>span]:min-w-0">
        <span className="block min-w-0 truncate text-meta leading-4">
          <span className="tabular-nums">{rows.text}</span>
          {sourceSummary ? <span>{` · ${sourceSummary}`}</span> : null}
          {freshnessText ? <span className={stale ? "text-orange" : undefined}>{` · ${freshnessText}`}</span> : null}
        </span>
        <ChevronDown aria-hidden="true" width={13} height={13} className="shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
      </Button></PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} collisionPadding={12} className="w-80 max-w-[calc(100vw-2rem)] gap-2 p-3" aria-label="Table data provenance details">
        <dl className="grid grid-cols-[5.75rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
          <ProvenanceRow label="Scope">{tableDomainLabel({ name: detail.table, layer: detail.layer })}</ProvenanceRow>
          <ProvenanceRow label="Rows">{rows.detailText}</ProvenanceRow>
          {coverage ? <ProvenanceRow label="Seasons">{coverage}</ProvenanceRow> : null}
          {sourceText ? <ProvenanceRow label="Source">{sourceText}</ProvenanceRow> : null}
          {dataThrough ? <ProvenanceRow label="Data through">{dataThrough}</ProvenanceRow> : null}
          {fetched ? <ProvenanceRow label="Updated" stale={stale}><span className="block">{fmtDateTime(fetched)}</span>{age && age !== "today" ? <span className="block">{age}</span> : null}</ProvenanceRow> : null}
        </dl>
      </PopoverContent>
    </Popover>
  </>;
}

export function SampleSection({ detail, season, onSeasonChange, query, onQueryChange, sampleColumns, sampleNoise, sampleShape, showAllColumns, showTechnical, onToggleAllColumns, onToggleTechnical, variantCount, showVariants, onToggleVariants, settled, sorting, onSortingChange, schemaColumns, schemaHasNotes, stabilizedDefault }: {
  detail: TableDetail;
  season: string;
  onSeasonChange: (season: string) => void;
  query: string;
  onQueryChange: (query: string) => void;
  schemaColumns: WarehouseColumn[];
  schemaHasNotes: boolean;
  stabilizedDefault: boolean;
  sampleColumns: WarehouseColumn[];
  sampleNoise: Set<string>;
  sampleShape: SampleShape;
  showAllColumns: boolean;
  showTechnical: boolean;
  onToggleAllColumns: () => void;
  onToggleTechnical: () => void;
  variantCount: number;
  showVariants: boolean;
  onToggleVariants: () => void;
  settled: boolean;
  sorting: SortingState;
  onSortingChange: React.Dispatch<React.SetStateAction<SortingState>>;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [gridWidth, setGridWidth] = useState(0);
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return undefined;
    const update = () => setGridWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [detail]);
  const gridColumns = useMemo(() => {
    if (showAllColumns || sampleColumns.length <= PRIORITY_COLUMN_COUNT + 2) return sampleColumns;
    return sampleColumns.slice(0, countFittingColumns(sampleColumns, detail.rows, gridWidth, PRIORITY_COLUMN_COUNT));
  }, [sampleColumns, showAllColumns, detail.rows, gridWidth]);
  const sampleSplit = useMemo(() => splitSmallSamples(detail.columns, detail.rows), [detail.columns, detail.rows]);
  const [includeSmallSamples, setIncludeSmallSamples] = useState(true);
  const visibleRows = includeSmallSamples ? detail.rows : sampleSplit.standard;
  const hiddenColumnCount = sampleColumns.length - gridColumns.length;
  const defaultHiddenCount = detail.columns.length - sampleColumns.length;
  const filtering = Boolean(query.trim());
  const gridExpanded = gridColumns.length === sampleColumns.length && sampleColumns.length > PRIORITY_COLUMN_COUNT;
  const sortable = detailComplete(detail);
  const sampleGrid = <WarehouseSampleGrid columns={gridColumns} rows={visibleRows} shape={sampleShape} fitted={!gridExpanded} width={gridWidth} version={`${detail.table}:${gridColumns.length}:${showAllColumns ? "all" : "priority"}:${includeSmallSamples ? "samples-included" : "samples-hidden"}`} sorting={sorting} onSortingChange={onSortingChange} sortable={sortable} stabilizedDefault={stabilizedDefault} sampleBasisColumns={detail.columns} />;
  return <section ref={sectionRef}>
    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-2">
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1 gap-y-1 rounded-control bg-inset p-0.5">
        {detail.seasons.length ? <>
          <div className="flex h-8 min-w-0 items-center rounded-control text-ui text-ink-2">
            <label htmlFor="warehouse-season-filter" className="shrink-0 pl-2 text-ink-3">Season</label>
            <Select id="warehouse-season-filter" aria-label="Season" value={season} onValueChange={onSeasonChange} options={seasonOptions(detail.seasons)} className="h-8 min-w-24 border-transparent bg-transparent px-1.5 font-normal text-ink-2 shadow-none hover:bg-hover" contentClassName="min-w-36" />
          </div>
          <FilterDivider />
        </> : null}
        <Popover>
          <PopoverTrigger asChild><Button variant="quiet" size="sm" className="group h-8 gap-1.5 bg-transparent px-2 font-normal text-ink-2 hover:bg-hover">
            <span className="text-ink-3">Columns</span>
            <span className="tabular-nums">{gridColumns.length} of {detail.columns.length}</span>
            <ChevronDown aria-hidden="true" width={13} height={13} className="text-ink-3 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
          </Button></PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} collisionPadding={12} className="w-[36rem] max-w-[calc(100vw-2rem)] gap-2 p-2" aria-label="Column display and schema">
            <div className="relative">
              <Search aria-hidden="true" width={13} height={13} className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-ink-3" />
              <TextField type="search" aria-label="Filter columns in this table" placeholder="Filter columns" value={query} onChange={event => onQueryChange(event.target.value)} className="h-8 w-full px-2.5 pl-8 font-medium" />
            </div>
            {!filtering && (hiddenColumnCount || defaultHiddenCount) ? <p className="px-1 pb-1 text-meta tabular-nums text-ink-3">{gridColumns.length} shown{hiddenColumnCount ? ` · ${hiddenColumnCount} lower priority` : ""}{defaultHiddenCount ? ` · ${defaultHiddenCount} hidden by default` : ""}</p> : null}
            {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 || sampleNoise.size || variantCount ? <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 pb-1">
              {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 ? <ColumnToggle checked={showAllColumns} label={`All columns (${sampleColumns.length})`} onToggle={onToggleAllColumns} /> : null}
              {variantCount ? <ColumnToggle checked={showVariants} label={`Alternate metrics (${variantCount})`} onToggle={onToggleVariants} /> : null}
              {sampleNoise.size ? <ColumnToggle checked={showTechnical} label={`Technical columns (${sampleNoise.size})`} onToggle={onToggleTechnical} /> : null}
            </div> : null}
            <SchemaTable detail={detail} schemaColumns={schemaColumns} schemaHasNotes={schemaHasNotes} />
          </PopoverContent>
        </Popover>
        {sampleSplit.legend ? <>
          <FilterDivider />
          <SmallSampleToggle checked={includeSmallSamples} legend={sampleSplit.legend} onChange={setIncludeSmallSamples} />
        </> : null}
      </div>
      <ProvenanceControl detail={detail} settled={settled} />
    </div>
    {detail.rows.length ? visibleRows.length ? sampleGrid : <DataState tone="absent" label="All rows are small samples" detail="They are hidden by the sample filter." /> : settled || detail.returned === 0 ? <DataState tone="absent" label="No rows match this selection" /> : null}
  </section>;
}
