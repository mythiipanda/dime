"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { TableDetail, WarehouseTableSummary } from "@/lib/warehouse";
import { ShotsExplorer } from "@/components/shell/ShotsExplorer";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { coverageText, fmtDate, fmtRows, isIdColumn, PLAYER_ID_RE, PLAYER_NAME_RE, sourceLabel, TEAM_RE, PAGE_SIZE } from "./format";
import { tableDomainLabel } from "./table-identity";
import { WarehouseTableStrip } from "./table-strip";
import { SchemaDisclosure } from "./schema-disclosure";
import { SampleSection } from "./sample-section";

export type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: TableDetail };

function ProvenanceStrip({ detail, hiddenTechnicalCount }: { detail: TableDetail; hiddenTechnicalCount: number }) {
  const source = detail.sources.length ? detail.sources.map(sourceLabel).join(", ") : detail.freshness.metadata_columns.source ? "no source values recorded" : "no source column recorded";
  const dataThroughValue = detail.freshness.data_through || detail.coverage.data_through;
  const dataThrough = dataThroughValue ? fmtDate(dataThroughValue) || dataThroughValue : "";
  const fetched = detail.freshness.last_fetch ? fmtDate(detail.freshness.last_fetch) : "";
  const coverage = coverageText(detail);
  const coverageJoiner = detail.coverage.season_count === 1 ? "in" : "across";
  const sample = detail.returned ? `${detail.returned}-row sample${hiddenTechnicalCount ? `, ${hiddenTechnicalCount} technical ${hiddenTechnicalCount === 1 ? "column" : "columns"} hidden` : ""}` : `No rows in this sample${hiddenTechnicalCount ? `, ${hiddenTechnicalCount} technical ${hiddenTechnicalCount === 1 ? "column" : "columns"} hidden` : ""}`;
  return <p aria-label="Freshness and provenance" className="max-w-full text-meta leading-5 text-ink-3">
    {dataThrough ? `Data through ${dataThrough}` : "Data end date not recorded"}{detail.coverage.season_count ? ` ${coverageJoiner} ${coverage}` : ""}, sourced from {source}{fetched ? ` and fetched ${fetched}` : ""}. {sample}.
  </p>;
}

function CopyTableName({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(resetTimer.current), []);
  const copyName = async () => {
    try {
      await navigator.clipboard.writeText(name);
      setCopied(true);
      window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  };
  return <Button type="button" variant="quiet" size="xs" onClick={copyName} title={name} aria-label={`Copy table name ${name}`} className="whitespace-nowrap px-1.5 font-medium text-ink-3">
    {copied ? <Check aria-hidden="true" width={11} height={11} className="text-accent-ink" /> : <Copy aria-hidden="true" width={11} height={11} />}
    {copied ? "Copied" : "Copy table name"}
  </Button>;
}

function WarehouseObjectIdentity({ summary, tables, onSelect }: { summary: WarehouseTableSummary; tables: WarehouseTableSummary[]; onSelect: (name: string) => void }) {
  return <div className="min-w-0">
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
      <h1 className="ds-page-title min-w-0 font-head"><WarehouseTableStrip variant="title" tables={tables} selected={summary.name} onSelect={onSelect} /></h1>
      <span className="text-meta tabular-nums text-ink-3">{tableDomainLabel(summary)} · {fmtRows(summary.row_count)} rows · {summary.column_count} columns</span>
      <CopyTableName name={summary.name} />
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
    {tables.length ? <h1 className="ds-page-title mb-2 min-w-0 font-head"><WarehouseTableStrip variant="title" tables={tables} selected={null} onSelect={onSelect} /></h1> : null}
    <DataState tone="absent" label="Select a warehouse table" />
  </div>;
  return <>
    <div className="border-b border-line px-4 py-2 lg:px-5">
      <WarehouseObjectIdentity summary={selectedSummary} tables={tables} onSelect={onSelect} />
      {detail ? <div className="mt-1.5"><ProvenanceStrip detail={detail} hiddenTechnicalCount={showTechnical ? 0 : detail.columns.length - sampleColumns.length} /></div> : null}
      {(selectedSummary.name === "silver_shots" || selectedSummary.name === "silver_zone_splits") && detail ? <div className="mt-4"><ShotsExplorer key={`${selectedSummary.name}:${shotPlayer}`} season={season || detail.seasons[0] || ""} seasons={detail.seasons} initialPlayer={shotPlayer} /></div> : null}
      {detailState.status !== "ready" ? <DetailStatus state={detailState} /> : null}
    </div>
    {detail ? <div className="px-4 py-1.5 lg:px-5">
      <SampleSection detail={detail} season={season} onSeasonChange={onSeasonChange} schemaDisclosure={<SchemaDisclosure detail={detail} schemaColumns={schemaColumns} schemaHasNotes={schemaHasNotes} query={query} />} sampleColumns={sampleColumns} sampleNoise={sampleNoise} sampleShape={sampleShape} showAllColumns={showAllColumns} showTechnical={showTechnical} onToggleAllColumns={() => setShowAllColumns(value => !value)} onToggleTechnical={() => setShowTechnical(value => !value)} page={page} canPrevious={canPrevious} canNext={canNext} onPrevious={() => onPageChange(Math.max(0, page - 1))} onNext={() => onPageChange(page + 1)} />
    </div> : null}
  </>;
}
