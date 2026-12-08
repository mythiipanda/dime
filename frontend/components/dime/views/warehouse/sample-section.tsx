"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { TableDetail, WarehouseColumn } from "@/lib/warehouse";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { fmtRows, PAGE_SIZE, PRIORITY_COLUMN_COUNT } from "./format";
import { WarehouseSampleGrid, type SampleShape } from "./sample-grid";

export function SampleSection({ detail, sampleColumns, gridColumns, sampleNoise, sampleShape, showAllColumns, showTechnical, onToggleAllColumns, onToggleTechnical, page, canPrevious, canNext, onPrevious, onNext, schemaDisclosure }: {
  detail: TableDetail;
  schemaDisclosure: ReactNode;
  sampleColumns: WarehouseColumn[];
  gridColumns: WarehouseColumn[];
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
  const gridExpanded = gridColumns.length === sampleColumns.length && sampleColumns.length > PRIORITY_COLUMN_COUNT;
  const offset = detail.offset ?? page * PAGE_SIZE;
  return <section ref={sectionRef} aria-labelledby="warehouse-sample-heading">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5"><h4 id="warehouse-sample-heading" className="font-head text-ui font-bold text-ink">Sample rows</h4><span className="text-meta tabular-nums text-ink-3">{gridColumns.length} columns shown</span>{schemaDisclosure}</div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {sampleColumns.length > PRIORITY_COLUMN_COUNT + 2 ? <Button variant="quiet" size="sm" aria-pressed={showAllColumns} onClick={onToggleAllColumns}>{showAllColumns ? `Show ${PRIORITY_COLUMN_COUNT} priority columns` : `Show all ${sampleColumns.length} columns`}</Button> : null}
          {sampleNoise.size ? <Button variant="quiet" size="sm" aria-pressed={showTechnical} onClick={onToggleTechnical}>{showTechnical ? "Hide technical columns" : `Show ${sampleNoise.size} technical columns`}</Button> : null}
        </div>
        <div className="flex items-center gap-2 whitespace-nowrap">
          <Button variant="quiet" size="sm" disabled={!canPrevious} onClick={onPrevious}><ChevronLeft width={13} height={13} /> Previous</Button>
          <span className="text-meta tabular-nums text-ink-3">{fmtRows(offset + 1)}-{fmtRows(offset + detail.returned)} of {fmtRows(detail.count)}</span>
          <Button variant="quiet" size="sm" disabled={!canNext} onClick={onNext}>Next <ChevronRight width={13} height={13} /></Button>
        </div>
      </div>
    </div>
    {detail.rows.length ? <WarehouseSampleGrid columns={gridColumns} rows={detail.rows} shape={sampleShape} fitted={!gridExpanded} width={gridWidth} tableName={detail.table} version={`${detail.table}:${page}:${gridColumns.length}:${showAllColumns ? "all" : "priority"}`} /> : <DataState tone="absent" label="No rows match this selection" />}
  </section>;
}
