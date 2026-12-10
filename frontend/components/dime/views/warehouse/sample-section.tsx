"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { Button } from "@/components/ds/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DataState } from "@/components/ds/DataState";
import { fmtRows, PAGE_SIZE, PRIORITY_COLUMN_COUNT } from "./format";
import { countFittingColumns, SAMPLE_CONTINUATION_WIDTH, WarehouseSampleGrid, type SampleShape } from "./sample-grid";

function ColumnToggle({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return <button type="button" aria-pressed={checked} onClick={onToggle} className="flex h-8 w-full touch-manipulation items-center gap-2 rounded-control px-2 text-left text-ui text-ink-2 transition-colors duration-150 motion-reduce:transition-none hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
    <span className="flex size-4 shrink-0 items-center justify-center">{checked ? <Check aria-hidden="true" width={13} height={13} className="text-accent-ink" /> : null}</span>
    <span>{label}</span>
  </button>;
}

export function SampleSection({ detail, season, onSeasonChange, sampleColumns, sampleNoise, sampleShape, showAllColumns, showTechnical, onToggleAllColumns, onToggleTechnical, page, canPrevious, canNext, onPrevious, onNext, schemaDisclosure }: {
  detail: TableDetail;
  season: string;
  onSeasonChange: (season: string) => void;
  schemaDisclosure: ReactNode;
  sampleColumns: WarehouseColumn[];
  sampleNoise: Set<string>;
  sampleShape: SampleShape;
  showAllColumns: boolean;
  showTechnical: boolean;
  onToggleAllColumns: () => void;
  onToggleTechnical: () => void;
  page: number;
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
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
    const fullWidthCount = countFittingColumns(sampleColumns, detail.rows, sampleShape, gridWidth, PRIORITY_COLUMN_COUNT);
    const width = fullWidthCount === sampleColumns.length ? gridWidth : gridWidth - SAMPLE_CONTINUATION_WIDTH;
    return sampleColumns.slice(0, countFittingColumns(sampleColumns, detail.rows, sampleShape, width, PRIORITY_COLUMN_COUNT));
  }, [sampleColumns, showAllColumns, detail.rows, sampleShape, gridWidth]);
  const continuationColumn = gridColumns.length < sampleColumns.length ? sampleColumns[gridColumns.length] : null;
  const gridExpanded = gridColumns.length === sampleColumns.length && sampleColumns.length > PRIORITY_COLUMN_COUNT;
  const offset = detail.offset ?? page * PAGE_SIZE;
  return <section ref={sectionRef} aria-labelledby="warehouse-sample-heading">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5"><h4 id="warehouse-sample-heading" className="font-head text-body font-bold text-ink">Sample rows</h4><span className="text-meta tabular-nums text-ink-3">{gridColumns.length} of {detail.columns.length} columns{!showTechnical && sampleNoise.size ? ` · ${sampleNoise.size} technical hidden` : ""}</span>{schemaDisclosure}</div>
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-2">
        {detail.seasons.length ? <select aria-label="Filter sample rows by season" className="h-8 rounded-control bg-field px-3 text-ui font-medium text-ink shadow-btn" value={season} onChange={event => onSeasonChange(event.target.value)}><option value="">All seasons</option>{detail.seasons.map(value => <option key={value} value={value}>{value}</option>)}</select> : null}
        {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 || sampleNoise.size ? <Popover>
          <PopoverTrigger asChild><Button variant="quiet" size="sm">Columns <ChevronDown aria-hidden="true" width={12} height={12} className="text-ink-3" /></Button></PopoverTrigger>
          <PopoverContent align="end" sideOffset={6} collisionPadding={12} className="w-44 gap-1 p-1.5" aria-label="Column display options">
            {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 ? <ColumnToggle checked={showAllColumns} label="All columns" onToggle={onToggleAllColumns} /> : null}
            {sampleNoise.size ? <ColumnToggle checked={showTechnical} label="Technical columns" onToggle={onToggleTechnical} /> : null}
          </PopoverContent>
        </Popover> : null}
      </div>
    </div>
    {detail.rows.length ? <WarehouseSampleGrid columns={gridColumns} rows={detail.rows} shape={sampleShape} fitted={!gridExpanded} width={gridWidth} tableName={detail.table} version={`${detail.table}:${page}:${gridColumns.length}:${showAllColumns ? "all" : "priority"}`} hiddenColumns={sampleColumns.length - gridColumns.length} continuationColumn={continuationColumn} onExpandColumns={onToggleAllColumns} /> : <DataState tone="absent" label="No rows match this selection" />}
    {detail.rows.length ? <div className="mt-2 flex items-center justify-end gap-1 whitespace-nowrap">
      <Button variant="quiet" size="sm" disabled={!canPrevious} onClick={onPrevious}><ChevronLeft width={13} height={13} /> Previous</Button>
      <span className="px-1 text-meta tabular-nums text-ink-3">{fmtRows(offset + 1)}-{fmtRows(offset + detail.returned)} of {fmtRows(detail.count)}</span>
      <Button variant="quiet" size="sm" disabled={!canNext} onClick={onNext}>Next <ChevronRight width={13} height={13} /></Button>
    </div> : null}
  </section>;
}
