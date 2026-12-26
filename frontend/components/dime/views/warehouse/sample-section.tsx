"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckIcon, CaretDownIcon, ColumnsIcon, InfoIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import type { SortingState } from "@tanstack/react-table";
import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DataState } from "@/components/ds/DataState";
import { Checkbox } from "@/components/ds/Checkbox";
import { fmtCell, fmtDate, fmtDateTime, fmtRelativeAge, fmtRows, PRIORITY_COLUMN_COUNT, sourceLabel } from "./format";
import { tableDomainLabel } from "./table-identity";
import { SchemaTable } from "./schema-disclosure";
import { countFittingColumns, splitSmallSamples, WarehouseSampleGrid, type SampleShape } from "./sample-grid";
import { detailComplete, rowsTarget } from "./use-detail-rows";

function ColumnToggle({ checked, label, onToggle, ref }: { checked: boolean; label: string; onToggle: () => void; ref?: React.Ref<HTMLButtonElement> }) {
  return <button ref={ref} type="button" aria-pressed={checked} onClick={onToggle} className="flex h-8 touch-manipulation items-center gap-2 rounded-control px-2.5 text-left text-ui text-ink-2 transition-colors duration-150 motion-reduce:transition-none hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
    <span className={`flex size-4 shrink-0 items-center justify-center rounded-sm border ${checked ? "border-ink-2" : "border-line-strong"}`}>{checked ? <CheckIcon aria-hidden="true" width={14} height={14} className="text-ink" /> : null}</span>
    <span>{label}</span>
  </button>;
}

function seasonOptions(seasons: string[]) {
  return [{ value: "", label: "All seasons" }, ...seasons.map(value => ({ value, label: value }))];
}

function SmallSampleToggle({ checked, legend, compactLegend, onToggle }: { checked: boolean; legend: string; compactLegend: string; onToggle: () => void }) {
  return <label className="flex h-8 touch-manipulation select-none items-center max-[760px]:h-11 gap-2 rounded-control border border-transparent bg-transparent px-2.5 text-ui text-ink-2 transition-colors duration-150 motion-reduce:transition-none hover:border-line-strong hover:bg-hover/60 hover:text-ink focus-within:border-accent-ink">
    <Checkbox checked={checked} onChange={onToggle} aria-label={`Include small samples, ${legend}`} />
    <span className="flex flex-col gap-x-2 leading-tight sm:flex-row sm:items-baseline">
      <span>Small samples</span>
      <span className="text-meta tabular-nums text-ink-3">{compactLegend}</span>
    </span>
  </label>;
}

function fmtDateOrRaw(value: string): string {
  const parsed = fmtDate(value);
  return parsed === "Not recorded" ? value : parsed;
}

function rowsTextFor(detail: TableDetail, settled: boolean, visibleCount?: number): { text: string; detailText: string; loading: boolean } {
  const loaded = detail.rows.length;
  if (visibleCount != null && visibleCount !== loaded) {
    const count = `${fmtRows(visibleCount)} of ${fmtRows(loaded)} rows`;
    return { text: count, detailText: `${count} match the row filter`, loading: false };
  }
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

function ProvenanceControl({ detail, settled, visibleCount }: { detail: TableDetail; settled: boolean; visibleCount?: number }) {
  const rows = rowsTextFor(detail, settled, visibleCount);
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
    <div className="ml-auto flex h-8 min-w-0 max-w-full shrink items-center max-[760px]:h-11 gap-1 text-meta leading-4 text-ink-3">
      <span className="block min-w-0 truncate px-1">
        <span className="tabular-nums">{rows.text}</span>
        {sourceSummary ? <span>{`, ${sourceSummary}`}</span> : null}
        {freshnessText ? <span className={stale ? "text-orange" : "max-sm:hidden"}>{`, ${freshnessText}`}</span> : null}
      </span>
      <Popover>
        <PopoverTrigger asChild><Button variant="quiet" size="xs" aria-label={`${accessibleSummary}. Show source and freshness details`} className="size-8 rounded-control max-[760px]:size-11 border border-transparent px-0 text-ink-3 hover:border-line-strong hover:bg-hover/60 hover:text-ink focus-visible:border-accent-ink">
          <InfoIcon aria-hidden="true" width={14} height={14} />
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
    </div>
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
    if (!gridWidth) return sampleColumns.slice(0, PRIORITY_COLUMN_COUNT);
    return sampleColumns.slice(0, countFittingColumns(sampleColumns, detail.rows, gridWidth, 3));
  }, [sampleColumns, showAllColumns, detail.rows, gridWidth]);
  const sampleSplit = useMemo(() => splitSmallSamples(detail.columns, detail.rows), [detail.columns, detail.rows]);
  const [includeSmallSamples, setIncludeSmallSamples] = useState(true);
  const [rowQuery, setRowQuery] = useState("");
  const rowFilteredRows = useMemo(() => {
    const needle = rowQuery.trim().toLowerCase();
    if (!needle) return detail.rows;
    return detail.rows.filter(row => gridColumns.some(column => fmtCell(row[column.name]).toLowerCase().includes(needle)));
  }, [detail.rows, gridColumns, rowQuery]);
  const smallSampleRows = useMemo(() => new Set(sampleSplit.small), [sampleSplit.small]);
  const visibleRows = includeSmallSamples ? rowFilteredRows : rowFilteredRows.filter(row => !smallSampleRows.has(row));
  const rowFiltering = Boolean(rowQuery.trim());
  const hiddenColumnCount = sampleColumns.length - gridColumns.length;
  const defaultHiddenCount = detail.columns.length - sampleColumns.length;
  const filtering = Boolean(query.trim());
  const allColumnsControlVisible = sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 && (hiddenColumnCount > 0 || showAllColumns);
  const gridExpanded = gridColumns.length === sampleColumns.length && sampleColumns.length > PRIORITY_COLUMN_COUNT;
  const sortable = detailComplete(detail);
  const sampleGrid = <WarehouseSampleGrid columns={gridColumns} rows={visibleRows} shape={sampleShape} fitted={!gridExpanded} width={gridWidth} version={`${detail.table}:${gridColumns.length}:${showAllColumns ? "all" : "priority"}:${includeSmallSamples ? "samples-included" : "samples-hidden"}`} sorting={sorting} onSortingChange={onSortingChange} sortable={sortable} stabilizedDefault={stabilizedDefault} sampleBasisColumns={detail.columns} />;
  return <section ref={sectionRef} className="max-[360px]:-mx-3">
    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-2 max-[360px]:px-3">
      {detail.seasons.length > 1 ? <Select aria-label={season ? `Season ${season}` : "All seasons"} value={season} onValueChange={onSeasonChange} options={seasonOptions(detail.seasons)} prefix={season ? "Season " : undefined} className="h-8 w-auto min-w-0 gap-1.5 max-[760px]:h-11 rounded-control border-transparent bg-transparent px-2.5 text-ui font-normal text-ink-2 shadow-none hover:border-line-strong hover:bg-hover/60 hover:text-ink focus-visible:border-accent-ink focus-visible:bg-transparent [&>svg]:size-3.5" contentClassName="min-w-36" /> : null}
      <div className="relative min-w-32 flex-1 sm:min-w-40 sm:max-w-56">
        <MagnifyingGlassIcon aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-ink-3" />
        <TextField type="search" aria-label="Filter rows" placeholder="Filter rows" value={rowQuery} onChange={event => setRowQuery(event.target.value)} className="h-8 w-full border-transparent max-[760px]:h-11 bg-transparent px-2.5 pl-8 text-ui shadow-none transition-colors hover:border-line-strong hover:bg-hover/60 focus:border-accent-ink focus:bg-transparent" />
      </div>
      <Popover>
        <PopoverTrigger asChild><Button variant="quiet" size="sm" aria-label={`Columns, ${gridColumns.length} of ${detail.columns.length} shown`} className="group h-8 gap-1.5 border max-[760px]:h-11 max-sm:w-11 max-sm:px-0 border-transparent bg-transparent px-2.5 font-normal text-ink-2 shadow-none hover:border-line-strong hover:bg-hover/60 hover:text-ink focus-visible:border-accent-ink aria-expanded:border-line-strong">
          <ColumnsIcon size={18} aria-hidden="true" className="sm:hidden" />
          <span className="max-sm:sr-only">Columns</span>
          <CaretDownIcon aria-hidden="true" width={14} height={14} className="text-ink-3 max-sm:hidden transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
        </Button></PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} collisionPadding={12} className="w-[36rem] max-w-[calc(100vw-2rem)] gap-2 p-2" aria-label="Column display and schema">
          <div className="relative">
            <MagnifyingGlassIcon aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-ink-3" />
            <TextField type="search" aria-label="Filter columns in this table" placeholder="Filter columns" value={query} onChange={event => onQueryChange(event.target.value)} className="h-8 w-full px-2.5 pl-8 font-medium" />
          </div>
          {!filtering ? <p className="px-1 pb-1 text-meta tabular-nums text-ink-3">{gridColumns.length} of {detail.columns.length} columns{hiddenColumnCount ? `, ${hiddenColumnCount} lower priority` : ""}{defaultHiddenCount ? `, ${defaultHiddenCount} hidden by default` : ""}</p> : null}
          {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 || sampleNoise.size || variantCount ? <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 pb-1">
            {allColumnsControlVisible ? <ColumnToggle checked={showAllColumns} label={`All columns (${sampleColumns.length})`} onToggle={onToggleAllColumns} /> : null}
            {variantCount ? <ColumnToggle checked={showVariants} label={`Alternate metrics (${variantCount})`} onToggle={onToggleVariants} /> : null}
            {sampleNoise.size ? <ColumnToggle checked={showTechnical} label={`Technical columns (${sampleNoise.size})`} onToggle={onToggleTechnical} /> : null}
          </div> : null}
          <SchemaTable detail={detail} schemaColumns={schemaColumns} schemaHasNotes={schemaHasNotes} />
        </PopoverContent>
      </Popover>
      {sampleSplit.legend && sampleSplit.compactLegend ? <SmallSampleToggle checked={includeSmallSamples} legend={sampleSplit.legend} compactLegend={sampleSplit.compactLegend} onToggle={() => setIncludeSmallSamples(current => !current)} /> : null}
      <ProvenanceControl detail={detail} settled={settled} visibleCount={rowFiltering ? visibleRows.length : undefined} />
    </div>
    {detail.rows.length ? visibleRows.length ? sampleGrid : rowFiltering ? <DataState tone="absent" label="No rows match this filter" detail="Clear the row filter to show more rows." /> : <DataState tone="absent" label="All rows are small samples" detail="Select Small samples to show them." /> : settled || detail.returned === 0 ? <DataState tone="absent" label="No rows match this selection" /> : null}
  </section>;
}
