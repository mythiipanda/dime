"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Copy } from "lucide-react";
import type { SortingState } from "@tanstack/react-table";
import type { TableDetail, WarehouseColumn, WarehouseTableSummary } from "@/lib/warehouse";
import { ShotsExplorer } from "@/components/shell/ShotsExplorer";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { analyticalRank, defaultSortColumn, fmtDate, fmtDateTime, fmtRelativeAge, fmtRows, isIdColumn, METADATA_COLUMN_RE, PLAYER_NAME_RE, SEASON_RE, sourceLabel, splitMetricVariants, TEAM_RE } from "./format";
import { tableDomainLabel } from "./table-identity";
import { WarehouseTableStrip } from "./table-strip";
import { SampleSection } from "./sample-section";

export type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: TableDetail; settled: boolean };

function fmtDateOrRaw(value: string): string {
  const parsed = fmtDate(value);
  return parsed === "Not recorded" ? value : parsed;
}

function provenanceItems(detail: TableDetail, omitSeasonSpan: boolean): string[] {
  const items: string[] = [];
  if (detail.sources.length) items.push(detail.sources.map(sourceLabel).join(", "));
  if (detail.freshness.last_fetch) {
    const age = fmtRelativeAge(detail.freshness.last_fetch);
    items.push(`fetched ${fmtDateOrRaw(detail.freshness.last_fetch)}${age && age !== "today" ? ` (${age})` : ""}`);
  }
  if (!omitSeasonSpan && detail.coverage.season_count && detail.coverage.season_max) {
    items.push(!detail.coverage.season_min || detail.coverage.season_min === detail.coverage.season_max ? detail.coverage.season_max : `${detail.coverage.season_min} – ${detail.coverage.season_max}`);
  }
  const dataThroughValue = detail.freshness.data_through || detail.coverage.data_through;
  if (dataThroughValue) items.push(`data through ${fmtDateOrRaw(dataThroughValue)}`);
  return items;
}

function provenanceTitle(detail: TableDetail): string | undefined {
  if (!detail.freshness.last_fetch) return undefined;
  const parts = [`Fetched ${fmtDateTime(detail.freshness.last_fetch)}`];
  const dataThroughValue = detail.freshness.data_through || detail.coverage.data_through;
  if (dataThroughValue) parts.push(`data through ${fmtDateOrRaw(dataThroughValue)}`);
  if (detail.sources.length) parts.push(`source: ${detail.sources.join(", ")}`);
  return parts.join(" · ");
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
  return <Button type="button" variant="quiet" size="xs" onClick={copyName} title={copied ? "Copied" : name} aria-label={`Copy table name ${name}`} className="h-5 w-5 shrink-0 self-center justify-center px-0 text-ink-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none">
    {copied ? <Check aria-hidden="true" width={11} height={11} className="text-accent-ink" /> : <Copy aria-hidden="true" width={11} height={11} />}
  </Button>;
}

function WarehouseObjectIdentity({ summary, tables, onSelect, onBack, controls, meta }: { summary: WarehouseTableSummary | null; tables: WarehouseTableSummary[]; onSelect: (name: string) => void; onBack: (() => void) | null; controls: ReactNode; meta?: ReactNode }) {
  if (!summary) {
    return <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1.5">
      <h1 className="ds-page-title min-w-0 font-head"><WarehouseTableStrip variant="title" tables={tables} selected={null} onSelect={onSelect} /></h1>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2.5 gap-y-1.5">{controls}</div>
    </div>;
  }
  return <div className="group flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
    {onBack ? <Button type="button" variant="quiet" size="xs" onClick={onBack} aria-label="Back to all warehouse tables" className="-ml-2 whitespace-nowrap px-1.5 text-ink-2"><ArrowLeft aria-hidden="true" width={12} height={12} /> All tables</Button> : null}
    <div className="flex min-w-0 shrink-0 items-center gap-2">
      <h1 className="ds-page-title min-w-0 font-head"><WarehouseTableStrip variant="title" tables={tables} selected={summary.name} onSelect={onSelect} /></h1>
      <CopyTableName name={summary.name} />
    </div>
    {meta ? <div className="ml-auto min-w-0 grow basis-64">{meta}</div> : null}
  </div>;
}

function unbreakable(item: string): string {
  return item.replace(/(?<=\d)-(?=\d)/g, "\u2011");
}

function capitalizeFirst(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function DetailMetaLine({ summary, detail, season }: { summary: WarehouseTableSummary; detail: TableDetail | null; season: string }) {
  const scoped = Boolean(season) && !!detail;
  const rowsItem = scoped && detail ? `${fmtRows(detail.count)} rows` : `${fmtRows(summary.row_count)} rows`;
  const shapeItems = [tableDomainLabel(summary), rowsItem];
  const provenance = detail ? provenanceItems(detail, Boolean(season)) : [];
  const shapeText = capitalizeFirst(shapeItems.map(unbreakable).join(" · "));
  const provenanceText = provenance.map(unbreakable).join(" · ");
  return <p aria-label="Table shape, source and freshness" className="flex min-w-0 max-w-full flex-wrap items-baseline justify-end gap-x-3 gap-y-0.5 text-meta leading-5">
    <span className="min-w-0 text-ink-2">{shapeText}</span>
    {provenanceText ? <span title={detail ? provenanceTitle(detail) : undefined} className="min-w-0 text-ink-3">{provenanceText}</span> : null}
  </p>;
}

function DetailStatus({ state }: { state: DetailState }) {
  if (state.status === "loading") return <div className="mt-6 space-y-3" role="status" aria-label="Loading table detail"><Skeleton className="h-24" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div>;
  if (state.status === "error") return <div className="mt-6"><DataState tone="error" label="Could not load table detail" detail={state.message} /></div>;
  return null;
}

function orderSampleColumns(columns: WarehouseColumn[], rows: Record<string, unknown>[], shape: { playerNameCol: string | null; teamCols: Set<string> }, seasonCol: string | null, pinSeason: boolean, showVariants: boolean): { ordered: WarehouseColumn[]; variantCount: number } {
  const pinned: WarehouseColumn[] = [];
  const playerColumn = shape.playerNameCol ? columns.find(column => column.name === shape.playerNameCol) ?? null : null;
  if (playerColumn) pinned.push(playerColumn);
  const seasonColumn = seasonCol ? columns.find(column => column.name === seasonCol) ?? null : null;
  if (seasonColumn && pinSeason) pinned.push(seasonColumn);
  const teamColumn = columns.find(column => shape.teamCols.has(column.name)) ?? null;
  if (teamColumn) pinned.push(teamColumn);
  const excluded = new Set(pinned.map(column => column.name));
  if (seasonColumn && !pinSeason) excluded.add(seasonColumn.name);
  const body = columns.filter(column => !excluded.has(column.name));
  const distinct = dedupeSampleColumns([...pinned, ...body], rows);
  const { variants } = splitMetricVariants(distinct);
  const keptPinned = distinct.filter(column => pinned.some(entry => entry.name === column.name));
  const keptBody = distinct.filter(column => !pinned.some(entry => entry.name === column.name));
  const visibleBody = showVariants ? keptBody : keptBody.filter(column => !variants.has(column.name.toLowerCase()));
  const variantCount = keptBody.length - visibleBody.length;
  const indexed = visibleBody.map((column, index) => ({ column, index }));
  indexed.sort((a, b) => {
    const rankDelta = analyticalRank(a.column.name) - analyticalRank(b.column.name);
    return rankDelta || a.index - b.index;
  });
  return { ordered: [...keptPinned, ...indexed.map(entry => entry.column)], variantCount };
}

export function WarehouseDetailPanel({ selectedSummary, detailState, season, onSeasonChange, shotPlayer, query, onQueryChange, tables, onSelect, onBack, controls }: {
  selectedSummary: WarehouseTableSummary | null;
  tables: WarehouseTableSummary[];
  onSelect: (name: string) => void;
  onBack: (() => void) | null;
  detailState: DetailState;
  season: string;
  onSeasonChange: (season: string) => void;
  shotPlayer: string;
  query: string;
  onQueryChange: (query: string) => void;
  controls: ReactNode;
}) {
  const [showTechnical, setShowTechnical] = useState(false);
  const [showAllColumns, setShowAllColumns] = useState(false);
  const [showVariants, setShowVariants] = useState(false);
  const [userSorting, setUserSorting] = useState<SortingState | null>(null);
  const detail = detailState.status === "ready" ? detailState.detail : null;
  const settled = detailState.status === "ready" ? detailState.settled : false;
  const schemaColumns = useMemo(() => {
    if (!detail) return [];
    const q = query.trim().toLowerCase();
    if (!q) return detail.columns;
    return detail.columns.filter(column => `${column.name} ${column.type} ${column.unit ?? ""}`.toLowerCase().includes(q));
  }, [detail, query]);
  const schemaHasNotes = useMemo(() => schemaColumns.some(column => column.note), [schemaColumns]);
  const sampleShape = useMemo(() => {
    if (!detail) return { playerNameCol: null as string | null, teamCols: new Set<string>(), seasonCol: null as string | null };
    const playerNameCol = detail.columns.find(column => PLAYER_NAME_RE.test(column.name))?.name ?? null;
    const teamCols = new Set(detail.columns.filter(column => TEAM_RE.test(column.name)).map(column => column.name));
    const seasonCol = detail.columns.find(column => SEASON_RE.test(column.name))?.name ?? null;
    return { playerNameCol, teamCols, seasonCol };
  }, [detail]);
  const sampleNoise = useMemo(() => {
    if (!detail) return new Set<string>();
    return new Set(detail.columns.filter(column => isIdColumn(column.name) || METADATA_COLUMN_RE.test(column.name) || (/^nickname$/i.test(column.name) && sampleShape.playerNameCol)).map(column => column.name));
  }, [detail, sampleShape.playerNameCol]);
  const pinSeason = !!detail && !season && detail.seasons.length !== 1;
  const columnQuery = query.trim().toLowerCase();
  const sampleResult = useMemo(() => {
    if (!detail) return { ordered: [] as WarehouseColumn[], variantCount: 0 };
    return orderSampleColumns(detail.columns, detail.rows, sampleShape, sampleShape.seasonCol, pinSeason, showVariants);
  }, [detail, sampleShape, pinSeason, showVariants]);
  const sampleColumns = useMemo(() => {
    let columns = sampleResult.ordered;
    if (columnQuery) {
      const identity = new Set([sampleShape.playerNameCol, pinSeason ? sampleShape.seasonCol : null, ...sampleShape.teamCols].filter(Boolean) as string[]);
      columns = columns.filter(column => identity.has(column.name) || `${column.name} ${column.unit ?? ""}`.toLowerCase().includes(columnQuery));
    }
    if (showTechnical || !sampleNoise.size) return columns;
    const visible = columns.filter(column => !sampleNoise.has(column.name));
    return visible.length ? visible : columns;
  }, [sampleResult.ordered, columnQuery, sampleShape, pinSeason, sampleNoise, showTechnical]);
  const rowsComplete = !!detail && detail.rows.length >= detail.count;
  const defaultSorting = useMemo<SortingState>(() => {
    if (!detail || !rowsComplete) return [];
    const column = defaultSortColumn(sampleResult.ordered);
    return column ? [{ id: column, desc: true }] : [];
  }, [detail, rowsComplete, sampleResult.ordered]);
  const sorting = rowsComplete ? userSorting ?? defaultSorting : [];
  const onSortingChange = useCallback<React.Dispatch<React.SetStateAction<SortingState>>>((updater) => {
    setUserSorting(current => {
      const base = current ?? defaultSorting;
      const next = typeof updater === "function" ? updater(base) : updater;
      return next.length ? next : null;
    });
  }, [defaultSorting]);
  if (!selectedSummary) return <div className="border-b border-line px-4 py-2 lg:px-5">
    <WarehouseObjectIdentity summary={null} tables={tables} onSelect={onSelect} onBack={null} controls={controls} />
    <div className="py-5"><DataState tone="absent" label="Select a warehouse table" /></div>
  </div>;
  return <>
    <div className="border-b border-line px-4 py-1.5 lg:px-5">
      <WarehouseObjectIdentity summary={selectedSummary} tables={tables} onSelect={onSelect} onBack={onBack} controls={controls} meta={<DetailMetaLine summary={selectedSummary} detail={detail} season={season} />} />
      {(selectedSummary.name === "silver_shots" || selectedSummary.name === "silver_zone_splits") && detail ? <div className="mt-4"><ShotsExplorer key={`${selectedSummary.name}:${shotPlayer}`} season={season || detail.seasons[0] || ""} seasons={detail.seasons} initialPlayer={shotPlayer} /></div> : null}
      {detailState.status !== "ready" ? <DetailStatus state={detailState} /> : null}
    </div>
    {detail ? <div className="px-4 py-1 lg:px-5">
      <SampleSection detail={detail} season={season} onSeasonChange={onSeasonChange} query={query} onQueryChange={onQueryChange} schemaColumns={schemaColumns} schemaHasNotes={schemaHasNotes} sampleColumns={sampleColumns} sampleNoise={sampleNoise} sampleShape={sampleShape} showAllColumns={showAllColumns} showTechnical={showTechnical} onToggleAllColumns={() => setShowAllColumns(value => !value)} onToggleTechnical={() => setShowTechnical(value => !value)} variantCount={sampleResult.variantCount} showVariants={showVariants} onToggleVariants={() => setShowVariants(value => !value)} settled={settled} sorting={sorting} onSortingChange={onSortingChange} stabilizedDefault={userSorting == null} />
    </div> : null}
  </>;
}
