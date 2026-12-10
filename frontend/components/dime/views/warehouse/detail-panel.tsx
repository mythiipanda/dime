"use client";

import { useMemo, useState } from "react";
import type { TableDetail, WarehouseTableSummary } from "@/lib/warehouse";
import { ShotsExplorer } from "@/components/shell/ShotsExplorer";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { coverageText, fmtRows, fmtTime, isIdColumn, PLAYER_ID_RE, PLAYER_NAME_RE, sourceLabel, TEAM_RE, PAGE_SIZE } from "./format";
import { tableDomainLabel } from "./table-identity";
import { WarehouseTableStrip } from "./table-strip";
import { SchemaDisclosure } from "./schema-disclosure";
import { SampleSection } from "./sample-section";

export type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: TableDetail };

function ProvenanceItem({ label, value }: { label: string; value: string }) {
  return <div className="flex min-w-0 items-baseline gap-1.5">
    <dt className="shrink-0 text-ui text-ink-3">{label}</dt>
    <dd className="truncate text-ui font-medium tabular-nums text-ink">{value}</dd>
  </div>;
}

function ProvenanceStrip({ detail }: { detail: TableDetail }) {
  const source = detail.sources.length ? detail.sources.map(sourceLabel).join(", ") : detail.freshness.metadata_columns.source ? "No source values recorded" : "No source column recorded";
  const dataThrough = detail.freshness.data_through || detail.coverage.data_through;
  return <dl aria-label="Freshness and provenance" className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-7 gap-y-1">
    {detail.freshness.last_fetch ? <ProvenanceItem label="Latest fetch" value={fmtTime(detail.freshness.last_fetch)} /> : null}
    {dataThrough ? <ProvenanceItem label="Data through" value={dataThrough} /> : null}
    <ProvenanceItem label="Coverage" value={coverageText(detail)} />
    <ProvenanceItem label="Source" value={source} />
  </dl>;
}

function WarehouseObjectIdentity({ summary, tables, onSelect }: { summary: WarehouseTableSummary; tables: WarehouseTableSummary[]; onSelect: (name: string) => void }) {
  return <div className="min-w-0">
    <p className="text-meta font-semibold text-ink-3">{tableDomainLabel(summary)}</p>
    <div className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <h3 className="ds-page-title min-w-0 font-head"><WarehouseTableStrip variant="title" tables={tables} selected={summary.name} onSelect={onSelect} /></h3>
      <span className="text-meta tabular-nums text-ink-3"><code className="font-mono">{summary.name}</code> · {fmtRows(summary.row_count)} rows · {summary.column_count} columns</span>
    </div>
  </div>;
}

function DetailStatus({ state }: { state: DetailState }) {
  if (state.status === "loading") return <div className="mt-6 space-y-3" role="status" aria-label="Loading table detail"><Skeleton className="h-24" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div>;
  if (state.status === "error") return <div className="mt-6"><DataState tone="error" label="Could not load table detail" detail={state.message} /></div>;
  return null;
}

export function WarehouseDetailPanel({ selectedSummary, detailState, season, onSeasonChange, shotPlayer, query, page, onPageChange, tables, onSelect }: {
  selectedSummary: WarehouseTableSummary | null;
  tables: WarehouseTableSummary[];
  onSelect: (name: string) => void;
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
    if (!detail) return { playerIdCol: null as string | null, playerNameCol: null as string | null, teamCols: new Set<string>() };
    const playerIdCol = detail.columns.find(column => PLAYER_ID_RE.test(column.name))?.name ?? null;
    const playerNameCol = detail.columns.find(column => PLAYER_NAME_RE.test(column.name))?.name ?? null;
    const teamCols = new Set(detail.columns.filter(column => TEAM_RE.test(column.name)).map(column => column.name));
    return { playerIdCol, playerNameCol, teamCols };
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
  const offset = detail?.offset ?? page * PAGE_SIZE;
  const canPrevious = page > 0 && detailState.status === "ready";
  const canNext = !!detail && offset + detail.returned < detail.count && detailState.status === "ready";
  if (!selectedSummary) return <div className="px-4 py-5 lg:px-5">
    {tables.length ? <h3 className="ds-page-title mb-2 min-w-0 font-head"><WarehouseTableStrip variant="title" tables={tables} selected={null} onSelect={onSelect} /></h3> : null}
    <DataState tone="absent" label="Select a warehouse table" />
  </div>;
  return <>
    <div className="border-b border-line px-4 py-3 lg:px-5">
      <WarehouseObjectIdentity summary={selectedSummary} tables={tables} onSelect={onSelect} />
      {detail ? <div className="mt-2.5 border-t border-line-soft pt-2"><ProvenanceStrip detail={detail} /></div> : null}
      {(selectedSummary.name === "silver_shots" || selectedSummary.name === "silver_zone_splits") && detail ? <div className="mt-4"><ShotsExplorer key={`${selectedSummary.name}:${shotPlayer}`} season={season || detail.seasons[0] || ""} seasons={detail.seasons} initialPlayer={shotPlayer} /></div> : null}
      {detailState.status !== "ready" ? <DetailStatus state={detailState} /> : null}
    </div>
    {detail ? <div className="px-4 py-2 lg:px-5">
      <SampleSection detail={detail} season={season} onSeasonChange={onSeasonChange} schemaDisclosure={<SchemaDisclosure detail={detail} schemaColumns={schemaColumns} schemaHasNotes={schemaHasNotes} query={query} />} sampleColumns={sampleColumns} sampleNoise={sampleNoise} sampleShape={sampleShape} showAllColumns={showAllColumns} showTechnical={showTechnical} onToggleAllColumns={() => setShowAllColumns(value => !value)} onToggleTechnical={() => setShowTechnical(value => !value)} page={page} canPrevious={canPrevious} canNext={canNext} onPrevious={() => onPageChange(Math.max(0, page - 1))} onNext={() => onPageChange(page + 1)} />
    </div> : null}
  </>;
}
