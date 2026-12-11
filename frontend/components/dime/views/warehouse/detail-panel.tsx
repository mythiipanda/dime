"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { TableDetail, WarehouseColumn, WarehouseTableSummary } from "@/lib/warehouse";
import { ShotsExplorer } from "@/components/shell/ShotsExplorer";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { fmtDate, fmtRows, isIdColumn, PLAYER_ID_RE, PLAYER_NAME_RE, sourceLabel, TEAM_RE, PAGE_SIZE } from "./format";
import { tableDomainLabel } from "./table-identity";
import { WarehouseTableStrip } from "./table-strip";
import { SchemaDisclosure } from "./schema-disclosure";
import { SampleSection } from "./sample-section";

export type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: TableDetail };

function fmtDateOrRaw(value: string): string {
  const parsed = fmtDate(value);
  return parsed === "Not recorded" ? value : parsed;
}

function provenanceItems(detail: TableDetail): string[] {
  const items: string[] = [];
  if (detail.sources.length) items.push(detail.sources.map(sourceLabel).join(", "));
  const fetched = detail.freshness.last_fetch ? fmtDateOrRaw(detail.freshness.last_fetch) : "";
  if (fetched) items.push(`Fetched ${fetched}`);
  if (detail.coverage.season_count && detail.coverage.season_max) {
    items.push(!detail.coverage.season_min || detail.coverage.season_min === detail.coverage.season_max ? detail.coverage.season_max : `${detail.coverage.season_min} – ${detail.coverage.season_max}`);
  }
  const dataThroughValue = detail.freshness.data_through || detail.coverage.data_through;
  if (dataThroughValue) items.push(`Data through ${fmtDateOrRaw(dataThroughValue)}`);
  return items;
}

function dedupeSampleColumns(columns: WarehouseColumn[], rows: Record<string, unknown>[]): WarehouseColumn[] {
  if (!rows.length) return columns;
  const signatures = new Set<string>();
  return columns.filter(column => {
    const values = rows.map(row => row[column.name] ?? null);
    if (!values.some(value => value != null)) return true;
    const signature = JSON.stringify(values);
    if (signatures.has(signature)) return false;
    signatures.add(signature);
    return true;
  });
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

function WarehouseObjectIdentity({ summary, tables, onSelect, controls }: { summary: WarehouseTableSummary | null; tables: WarehouseTableSummary[]; onSelect: (name: string) => void; controls: ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
    <h1 className="ds-page-title min-w-0 font-head"><WarehouseTableStrip variant="title" tables={tables} selected={summary?.name ?? null} onSelect={onSelect} /></h1>
    {summary ? <CopyTableName name={summary.name} /> : null}
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2.5 gap-y-1.5">{controls}</div>
  </div>;
}

function unbreakable(item: string): string {
  return item.replace(/(?<=\d)-(?=\d)/g, "\u2011");
}

function DetailMetaLine({ summary, detail }: { summary: WarehouseTableSummary; detail: TableDetail | null }) {
  const items = [tableDomainLabel(summary), `${fmtRows(summary.row_count)} rows`, `${summary.column_count} columns`, ...(detail ? provenanceItems(detail) : [])];
  return <p aria-label="Table shape and provenance" className="mt-0.5 max-w-full text-meta leading-5 text-ink-3">{items.map(unbreakable).join(" · ")}</p>;
}

function DetailStatus({ state }: { state: DetailState }) {
  if (state.status === "loading") return <div className="mt-6 space-y-3" role="status" aria-label="Loading table detail"><Skeleton className="h-24" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div>;
  if (state.status === "error") return <div className="mt-6"><DataState tone="error" label="Could not load table detail" detail={state.message} /></div>;
  return null;
}

export function WarehouseDetailPanel({ selectedSummary, detailState, season, onSeasonChange, shotPlayer, query, page, onPageChange, tables, onSelect, controls }: {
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
  controls: ReactNode;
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
    const distinct = dedupeSampleColumns(ordered, detail.rows);
    if (showTechnical || !sampleNoise.size) return distinct;
    const visible = distinct.filter(column => !sampleNoise.has(column.name));
    return visible.length ? visible : distinct;
  }, [detail, sampleShape.playerNameCol, sampleNoise, showTechnical]);
  const offset = detail?.offset ?? page * PAGE_SIZE;
  const canPrevious = page > 0 && detailState.status === "ready";
  const canNext = !!detail && offset + detail.returned < detail.count && detailState.status === "ready";
  if (!selectedSummary) return <div className="border-b border-line px-4 py-2 lg:px-5">
    <WarehouseObjectIdentity summary={null} tables={tables} onSelect={onSelect} controls={controls} />
    <div className="py-5"><DataState tone="absent" label="Select a warehouse table" /></div>
  </div>;
  return <>
    <div className="border-b border-line px-4 py-2 lg:px-5">
      <WarehouseObjectIdentity summary={selectedSummary} tables={tables} onSelect={onSelect} controls={controls} />
      <DetailMetaLine summary={selectedSummary} detail={detail} />
      {(selectedSummary.name === "silver_shots" || selectedSummary.name === "silver_zone_splits") && detail ? <div className="mt-4"><ShotsExplorer key={`${selectedSummary.name}:${shotPlayer}`} season={season || detail.seasons[0] || ""} seasons={detail.seasons} initialPlayer={shotPlayer} /></div> : null}
      {detailState.status !== "ready" ? <DetailStatus state={detailState} /> : null}
    </div>
    {detail ? <div className="px-4 py-1.5 lg:px-5">
      <SampleSection detail={detail} season={season} onSeasonChange={onSeasonChange} schemaDisclosure={<SchemaDisclosure detail={detail} schemaColumns={schemaColumns} schemaHasNotes={schemaHasNotes} query={query} />} sampleColumns={sampleColumns} sampleNoise={sampleNoise} sampleShape={sampleShape} showAllColumns={showAllColumns} showTechnical={showTechnical} onToggleAllColumns={() => setShowAllColumns(value => !value)} onToggleTechnical={() => setShowTechnical(value => !value)} page={page} canPrevious={canPrevious} canNext={canNext} onPrevious={() => onPageChange(Math.max(0, page - 1))} onNext={() => onPageChange(page + 1)} />
    </div> : null}
  </>;
}
