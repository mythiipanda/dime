"use client";

import { useMemo, useState } from "react";
import type { TableDetail, WarehouseTableSummary } from "@/lib/warehouse";
import { ShotsExplorer } from "@/components/shell/ShotsExplorer";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { coverageText, fmtRows, fmtTime, isIdColumn, isNumericType, NO_BAR_RE, PLAYER_ID_RE, PLAYER_NAME_RE, TEAM_RE, columnNumericRange, unitCount, PAGE_SIZE, PRIORITY_COLUMN_COUNT } from "./format";
import { SchemaDisclosure } from "./schema-disclosure";
import { SampleSection } from "./sample-section";

export type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: TableDetail };

function ProvenanceStrip({ detail }: { detail: TableDetail }) {
  return <dl aria-label="Freshness and provenance" className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 border-y border-line py-2 text-meta">
    <div className="flex items-baseline gap-1.5"><dt className="font-semibold uppercase tracking-[0.07em] text-ink-3">Latest fetch</dt><dd className="text-ink">{fmtTime(detail.freshness.last_fetch)}</dd></div>
    <div className="flex items-baseline gap-1.5"><dt className="font-semibold uppercase tracking-[0.07em] text-ink-3">Data through</dt><dd className="text-ink">{detail.freshness.data_through || "Not recorded"}</dd></div>
    <div className="flex items-baseline gap-1.5"><dt className="font-semibold uppercase tracking-[0.07em] text-ink-3">Coverage</dt><dd className="text-ink">{coverageText(detail)}</dd></div>
    <div className="flex min-w-0 items-baseline gap-1.5"><dt className="shrink-0 font-semibold uppercase tracking-[0.07em] text-ink-3">Source attribution</dt><dd className="break-words text-ink">{detail.sources.length ? detail.sources.join(", ") : detail.freshness.metadata_columns.source ? "No source values recorded" : "No source column recorded"}</dd></div>
  </dl>;
}

function DetailStatus({ state }: { state: DetailState }) {
  if (state.status === "loading") return <div className="mt-6 space-y-3" role="status" aria-label="Loading table detail"><Skeleton className="h-24" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div>;
  if (state.status === "error") return <div className="mt-6"><DataState tone="error" label="Could not load table detail" detail={state.message} /></div>;
  return null;
}

export function WarehouseDetailPanel({ selectedSummary, detailState, season, onSeasonChange, shotPlayer, query, page, onPageChange }: {
  selectedSummary: WarehouseTableSummary | null;
  detailState: DetailState;
  season: string;
  onSeasonChange: (season: string) => void;
  shotPlayer: string;
  query: string;
  page: number;
  onPageChange: (page: number) => void;
}) {
  const [showTechnical, setShowTechnical] = useState(false);
  const [showAllColumns, setShowAllColumns] = useState(false);
  const detail = detailState.status === "ready" ? detailState.detail : null;
  const schemaColumns = useMemo(() => {
    if (!detail) return [];
    const q = query.trim().toLowerCase();
    if (!q || detail.table.toLowerCase().includes(q)) return detail.columns;
    return detail.columns.filter(column => `${column.name} ${column.type} ${column.unit ?? ""}`.toLowerCase().includes(q));
  }, [detail, query]);
  const schemaHasNotes = useMemo(() => schemaColumns.some(column => column.note), [schemaColumns]);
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
    return new Set(detail.columns.filter(column => isIdColumn(column.name) || (/^nickname$/i.test(column.name) && sampleShape.playerNameCol)).map(column => column.name));
  }, [detail, sampleShape.playerNameCol]);
  const sampleColumns = useMemo(() => {
    if (!detail) return [];
    const ordered = sampleShape.playerNameCol ? [...detail.columns.filter(column => column.name === sampleShape.playerNameCol), ...detail.columns.filter(column => column.name !== sampleShape.playerNameCol)] : detail.columns;
    if (showTechnical || !sampleNoise.size) return ordered;
    const visible = ordered.filter(column => !sampleNoise.has(column.name));
    return visible.length ? visible : ordered;
  }, [detail, sampleShape.playerNameCol, sampleNoise, showTechnical]);
  const gridColumns = useMemo(() => {
    if (showAllColumns || sampleColumns.length <= PRIORITY_COLUMN_COUNT + 2) return sampleColumns;
    return sampleColumns.slice(0, PRIORITY_COLUMN_COUNT);
  }, [sampleColumns, showAllColumns]);
  const offset = detail?.offset ?? page * PAGE_SIZE;
  const canPrevious = page > 0 && detailState.status === "ready";
  const canNext = !!detail && offset + detail.returned < detail.count && detailState.status === "ready";
  if (!selectedSummary) return <div className="px-4 py-5 lg:px-5"><DataState tone="absent" label="Select a warehouse table" /></div>;
  return <>
    <div className="px-4 py-5 lg:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-all font-mono text-body font-bold text-ink">{selectedSummary.name}</h3>
          <p className="mt-1 text-meta text-ink-2">{selectedSummary.layer} layer · {fmtRows(selectedSummary.row_count)} rows · {selectedSummary.column_count} columns · {unitCount(selectedSummary.columns)} units</p>
        </div>
        {detail?.seasons.length ? <label className="flex items-center gap-2 text-ui text-ink-2">Season <select aria-label="Filter sample rows by season" className="h-8 rounded-full bg-field px-3 text-ui text-ink shadow-hairline" value={season} onChange={event => onSeasonChange(event.target.value)}><option value="">All seasons</option>{detail.seasons.map(value => <option key={value} value={value}>{value}</option>)}</select></label> : null}
      </div>
      {(selectedSummary.name === "silver_shots" || selectedSummary.name === "silver_zone_splits") && detail ? <div className="mt-5"><ShotsExplorer key={`${selectedSummary.name}:${shotPlayer}`} season={season || detail.seasons[0] || ""} seasons={detail.seasons} initialPlayer={shotPlayer} /></div> : null}
      {detailState.status !== "ready" ? <DetailStatus state={detailState} /> : detail ? <>
        <ProvenanceStrip detail={detail} />
        <SchemaDisclosure detail={detail} schemaColumns={schemaColumns} schemaHasNotes={schemaHasNotes} query={query} />
      </> : null}
    </div>
    {detail ? <div className="border-t border-line px-4 py-5 lg:px-5">
      <SampleSection detail={detail} sampleColumns={sampleColumns} gridColumns={gridColumns} sampleNoise={sampleNoise} sampleShape={sampleShape} showAllColumns={showAllColumns} showTechnical={showTechnical} onToggleAllColumns={() => setShowAllColumns(value => !value)} onToggleTechnical={() => setShowTechnical(value => !value)} page={page} canPrevious={canPrevious} canNext={canNext} onPrevious={() => onPageChange(Math.max(0, page - 1))} onNext={() => onPageChange(page + 1)} />
    </div> : null}
  </>;
}
