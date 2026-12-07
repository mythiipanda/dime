"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Database, MoreHorizontal, X } from "lucide-react";
import { Button } from "./ds/Button";
import { DataBar } from "./ds/DataBar";
import { EvidenceTd, EvidenceTh } from "./ds/EvidenceTable";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";
import { columnPercentiles, metricPresentation, type Board, type BoardCell, type BoardColumn, type BoardMetric, type BoardPresentation } from "../lib/boards";
import { playerHeadshotUrl, teamColor } from "../lib/team-colors";

function BestAnnotation() {
  return <span className="ml-1 inline-flex items-center gap-1 align-middle text-[10px] font-medium text-ink-2"><span aria-hidden="true" className="size-1.5 rotate-45 bg-ink-2" />Best</span>;
}

type MetricDomain = { domain: readonly [number, number]; signed: boolean };

function boardColumnDomain(board: Board, metricId: string): MetricDomain | null {
  const values = board.rows.map(row => board.cells[row.player_id]?.[metricId]?.value).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const low = Math.min(0, min);
  const high = Math.max(0, max);
  return { domain: high > low ? [low, high] : [low - 1, high + 1], signed: min < 0 };
}

export function formatBoardValue(value: number, presentation?: BoardPresentation): string {
  if (!presentation) return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
  if (presentation.format === "currency") return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);
  return value.toLocaleString("en-US", { minimumFractionDigits: presentation.format === "integer" ? 0 : 1, maximumFractionDigits: presentation.format === "integer" ? 0 : 1 }) + (presentation.format === "percent" ? "%" : "");
}

function BoardValue({ cell, metric, column, player }: { cell: BoardCell; metric?: BoardMetric; column: BoardColumn; player: string }) {
  const c = cell.citation;
  const presentation = metric ? metricPresentation(metric) : column.presentation;
  const label = presentation?.label || column.metric_id;
  const reasons: Record<string, string> = {
    unmatched_salary_name: "No 2026-27 salary row for this player",
    ambiguous_salary_name: "Name matches multiple players; salary cannot be assigned safely",
    ambiguous_salary_rows: "Multiple salary rows match this player",
    identity_incomplete: "Player identity data is incomplete; salary cannot be matched safely",
    unknown_player: "Player not found in this season's warehouse data",
    unknown_metric: "This metric is not available",
    ambiguous_metric_rows: "Multiple rows match this player and metric",
    no_metric_row: "No data for this player and metric in the selected season",
    missing_or_nonfinite_value: "The source row has no usable value for this metric",
  };
  const reason = cell.value == null ? (reasons[cell.reason || ""] || "This value is unavailable in the warehouse") : undefined;
  return <Popover>
    <PopoverTrigger asChild><Button variant="quiet" size="sm" className="justify-end pl-3 pr-0 tabular-nums" aria-label={`Source: ${player} · ${label}${reason ? ` · ${reason}` : ""}`} title={reason}>
      {cell.value == null ? <span className="text-ink-3">-</span> : formatBoardValue(cell.value, presentation)}
    </Button></PopoverTrigger>
    <PopoverContent side="bottom" align="end" aria-label={`${player} · ${label} evidence`} className="w-[min(370px,calc(100vw-32px))] gap-3 border border-line bg-surface p-4 text-ink shadow-overlay ring-0">
      <div className="flex items-center gap-2 text-ui font-bold"><Database width={14} />{label}<span className="ml-auto text-meta font-normal text-ink-3">Warehouse evidence</span></div>
      <p className="text-meta text-ink-2">{player}<span className="float-right tabular-nums text-ink">{cell.value == null ? "Not available" : cell.value.toLocaleString("en-US", { maximumFractionDigits: 4 }) + (presentation?.unit === "pct" ? "%" : presentation?.unit === "usd" ? " USD" : "")}</span></p>
      {reason && <p role="status" className="rounded-md bg-inset px-2 py-2 text-meta text-ink-2">{reason}</p>}
      <dl className="grid grid-cols-[62px_1fr] gap-x-3 gap-y-2 py-3 text-meta">
        <dt className="text-ink-3">Table</dt><dd className="break-all">{c.table || "Not recorded"}</dd>
        <dt className="text-ink-3">Column</dt><dd className="">{c.column || "Not recorded"}</dd>
        <dt className="text-ink-3">Season</dt><dd>{c.season}</dd>
        <dt className="text-ink-3">Source</dt><dd className="break-all">{c.source || "Not recorded"}</dd>
        <dt className="text-ink-3">Fetched</dt><dd>{c.fetched_at || "Not recorded"}</dd>
        {c.salary_vintage && <><dt className="text-ink-3">Vintage</dt><dd>{c.salary_vintage.season} salary</dd></>}
      </dl>
      <p className="text-meta leading-relaxed text-ink-2">{metric?.definition || "Metric catalog unavailable. Showing the saved value and warehouse evidence."}</p>
      <div><p className="mb-1.5 text-meta text-ink-3">SQL query</p><pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded-md bg-inset p-2 text-meta leading-relaxed text-ink-2">{c.sql || "Query not recorded"}{"\n"}Parameters: {JSON.stringify(c.params)}</pre></div>
      <details className="text-meta text-ink-3"><summary>Warehouse row identity</summary><pre className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap break-all text-meta">{JSON.stringify({ row_key: c.row_key, identity_resolution: c.identity_resolution }, null, 2)}</pre></details>
    </PopoverContent>
  </Popover>;
}

export function BoardsTable({ board, metrics, loading, sort, onSort, onRemoveRow, onRemoveColumn, onMoveRow, onMoveColumn, readOnly = false }: {
  board: Board; metrics: BoardMetric[]; loading: boolean; sort: { id: string; best: boolean } | null;
  onSort: (metric: BoardMetric) => void; onRemoveRow: (id: number) => void; onRemoveColumn: (id: string) => void;
  onMoveRow: (from: number, to: number) => void; onMoveColumn: (from: number, to: number) => void;
  readOnly?: boolean;
}) {
  const ranks = Object.fromEntries(metrics.map(metric => [metric.id, columnPercentiles(board, metric)]));
  const domains = Object.fromEntries(board.columns.map(column => [column.metric_id, boardColumnDomain(board, column.metric_id)]));
  const [selected, setSelected] = useState<number | null>(null);
  const selectedRow = board.rows.find(row => row.player_id === selected);
  const detailRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!selectedRow || !detailRef.current || window.innerWidth >= 1024) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    detailRef.current.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [selectedRow]);
  return <div className="flex flex-col gap-6 lg:flex-row lg:gap-0">
  <div className="min-w-0 flex-1 overflow-x-auto border-t border-line-soft">
    <table className="w-full min-w-[1064px] table-fixed border-collapse text-left text-[12.5px]" aria-label={board.title} aria-busy={loading}>
      <thead><tr><EvidenceTh scope="col" className="sticky left-0 z-20 w-[200px] min-w-[200px] max-w-[200px] border-b border-r border-line bg-page px-2 pb-[5px] pt-2 text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-3">Player</EvidenceTh>
        {board.columns.map(({ metric_id, presentation }, index) => {
          const metric = metrics.find(item => item.id === metric_id);
          const label = metric?.label || presentation?.label || metric_id;
          const unit = metric?.unit || presentation?.unit;
          return <EvidenceTh numeric scope="col" key={metric_id} className={"group/col min-w-36 border-b border-line px-2 pb-[5px] pt-2 sm:px-3" + (sort?.id === metric_id ? " bg-inset/50" : "")} aria-sort={sort?.id === metric_id && metric ? (metric.higher_is_better === sort.best ? "descending" : "ascending") : "none"}>
            <div className="flex items-center justify-end gap-0.5">
              {!readOnly && <Popover><PopoverTrigger asChild><Button size="icon" variant="quiet" className="text-ink-3 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/col:opacity-100 data-[state=open]:opacity-100" aria-label={`Manage ${label}`}><MoreHorizontal size={14} /></Button></PopoverTrigger><PopoverContent align="end" aria-label={`Manage ${label}`}>
                <Button size="sm" variant="quiet" disabled={index === 0} onClick={() => onMoveColumn(index, index - 1)}><ArrowLeft size={13} />Move left</Button>
                <Button size="sm" variant="quiet" disabled={index === board.columns.length - 1} onClick={() => onMoveColumn(index, index + 1)}><ArrowRight size={13} />Move right</Button>
                <Button size="sm" variant="quiet" onClick={() => onRemoveColumn(metric_id)}>Remove metric</Button>
              </PopoverContent></Popover>}
              <Button size="xs" variant="quiet" className="pl-2.5 pr-0 text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-3" disabled={!metric || readOnly} title={metric?.definition} onClick={() => metric && onSort(metric)}>{sort?.id === metric_id && (metric?.higher_is_better === sort.best ? "↓ " : "↑ ")}{label}</Button>
            </div><p className="mt-0.5 text-right text-[10px] font-normal normal-case tracking-normal text-ink-3">{unit === "usd" ? "2026-27 · USD" : unit === "per_game" ? "Per game" : unit === "pct" ? "Percent" : unit || "Unit not declared"}</p>
          </EvidenceTh>;
        })}
      </tr></thead>
      <tbody>{board.rows.map((row, index) => <tr key={row.player_id} className={`group transition-colors duration-150 hover:bg-hover/60${selected === row.player_id ? " bg-hover" : ""}`}>
        <EvidenceTh scope="row" className="sticky left-0 z-10 border-b border-r border-line-soft bg-page px-2 py-[5px] font-normal"><div className="relative flex items-center"><div className="min-w-0 flex-1"><button type="button" className="flex w-full min-w-0 items-center gap-1.5 text-left" aria-pressed={selected === row.player_id} onClick={() => setSelected(current => current === row.player_id ? null : row.player_id)}>{(() => { const shot = playerHeadshotUrl(row.player_id); return shot ? <img src={shot} alt="" loading="lazy" width={24} height={18} className="h-[18px] w-6 shrink-0 rounded-sm object-cover object-top" onError={event => { (event.target as HTMLImageElement).style.display = "none"; }} /> : null; })()}<span className="min-w-0 flex-1"><span className="block whitespace-nowrap text-[13px] font-medium leading-5 text-ink underline decoration-transparent underline-offset-2 transition-colors hover:decoration-line-strong">{row.name}</span><span className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-[11px] text-ink-3"><span className="w-4 shrink-0 tabular-nums">{index + 1}</span>{teamColor(row.team) ? <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: teamColor(row.team) ?? undefined }} /> : null}{row.team || "Team not recorded"}</span></span></button></div>
          {!readOnly && <Popover><PopoverTrigger asChild><Button size="icon" variant="quiet" className="absolute bottom-0 right-0 text-ink-3 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100" aria-label={`Manage ${row.name}`}><MoreHorizontal size={14} /></Button></PopoverTrigger><PopoverContent align="start" aria-label={`Manage ${row.name}`}>
            <Button size="sm" variant="quiet" disabled={index === 0} onClick={() => onMoveRow(index, index - 1)}><ArrowUp size={13} />Move up</Button>
            <Button size="sm" variant="quiet" disabled={index === board.rows.length - 1} onClick={() => onMoveRow(index, index + 1)}><ArrowDown size={13} />Move down</Button>
            <Button size="sm" variant="quiet" onClick={() => onRemoveRow(row.player_id)}><X size={13} />Remove player</Button>
          </PopoverContent></Popover>}
        </div></EvidenceTh>
        {board.columns.map(column => { const { metric_id } = column, metric = metrics.find(item => item.id === metric_id), cell = board.cells[row.player_id]?.[metric_id]; const domain = domains[metric_id] as MetricDomain | null | undefined; return <EvidenceTd numeric key={metric_id} className={"relative border-b border-line-soft px-2 py-[5px] sm:px-3" + (sort?.id === metric_id ? " bg-inset/50" : "")}>
          {cell?.value != null && domain ? <DataBar value={cell.value} domain={domain.domain} signed={domain.signed} anchor="right" labelPosition="hidden" className="pointer-events-none absolute inset-x-2 bottom-0 sm:inset-x-3" trackClassName="h-0.5 bg-transparent" barClassName="opacity-30" /> : null}
          {cell ? <div className="relative flex items-center justify-end gap-1"><BoardValue cell={cell} metric={metric} column={column} player={row.name} />{ranks[metric_id]?.[row.player_id] === 1 && <BestAnnotation />}</div> : <span className="text-meta text-ink-3">{loading ? "Loading…" : "No value"}</span>}
        </EvidenceTd>; })}
      </tr>)}</tbody>
    </table>
  </div>
  {selectedRow && <aside ref={detailRef} aria-label={`${selectedRow.name} detail`} className="w-full shrink-0 scroll-mt-4 border-t border-line-soft px-1 py-4 lg:w-[300px] lg:border-l lg:border-t-0 lg:py-0 lg:pl-5 lg:pr-1">
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-head text-[16px] font-semibold tracking-[-0.01em] text-ink">{selectedRow.name}</p>
        <p className="mt-0.5 text-[11px] text-ink-2">{selectedRow.team || "Team not recorded"} · {board.season}</p>
      </div>
      <Button size="icon" variant="quiet" aria-label={`Close ${selectedRow.name} detail`} onClick={() => setSelected(null)}><X size={14} /></Button>
    </div>
    <div className="grid grid-cols-3 border-t border-line-soft">
      {board.columns.map(column => {
        const metric = metrics.find(item => item.id === column.metric_id);
        const cell = board.cells[selectedRow.player_id]?.[column.metric_id];
        const presentation = metric ? metricPresentation(metric) : column.presentation;
        const label = metric?.label || presentation?.label || column.metric_id;
        return <div key={column.metric_id} className="border-b border-line-soft py-[7px] pr-1.5 pb-[6px]">
          <p className="text-[10px] uppercase tracking-[0.04em] text-ink-3">{label}</p>
          <p className="mt-0.5 text-[13.5px] font-medium tabular-nums text-ink">{cell?.value == null ? <span className="text-ink-3">-</span> : formatBoardValue(cell.value, presentation)}{ranks[column.metric_id]?.[selectedRow.player_id] === 1 && <BestAnnotation />}</p>
        </div>;
      })}
    </div>
  </aside>}
  </div>;
}
