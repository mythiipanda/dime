"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, Check, ChevronDown, Search } from "lucide-react";
import type { SortingState } from "@tanstack/react-table";
import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DataState } from "@/components/ds/DataState";
import { fmtDate, fmtDateTime, fmtRelativeAge, fmtRows, PRIORITY_COLUMN_COUNT } from "./format";
import { SchemaTable } from "./schema-disclosure";
import { countFittingColumns, WarehouseSampleGrid, type SampleShape } from "./sample-grid";
import { detailComplete, rowsTarget } from "./use-detail-rows";

function ColumnToggle({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return <button type="button" aria-pressed={checked} onClick={onToggle} className="flex h-8 touch-manipulation items-center gap-2 rounded-control px-2 text-left text-ui text-ink-2 transition-colors duration-150 motion-reduce:transition-none hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
    <span className="flex size-4 shrink-0 items-center justify-center">{checked ? <Check aria-hidden="true" width={13} height={13} className="text-accent-ink" /> : null}</span>
    <span>{label}</span>
  </button>;
}

function seasonOptions(seasons: string[]) {
  return [{ value: "", label: "All seasons" }, ...seasons.map(value => ({ value, label: value }))];
}

function RowsStatus({ detail, settled }: { detail: TableDetail; settled: boolean }) {
  const loaded = detail.rows.length;
  const target = rowsTarget(detail.count);
  const rowsText = !settled && loaded < target ? `${fmtRows(loaded)} of ${fmtRows(detail.count)} rows loaded` : loaded < detail.count ? `Showing ${fmtRows(loaded)} of ${fmtRows(detail.count)} rows` : `${fmtRows(detail.count)} rows`;
  const fetchedValue = detail.freshness.last_fetch ?? detail.last_fetch;
  const fetched = fetchedValue && Number.isFinite(Date.parse(fetchedValue)) ? fetchedValue : null;
  const age = fmtRelativeAge(fetched);
  const stale = fetched ? Date.now() - Date.parse(fetched) > 30 * 86400000 : false;
  const fetchedTip = fetched ? `Fetched ${fmtDateTime(fetched)}${age && age !== "today" ? ` · ${age}` : ""}` : undefined;
  return <p role={!settled && loaded < target ? "status" : undefined} className="ml-auto flex min-w-0 max-w-full flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5 text-right text-meta tabular-nums leading-5 text-ink-3">
    <span className="text-ink-2">{rowsText}</span>
    {fetched ? <span title={fetchedTip} className={`inline-flex items-baseline gap-1 ${stale ? "text-orange" : ""}`}>
      <Calendar aria-hidden="true" width={10} height={10} className={`translate-y-px ${stale ? "" : "text-ink-3"}`} />
      fetched {fmtDate(fetched)}
    </span> : null}
  </p>;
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
  const hiddenColumnCount = sampleColumns.length - gridColumns.length;
  const defaultHiddenCount = detail.columns.length - sampleColumns.length;
  const filtering = Boolean(query.trim());
  const gridExpanded = gridColumns.length === sampleColumns.length && sampleColumns.length > PRIORITY_COLUMN_COUNT;
  const sortable = detailComplete(detail);
  return <section ref={sectionRef} aria-label="Table rows">
    <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-2">
      {detail.seasons.length ? <div className="relative w-48 min-w-36">
        <Select aria-label="Filter sample rows by season" value={season} onValueChange={onSeasonChange} options={seasonOptions(detail.seasons)} className="h-8 w-full px-2.5 pl-[3.625rem]" contentClassName="min-w-36" />
        <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-meta text-ink-3">Season</span>
      </div> : null}
      <Popover>
        <PopoverTrigger asChild><button type="button" className="ds-field group flex h-8 w-auto touch-manipulation items-center gap-2.5 px-2.5 text-left text-ui">
          <span className="text-meta text-ink-3">Columns</span>
          <span className="font-medium tabular-nums text-ink">{gridColumns.length} of {detail.columns.length}</span>
          <ChevronDown aria-hidden="true" width={13} height={13} className="text-ink-3 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
        </button></PopoverTrigger>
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
      <RowsStatus detail={detail} settled={settled} />
    </div>
    {detail.rows.length ? <WarehouseSampleGrid columns={gridColumns} rows={detail.rows} shape={sampleShape} fitted={!gridExpanded} width={gridWidth} tableName={detail.table} version={`${detail.table}:${gridColumns.length}:${showAllColumns ? "all" : "priority"}`} sorting={sorting} onSortingChange={onSortingChange} sortable={sortable} stabilizedDefault={stabilizedDefault} /> : settled || detail.returned === 0 ? <DataState tone="absent" label="No rows match this selection" /> : null}
  </section>;
}
