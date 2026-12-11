"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import type { SortingState } from "@tanstack/react-table";
import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DataState } from "@/components/ds/DataState";
import { fmtRows, PRIORITY_COLUMN_COUNT } from "./format";
import { countFittingColumns, WarehouseSampleGrid, type SampleShape } from "./sample-grid";
import { detailComplete, rowsTarget } from "./use-detail-rows";

function ColumnToggle({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return <button type="button" aria-pressed={checked} onClick={onToggle} className="flex h-8 w-full touch-manipulation items-center gap-2 rounded-control px-2 text-left text-ui text-ink-2 transition-colors duration-150 motion-reduce:transition-none hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
    <span className="flex size-4 shrink-0 items-center justify-center">{checked ? <Check aria-hidden="true" width={13} height={13} className="text-accent-ink" /> : null}</span>
    <span>{label}</span>
  </button>;
}

function RowsStatus({ detail, settled }: { detail: TableDetail; settled: boolean }) {
  const loaded = detail.rows.length;
  if (!settled) {
    const target = rowsTarget(detail.count);
    if (loaded >= target) return null;
    return <p role="status" className="mt-2 text-right text-meta tabular-nums text-ink-3">Loading rows — {fmtRows(loaded)} of {fmtRows(target)}</p>;
  }
  if (loaded < detail.count) return <p className="mt-2 text-right text-meta tabular-nums text-ink-3">Showing {fmtRows(loaded)} of {fmtRows(detail.count)} rows</p>;
  return null;
}

export function SampleSection({ detail, season, onSeasonChange, query, onQueryChange, sampleColumns, sampleNoise, sampleShape, showAllColumns, showTechnical, onToggleAllColumns, onToggleTechnical, variantCount, showVariants, onToggleVariants, settled, sorting, onSortingChange, schemaDisclosure }: {
  detail: TableDetail;
  season: string;
  onSeasonChange: (season: string) => void;
  query: string;
  onQueryChange: (query: string) => void;
  schemaDisclosure: ReactNode;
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
    return sampleColumns.slice(0, countFittingColumns(sampleColumns, detail.rows, sampleShape, gridWidth, PRIORITY_COLUMN_COUNT));
  }, [sampleColumns, showAllColumns, detail.rows, sampleShape, gridWidth]);
  const hiddenColumnCount = sampleColumns.length - gridColumns.length;
  const gridExpanded = gridColumns.length === sampleColumns.length && sampleColumns.length > PRIORITY_COLUMN_COUNT;
  const sortable = detailComplete(detail);
  return <section ref={sectionRef} aria-label="Table rows">
    <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-2">
      {detail.seasons.length ? <select aria-label="Filter sample rows by season" className="h-8 rounded-control bg-field px-3 text-ui font-medium text-ink shadow-btn" value={season} onChange={event => onSeasonChange(event.target.value)}><option value="">All seasons</option>{detail.seasons.map(value => <option key={value} value={value}>{value}</option>)}</select> : null}
      <div className="relative w-44 min-w-36">
        <Search aria-hidden="true" width={14} height={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
        <TextField type="search" aria-label="Filter columns in this table" placeholder="Filter columns" value={query} onChange={event => onQueryChange(event.target.value)} className="h-8 pl-9" />
      </div>
      {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 || sampleNoise.size || variantCount ? <Popover>
        <PopoverTrigger asChild><Button variant="quiet" size="sm">Columns{hiddenColumnCount ? <span className="tabular-nums text-ink-3">+{hiddenColumnCount}</span> : null}<ChevronDown aria-hidden="true" width={12} height={12} className="text-ink-3" /></Button></PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} collisionPadding={12} className="w-52 gap-1 p-1.5" aria-label="Column display options">
          {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 ? <ColumnToggle checked={showAllColumns} label={`All columns (${sampleColumns.length})`} onToggle={onToggleAllColumns} /> : null}
          {variantCount ? <ColumnToggle checked={showVariants} label={`Alternate metrics (${variantCount})`} onToggle={onToggleVariants} /> : null}
          {sampleNoise.size ? <ColumnToggle checked={showTechnical} label={`Technical columns (${sampleNoise.size})`} onToggle={onToggleTechnical} /> : null}
        </PopoverContent>
      </Popover> : null}
      {schemaDisclosure}
    </div>
    {detail.rows.length ? <WarehouseSampleGrid columns={gridColumns} rows={detail.rows} shape={sampleShape} fitted={!gridExpanded} width={gridWidth} tableName={detail.table} version={`${detail.table}:${gridColumns.length}:${showAllColumns ? "all" : "priority"}`} sorting={sorting} onSortingChange={onSortingChange} sortable={sortable} /> : settled || detail.returned === 0 ? <DataState tone="absent" label="No rows match this selection" /> : null}
    <RowsStatus detail={detail} settled={settled} />
  </section>;
}
