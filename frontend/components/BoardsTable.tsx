"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, ArrowDownIcon, DatabaseIcon, DotsThreeIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "./ds/Button";
import { EvidenceTd, EvidenceTh } from "./ds/EvidenceTable";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";
import { DataBar } from "./ds/DataBar";
import { columnPercentiles, metricPresentation, type Board, type BoardCell, type BoardColumn, type BoardMetric, type BoardPresentation } from "../lib/boards";
import { playerHeadshotUrl } from "../lib/team-colors";
import { TeamDot } from "./dime/TeamDot";
import { formatMoneyCompact, measureColumnProfile } from "../lib/numeric-semantics";

function BestMarker() {
  return <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rotate-45 rounded-none bg-accent" />;
}

function playerHeadshotFallbackUrl(playerId: number): string {
  return `https://ak-static.cms.nba.com/wp-content/uploads/headshots/nba/latest/260x190/${playerId}.png`;
}

function playerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map(part => part[0]?.toUpperCase() || "").join("");
}

export function PlayerHeadshot({ id, name, className = "flex size-7" }: { id: number; name: string; className?: string }) {
  const primary = playerHeadshotUrl(id);
  const sources = primary ? [primary, playerHeadshotFallbackUrl(id)] : [];
  const [sourceIndex, setSourceIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const failed = sourceIndex >= sources.length;
  const style = { "--headshot-initials": loaded ? '""' : `"${playerInitials(name)}"` } as CSSProperties;
  return <span aria-hidden="true" style={style} className={`relative shrink-0 items-center justify-center overflow-hidden rounded-full bg-inset text-meta font-semibold text-ink-3 ring-1 ring-line-soft before:content-(--headshot-initials) ${className}`}>
    {!failed && <img key={sources[sourceIndex]} src={sources[sourceIndex]} alt="" width={32} height={32} loading="lazy" className={"absolute inset-0 h-full w-full origin-top scale-125 object-cover object-top transition-opacity duration-200 motion-reduce:transition-none" + (loaded ? "" : " opacity-0")} onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setSourceIndex(index => index + 1); }} />}
  </span>;
}

export function boardColumnScale(board: Board, metricId: string): readonly [number, number] | null {
  const values = board.rows.map(row => board.cells[row.player_id]?.[metricId]?.value).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const min = Math.min(...values), max = Math.max(...values);
  return values.length > 1 && max > min ? [min, max] as const : null;
}

const ratingUnitLabels: Record<string, string> = { off_rating: "per 100", def_rating: "per 100", net_rating: "per 100", pace: "per 48" };

function boardUnitLabel(metric: BoardMetric | undefined, unit: BoardMetric["unit"] | undefined): string {
  if (!unit || unit === "pct") return "";
  if (unit === "usd") return "USD";
  if (unit === "per_game") return "per game";
  if (unit === "count") return "";
  return metric ? ratingUnitLabels[metric.id] ?? "" : "";
}

function signedValueText(value: number, body: string, signed: boolean): string {
  if (value === 0) return body;
  return `${value < 0 ? "−" : signed ? "+" : ""}${body}`;
}

function MetricHeaderFacts({ metric, label, unitLabel }: { metric: BoardMetric; label: string; unitLabel: string }) {
  const direction = metric.higher_is_better ? "Higher is better" : "Lower is better";
  const copy = [unitLabel, metric.higher_is_better ? "higher" : "lower"].filter(Boolean).join(", ");
  return <Popover>
    <PopoverTrigger aria-label={`${label}, ${copy} is better. Open metric definition`} className="min-h-6 cursor-pointer rounded-sm any-pointer-coarse:min-h-11 text-meta leading-3 text-ink-3 underline decoration-line decoration-dotted underline-offset-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-accent-ink">
      {copy}
    </PopoverTrigger>
    <PopoverContent side="bottom" align="end" aria-label={`${label} definition`} className="w-80 bg-surface text-ink">
      <div className="min-w-0">
        <p className="text-ui font-medium text-ink">{label}</p>
        <p className="mt-0 text-meta text-ink-3">{direction}.</p>
      </div>
      <p className="text-meta leading-relaxed text-ink-2">{metric.definition || "Definition not recorded."}</p>
    </PopoverContent>
  </Popover>;
}

export function formatBoardValue(value: number, presentation?: BoardPresentation, signed = false): string {
  if (!presentation) {
    const rounded = Math.round(value * 10_000) / 10_000;
    return signedValueText(rounded, Math.abs(rounded).toLocaleString("en-US", { maximumFractionDigits: 4 }), signed);
  }
  if (presentation.format === "currency") {
    return signedValueText(value, formatMoneyCompact(Math.abs(value)), signed);
  }
  const digits = presentation.format === "integer" ? 0 : 1;
  const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
  const body = Math.abs(rounded).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + (presentation.format === "percent" ? "%" : "");
  return signedValueText(rounded, body, signed);
}

function BoardValue({ cell, metric, column, player, best = false, scale, signed = false }: { cell: BoardCell; metric?: BoardMetric; column: BoardColumn; player: string; best?: boolean; scale?: readonly [number, number] | null; signed?: boolean }) {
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
  const value = cell.value == null ? null : formatBoardValue(cell.value, presentation, signed);
  const reason = cell.value == null ? (reasons[cell.reason || ""] || "This value is unavailable in the warehouse") : undefined;
  return <Popover>
    <PopoverTrigger asChild><Button variant="quiet" size="sm" className={"h-9 min-h-9 w-full any-pointer-coarse:min-h-11 justify-end px-0 tabular-nums [&>span]:w-full" + (best && cell.value != null ? " font-bold! text-accent-ink" : " font-semibold!")} aria-label={`Source: ${player}, ${label}${value ? `, ${value}` : ""}${best ? ", Best in column" : ""}${reason ? `, ${reason}` : ""}`} title={reason}>
      <span className="flex w-full flex-col justify-center gap-1"><span className="flex items-center justify-end"><span aria-hidden={best && cell.value != null ? undefined : true} className="flex w-4 shrink-0 items-center justify-end pr-1">{best && cell.value != null && <BestMarker />}</span>{cell.value == null ? <span className="text-ink-3">-</span> : value}{best && cell.value != null && <span className="sr-only"> (best in column)</span>}</span>{scale ? cell.value != null ? <DataBar value={cell.value} domain={scale} anchor="right" signed={scale[0] < 0 && scale[1] > 0} tone="ink" className="w-full" trackClassName="h-0.5 bg-line" barClassName="opacity-60" /> : <span aria-hidden="true" className="h-0.5 w-full" /> : null}</span>
    </Button></PopoverTrigger>
    <PopoverContent side="bottom" align="end" aria-label={`${player}, ${label} evidence`} className="w-[min(370px,calc(100vw-32px))] gap-3 border border-line bg-surface p-4 text-ink shadow-overlay ring-0">
      <div className="flex items-center gap-2 text-ui font-bold"><DatabaseIcon width={14} />{label}<span className="ml-auto text-meta font-normal text-ink-3">Warehouse evidence</span></div>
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
      <div><p className="mb-2 text-meta text-ink-3">SQL query</p><pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded-md bg-inset p-2 text-meta leading-relaxed text-ink-2">{c.sql || "Query not recorded"}{"\n"}Parameters: {JSON.stringify(c.params)}</pre></div>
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
  const scales = Object.fromEntries(board.columns.map(({ metric_id }) => [metric_id, boardColumnScale(board, metric_id)]));
  const signedMetrics = Object.fromEntries(board.columns.map(({ metric_id, presentation }) => {
    const metric = metrics.find(item => item.id === metric_id);
    const label = metric?.label || presentation?.label || metric_id;
    const values = board.rows.map(row => board.cells[row.player_id]?.[metric_id]?.value);
    return [metric_id, measureColumnProfile(values, metric_id, label, true).signed];
  }));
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
    <table className="w-full table-fixed border-collapse text-left text-meta" style={{ minWidth: 256 + board.columns.length * 144 }} aria-label={board.title} aria-busy={loading}>
      <thead><tr><EvidenceTh scope="col" className="sticky left-0 z-20 w-[256px] border-b border-r border-line-soft bg-page px-2 py-2 text-meta font-semibold text-ink-3">Player</EvidenceTh>
        {board.columns.map(({ metric_id, presentation }, index) => {
          const metric = metrics.find(item => item.id === metric_id);
          const label = metric?.label || presentation?.label || metric_id;
          const unit = metric?.unit || presentation?.unit;
          const unitLabel = boardUnitLabel(metric, unit);
          return <EvidenceTh numeric scope="col" key={metric_id} className={"group/col whitespace-nowrap border-b border-line px-2 py-2 sm:px-3" + (sort?.id === metric_id ? " bg-inset/50" : "")} aria-sort={sort?.id === metric_id && metric ? (metric.higher_is_better === sort.best ? "descending" : "ascending") : "none"}>
            <div className="flex flex-col items-end gap-0">
              <div className="flex items-baseline justify-end gap-2">
                {!readOnly && <Popover><PopoverTrigger asChild><Button size="icon" variant="quiet" className="self-center text-ink-3 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/col:opacity-100 data-[state=open]:opacity-100" aria-label={`Manage ${label}`}><DotsThreeIcon size={16} /></Button></PopoverTrigger><PopoverContent align="end" aria-label={`Manage ${label}`}>
                  <Button size="sm" variant="quiet" disabled={index === 0} onClick={() => onMoveColumn(index, index - 1)}><ArrowLeftIcon size={16} />Move left</Button>
                  <Button size="sm" variant="quiet" disabled={index === board.columns.length - 1} onClick={() => onMoveColumn(index, index + 1)}><ArrowRightIcon size={16} />Move right</Button>
                  <Button size="sm" variant="quiet" onClick={() => onRemoveColumn(metric_id)}>Remove metric</Button>
                </PopoverContent></Popover>}
                <Button size="xs" variant="quiet" className="gap-1 pl-2 pr-0 text-meta font-semibold text-ink" disabled={!metric || readOnly} onClick={() => metric && onSort(metric)}>{sort?.id === metric_id ? (metric?.higher_is_better === sort.best ? <ArrowDownIcon size={16} aria-hidden="true" /> : <ArrowUpIcon size={16} aria-hidden="true" />) : null}{label}</Button>
              </div>
              {metric ? <MetricHeaderFacts metric={metric} label={label} unitLabel={unitLabel} /> : unitLabel ? <span className="shrink-0 text-meta leading-3 text-ink-3">{unitLabel}</span> : null}
            </div>
          </EvidenceTh>;
        })}
      </tr></thead>
      <tbody>{board.rows.map((row, index) => <tr key={row.player_id} className={`group transition-colors duration-150 hover:bg-hover/50 focus-within:bg-hover/60 motion-reduce:transition-none${selected === row.player_id ? " bg-hover" : ""}`}>
        <EvidenceTh scope="row" className={"sticky left-0 z-10 border-b border-r border-line-soft px-2 py-1 font-normal transition-colors duration-150 motion-reduce:transition-none " + (selected === row.player_id ? "bg-hover" : "bg-page group-hover:bg-inset group-focus-within:bg-inset")}><div className="relative flex items-center"><div className="min-w-0 flex-1"><button type="button" title={row.name} className="flex h-8 w-full min-w-0 items-center gap-2 text-left" aria-pressed={selected === row.player_id} onClick={() => setSelected(current => current === row.player_id ? null : row.player_id)}><span className="w-4 shrink-0 text-right text-meta tabular-nums text-ink-3">{index + 1}</span><PlayerHeadshot id={row.player_id} name={row.name} /><span className="min-w-0 flex-1"><span className="block truncate text-ui font-medium leading-4 text-ink underline decoration-transparent underline-offset-2 transition-colors hover:decoration-line-strong">{row.name}</span><span className="mt-0 flex items-center gap-1 whitespace-nowrap text-meta leading-3 tabular-nums text-ink-3"><TeamDot team={row.team} />{row.team || "Team not recorded"}</span></span></button></div>
          {!readOnly && <Popover><PopoverTrigger asChild><Button size="icon" variant="quiet" className="absolute bottom-0 right-0 text-ink-3 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100" aria-label={`Manage ${row.name}`}><DotsThreeIcon size={16} /></Button></PopoverTrigger><PopoverContent align="start" aria-label={`Manage ${row.name}`}>
            <Button size="sm" variant="quiet" disabled={index === 0} onClick={() => onMoveRow(index, index - 1)}><ArrowUpIcon size={16} />Move up</Button>
            <Button size="sm" variant="quiet" disabled={index === board.rows.length - 1} onClick={() => onMoveRow(index, index + 1)}><ArrowDownIcon size={16} />Move down</Button>
            <Button size="sm" variant="quiet" onClick={() => onRemoveRow(row.player_id)}><XIcon size={16} />Remove player</Button>
          </PopoverContent></Popover>}
        </div></EvidenceTh>
        {board.columns.map(column => { const { metric_id } = column, metric = metrics.find(item => item.id === metric_id), cell = board.cells[row.player_id]?.[metric_id]; return <EvidenceTd numeric key={metric_id} className={"relative border-b border-line-soft px-2 py-1 sm:px-3" + (sort?.id === metric_id ? " bg-inset/50" : "")}>
          {cell ? <div className="flex h-9 items-center justify-end">
            <BoardValue cell={cell} metric={metric} column={column} player={row.name} best={ranks[metric_id]?.[row.player_id] === 1} scale={scales[metric_id]} signed={signedMetrics[metric_id] === true} />
          </div> : <span className="flex h-8 items-center justify-end text-meta text-ink-3">{loading ? "Loading…" : "No value"}</span>}
        </EvidenceTd>; })}
      </tr>)}</tbody>
    </table>
  </div>
  {selectedRow && <aside ref={detailRef} aria-label={`${selectedRow.name} detail`} className="w-full shrink-0 scroll-mt-4 border-t border-line-soft px-1 py-4 lg:w-[300px] lg:border-l lg:border-t-0 lg:py-0 lg:pl-4 lg:pr-1">
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-head text-body font-semibold tracking-tight text-ink">{selectedRow.name}</p>
        <p className="mt-0 text-meta text-ink-2">{selectedRow.team || "Team not recorded"}, {board.season}</p>
      </div>
      <Button size="icon" variant="quiet" aria-label={`Close ${selectedRow.name} detail`} onClick={() => setSelected(null)}><XIcon size={16} /></Button>
    </div>
    <div className="grid grid-cols-3 border-t border-line-soft">
      {board.columns.map(column => {
        const metric = metrics.find(item => item.id === column.metric_id);
        const cell = board.cells[selectedRow.player_id]?.[column.metric_id];
        const presentation = metric ? metricPresentation(metric) : column.presentation;
        const label = metric?.label || presentation?.label || column.metric_id;
        return <div key={column.metric_id} className="border-b border-line-soft py-2 pr-2 pb-1">
          <p className="text-meta text-ink-3">{label}</p>
          {(() => { const isBest = ranks[column.metric_id]?.[selectedRow.player_id] === 1 && cell?.value != null; return <p className={"mt-0 flex items-center text-ui tabular-nums" + (isBest ? " font-bold text-accent-ink" : " font-medium text-ink")}><span aria-hidden={isBest ? undefined : true} className="flex w-4 shrink-0 items-center justify-end pr-1">{isBest && <BestMarker />}</span>{cell?.value == null ? <span className="text-ink-3">-</span> : formatBoardValue(cell.value, presentation, signedMetrics[column.metric_id] === true)}{isBest && <span className="sr-only"> (best in column)</span>}</p>; })()}
        </div>;
      })}
    </div>
  </aside>}
  </div>;
}
