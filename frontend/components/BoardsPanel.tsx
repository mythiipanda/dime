"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowLeftIcon, CopyIcon, DownloadIcon, PlusIcon, ArrowsClockwiseIcon, ShareNetworkIcon, XIcon } from "@phosphor-icons/react";
import { OverflowMenu, OverflowMenuItem } from "./ds/OverflowMenu";
import { resolveEntities, rerunSql, type PlayerHit } from "../lib/api";
import { fillBoardCells, getBoardMetrics, seedTemplateRows } from "../lib/boards-api";
import { boardShareToken, mintPinObject } from "../lib/board-objects";
import type { ViewContext } from "../lib/view-context";
import type { Project } from "../lib/analyst-projects";
import { listValidatedObjects, shareLink as objectShareLink, rotateObjectShare, type ObjectMetadata } from "../lib/objects-client";
import { MintedLink, copyToClipboard } from "./dime/MintedLink";
import { ContinuationFade, useScrollContinuation } from "./dime/scroll-continuation";
import { TeamDot } from "./dime/TeamDot";
import { AskAction } from "./dime/AskAction";
import { addColumn, addRow, boardIsCurrent, boardScope, isLegacyBoard, boardCsv, boardPrompt, boardStatsSeason, boardTemplates, boardsArePersistent, duplicateBoard, getBoard, listBoards, newBoard, removeColumn, removeRow, reorderColumns, reorderRows, saveBoard, sortByColumn, metricPresentation, type Board, type BoardMetric, type BoardPresentation, type BoardTemplate } from "../lib/boards";
import { measureColumnProfile } from "../lib/numeric-semantics";
import { mintReport, type ReportSection } from "../lib/report-client";
import { desktopApp } from "../lib/desktop";
import { downloadText } from "../lib/download";
import { exportDocumentFile } from "../lib/export-file";
import { buildBoardReport, captureBoardPin, refreshBoardPins } from "../lib/board-report";
import { BoardsTable, PlayerHeadshot, formatBoardValue } from "./BoardsTable";
import { SavedBoards } from "./SavedBoards";
import BoardPins from "./BoardPins";
import { ComparisonBoardEditor, ComparisonBoardsIndex } from "./ComparisonBoards";
import { boardMembership, comparisonBoardUrlSegment, comparisonObjectIdFromSegment, createComparisonBoard, emptyComparisonBoard, type ComparisonEntityType } from "../lib/comparison-boards";
import { Button } from "./ds/Button";
import { DocumentTitle } from "./ds/DocumentTitle";
import { PageHeader } from "./ds/Panel";
import { SegmentedControl } from "./ds/SegmentedControl";
import { TextField } from "./ds/TextField";
import { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription, DialogClose } from "./ui/dialog";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";

function describeRequestFailure(error: unknown, fallback: string): string {
  if (error instanceof TypeError) return fallback;
  if (error instanceof Error && error.message && !error.message.startsWith("Boards request failed")) return error.message;
  return fallback;
}

function boardShape(board: Board): string {
  return JSON.stringify([board.id, board.season, board.rows.map(row => row.player_id).sort(), board.columns.map(column => column.metric_id).sort()]);
}

const comparisonTypes: readonly { type: ComparisonEntityType; noun: string; meta: string; action: string }[] = [
  { type: "player", noun: "player", meta: "Season stats", action: "Compare players" },
  { type: "lineup", noun: "lineup", meta: "Five-man units", action: "Compare lineups" },
  { type: "trade", noun: "trade", meta: "Saved constructions", action: "Compare trades" },
];

const statsSeasonLabel = boardStatsSeason.replace("-", "–");

interface TemplatePreviewRow { id: number; name: string; team: string; values: Record<string, number | null> }
const templatePreviewCache = new Map<string, TemplatePreviewRow[]>();

function templatePreviewMetricIds(template: BoardTemplate): string[] {
  const seedMetricId = template.seed?.metric_id;
  const rest = template.columns.filter(id => id !== seedMetricId);
  const extras = (template.cost_metric_id && rest.includes(template.cost_metric_id)
    ? [template.cost_metric_id, ...rest.filter(id => id !== template.cost_metric_id)]
    : rest).slice(0, template.cost_metric_id ? 1 : 2);
  return (extras.length ? extras : [template.columns[0] ?? seedMetricId]).filter((id): id is string => !!id);
}

function useTemplatePreview(template: BoardTemplate): { rows: TemplatePreviewRow[] | null; failed: boolean } {
  const [preview, setPreview] = useState<TemplatePreviewRow[] | null>(() => templatePreviewCache.get(template.id) ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!template.seed || templatePreviewCache.has(template.id)) return;
    const seedMetricId = template.seed.metric_id;
    const previewMetricIds = templatePreviewMetricIds(template).filter(id => id !== seedMetricId);
    const ctrl = new AbortController();
    seedTemplateRows(boardStatsSeason, template, 3, ctrl.signal)
      .then(result => {
        if (ctrl.signal.aborted) return;
        const ids = result.player_ids.slice(0, 3);
        const rowsFor = (cells: typeof result.cells) => ids.map(id => ({
          id,
          name: result.players[id]?.name || "Player not recorded",
          team: result.players[id]?.team || "",
          values: { [seedMetricId]: result.cells?.[id]?.[seedMetricId]?.value ?? null, ...Object.fromEntries(previewMetricIds.map(metricId => [metricId, cells?.[id]?.[metricId]?.value ?? result.cells?.[id]?.[metricId]?.value ?? null])) },
        }));
        const commit = (rows: TemplatePreviewRow[], cache = true) => {
          if (cache) templatePreviewCache.set(template.id, rows);
          setPreview(rows);
        };
        const seededRows = rowsFor(result.cells);
        const missing = previewMetricIds.filter(metricId => ids.some(id => result.cells?.[id]?.[metricId]?.value == null));
        if (!missing.length || !ids.length) {
          commit(seededRows);
          return;
        }
        commit(seededRows, false);
        void fillBoardCells(boardStatsSeason, ids, missing, ctrl.signal).then(filled => {
          if (!ctrl.signal.aborted) commit(rowsFor(filled.cells));
        }).catch(() => {
          if (!ctrl.signal.aborted) commit(seededRows);
        });
      })
      .catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
    return () => ctrl.abort();
  }, [template]);
  return { rows: preview, failed };
}

interface ExemplarStat { presentation?: BoardPresentation; value: number | null; signed: boolean }

function exemplarValue(stat: ExemplarStat): string {
  return stat.value == null ? "–" : formatBoardValue(stat.value, stat.presentation, stat.signed);
}

function exemplarStat(row: TemplatePreviewRow, metric: BoardMetric, signed: boolean): ExemplarStat {
  return { presentation: metricPresentation(metric), value: row.values[metric.id] ?? null, signed };
}

interface PreviewColumn { metric: BoardMetric; emphasis: boolean; format?: (value: number | null) => string }

const valueIndexMetricId = "value-index-per-million";

function valueIndexMetric(seedMetric: BoardMetric, costMetric: BoardMetric): BoardMetric {
  return { id: valueIndexMetricId, label: `${seedMetric.label} per $1M`, category: seedMetric.category, unit: "rating", table: "", column: "", higher_is_better: true, definition: `${seedMetric.label} divided by ${costMetric.label} in millions of dollars. Rows are ranked on it; higher means more production per dollar.` };
}

function formatValueIndex(value: number | null): string {
  return value == null ? "–" : value.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function withValueIndex(rows: TemplatePreviewRow[], seedMetricId: string, costMetricId: string): TemplatePreviewRow[] {
  return rows.map(row => {
    const production = row.values[seedMetricId] ?? null;
    const cost = row.values[costMetricId] ?? null;
    const index = production != null && cost != null && cost > 0 ? production / (cost / 1_000_000) : null;
    return { ...row, values: { ...row.values, [valueIndexMetricId]: index } };
  });
}

const compactMetricHeaders: Record<string, { short: string; gloss?: string }> = {
  ppg: { short: "PTS", gloss: "per game" },
  rpg: { short: "REB", gloss: "per game" },
  apg: { short: "AST", gloss: "per game" },
  spg: { short: "STL", gloss: "per game" },
  bpg: { short: "BLK", gloss: "per game" },
  mpg: { short: "MIN", gloss: "per game" },
  gp: { short: "GP" },
  fg_pct: { short: "FG%" },
  fg3_pct: { short: "3P%" },
  ft_pct: { short: "FT%" },
  ts_pct: { short: "TS%" },
  efg_pct: { short: "eFG%" },
  usg_pct: { short: "USG%" },
  ast_pct: { short: "AST%" },
  reb_pct: { short: "REB%" },
  oreb_pct: { short: "OREB%" },
  dreb_pct: { short: "DREB%" },
  off_rating: { short: "OFF RTG", gloss: "per 100" },
  def_rating: { short: "DEF RTG", gloss: "per 100" },
  net_rating: { short: "NET RTG", gloss: "per 100" },
  pie: { short: "PIE" },
  pace: { short: "PACE", gloss: "per 48" },
  ast_to: { short: "AST/TO" },
  tov_pct: { short: "TOV%" },
  salary_2026_27: { short: "SALARY" },
};

function previewMetricHeader(metric: BoardMetric): { short: string; gloss?: string } {
  const known = compactMetricHeaders[metric.id];
  if (known) return known;
  return { short: metric.label, ...(metric.unit === "per_game" ? { gloss: "per game" } : {}) };
}

function directionCopy(metric: BoardMetric): string {
  return metric.higher_is_better ? "Higher is better" : "Lower is better";
}

function PreviewMetricHeader({ metric }: { metric: BoardMetric }) {
  const header = previewMetricHeader(metric);
  const direction = directionCopy(metric);
  const shortDirection = metric.higher_is_better ? "higher" : "lower";
  return <Popover>
    <PopoverTrigger asChild>
      <Button size="sm" variant="quiet" className="group h-auto min-h-0 w-full justify-end whitespace-nowrap px-1 py-0 any-pointer-coarse:min-h-11 text-right text-meta font-normal leading-4 text-ink-3 hover:bg-transparent" aria-label={`${[header.short, header.gloss, shortDirection].filter(Boolean).join(" ")}, ${metric.label}. Open metric definition`}>
        <span className="grid min-w-0 justify-items-end gap-0">
          <span className="max-w-full truncate font-medium text-ink-2 underline decoration-ink-3 decoration-dotted underline-offset-2 group-hover:text-ink">{header.short}</span>{" "}
          {header.gloss ? <><span className="max-w-full truncate font-normal">{header.gloss}</span>{" "}</> : null}
          <span className="max-w-full truncate font-normal">{shortDirection}</span>
        </span>
      </Button>
    </PopoverTrigger>
    <PopoverContent side="bottom" align="end" aria-label={`${metric.label} definition`} className="w-80 bg-surface text-ink">
      <div className="min-w-0">
        <p className="text-ui font-medium text-ink">{metric.label}</p>
        <p className="mt-0 text-meta text-ink-3">{direction}.</p>
      </div>
      <p className="text-meta leading-relaxed text-ink-2">{metric.definition || "Definition not recorded."}</p>
    </PopoverContent>
  </Popover>;
}

function TemplatePreviewTable({ rows, columns, label }: { rows: TemplatePreviewRow[]; columns: PreviewColumn[]; label: string }) {
  const { ref, edges } = useScrollContinuation();
  const signedByMetric = Object.fromEntries(columns.map(({ metric }) => [metric.id, measureColumnProfile(rows.map(row => row.values[metric.id] ?? null), metric.id, metric.label, true).signed]));
  const fullRows = rows.slice(0, 3);
  const renderCells = (row: TemplatePreviewRow) => columns.map(({ metric, emphasis, format }) => <td key={metric.id} className={"whitespace-nowrap py-1 pl-3 align-middle text-right tabular-nums " + (emphasis ? "ds-data-lg text-ink" : "text-ui font-medium text-ink-2")}>{format ? format(row.values[metric.id] ?? null) : exemplarValue(exemplarStat(row, metric, signedByMetric[metric.id] ?? false))}</td>);
  const renderPlayerCell = (row: TemplatePreviewRow) => <th scope="row" className={"sticky left-0 z-10 max-w-0 border-r bg-surface py-1 pr-3 align-middle font-normal group-hover:bg-hover/50 " + (edges.right ? "border-line-soft" : "border-transparent")}>
    <span className="flex min-w-0 items-center gap-2 sm:gap-3">
      <PlayerHeadshot id={row.id} name={row.name} className="flex size-8 shrink-0" />
      <span className="min-w-0">
        <span className="block truncate text-body font-semibold leading-snug text-ink" title={row.name}>{row.name}</span>
        <span className="mt-0 flex items-center gap-1 truncate whitespace-nowrap text-meta tabular-nums text-ink-3"><TeamDot team={row.team} />{row.team || "Team not recorded"}</span>
      </span>
    </span>
  </th>;
  return <div className="relative">
    <ContinuationFade edge="left" visible={edges.left} />
    <ContinuationFade edge="right" visible={edges.right} />
    <div ref={ref} role="region" aria-label={label} tabIndex={0} className="mt-3 min-w-0 overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
      <table className="w-full min-w-[25rem] table-fixed border-collapse">
        <colgroup>
          <col style={{ width: "44%" }} />
          {columns.map(({ metric }) => <col key={metric.id} style={{ width: `${56 / columns.length}%` }} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={"sticky left-0 z-20 border-r bg-surface pb-2 pr-3 text-left text-meta font-medium leading-4 text-ink-3 " + (edges.right ? "border-line-soft" : "border-transparent")}><span className="sr-only">Player</span></th>
            {columns.map(({ metric }) => <th key={metric.id} scope="col" aria-label={`${metric.label}${metric.unit === "per_game" ? " per game" : ""}, ${metric.higher_is_better ? "higher" : "lower"} is better`} className="pb-2 pl-3 align-top text-right text-meta leading-4 text-ink-3">
              <PreviewMetricHeader metric={metric} />
            </th>)}
          </tr>
        </thead>
        <tbody>
          {fullRows.map(row => <tr key={row.id} className="group border-t border-line-soft transition-colors duration-150 hover:bg-hover/50 motion-reduce:transition-none">
            {renderPlayerCell(row)}
            {renderCells(row)}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}

const templateOrder = new Map(["scoring-guards", "playmakers", "rim-protectors", "value-contracts"].map((id, index) => [id, index]));

function orderedBoardTemplates(): BoardTemplate[] {
  return boardTemplates.filter(template => template.seed).sort((a, b) => (templateOrder.get(a.id) ?? templateOrder.size) - (templateOrder.get(b.id) ?? templateOrder.size));
}

function templateQualification(template: BoardTemplate): string {
  const parts: string[] = [];
  if (template.seed?.min_mpg) parts.push(`${template.seed.min_mpg}+ MPG`);
  if (template.seed?.min_gp) parts.push(`${template.seed.min_gp}+ games`);
  return parts.join(", ");
}

function TemplateCard({ template, metrics, onCreate, className = "" }: { template: BoardTemplate; metrics: BoardMetric[]; onCreate: () => void; className?: string }) {
  const preview = useTemplatePreview(template);
  const seedMetricId = template.seed?.metric_id;
  const seedMetric = metrics.find(metric => metric.id === seedMetricId);
  const previewMetrics = templatePreviewMetricIds(template).map(id => metrics.find(metric => metric.id === id));
  const costMetric = metrics.find(metric => metric.id === template.cost_metric_id);
  const costAdjusted = !!(seedMetric && costMetric && seedMetricId && template.cost_metric_id);
  const previewColumns: PreviewColumn[] = [seedMetric, ...previewMetrics]
    .filter((metric): metric is BoardMetric => !!metric)
    .filter((metric, index, list) => list.findIndex(entry => entry.id === metric.id) === index)
    .sort((a, b) => (a.id === seedMetricId ? 0 : 1) - (b.id === seedMetricId ? 0 : 1))
    .map(metric => ({ metric, emphasis: !costAdjusted && metric.id === seedMetricId }));
  const indexMetric = costAdjusted && seedMetric && costMetric ? valueIndexMetric(seedMetric, costMetric) : null;
  if (indexMetric) previewColumns.unshift({ metric: indexMetric, emphasis: true, format: formatValueIndex });
  const previewRows = preview.rows && costAdjusted && seedMetricId && template.cost_metric_id ? withValueIndex(preview.rows, seedMetricId, template.cost_metric_id) : preview.rows;
  const previewStatus = previewRows || !template.seed ? "" : preview.failed ? "Player rows could not be loaded." : "Loading player rows…";
  const qualification = templateQualification(template);
  return <article aria-label={`${template.title} template`} className={"flex h-full w-full min-w-0 flex-col px-4 py-4 text-left " + className}>
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="min-w-0 font-head text-base font-semibold tracking-tight text-ink">{template.title}</h3>
          {qualification ? <span className="text-meta tabular-nums text-ink-3">{qualification}</span> : null}
        </div>
        <p className="mt-1 max-w-xl text-ui leading-snug text-ink-2">{template.summary}</p>
      </div>
      <Button size="sm" variant="quiet" className="shrink-0 text-ink-2 hover:text-ink" aria-label={`Use template ${template.title}`} onClick={onCreate}>Use template</Button>
    </div>
    {previewRows && previewRows.length > 0 && previewColumns.length > 0 ? <TemplatePreviewTable rows={previewRows} columns={previewColumns} label={`${template.title} preview`} /> : previewStatus ? <p role="status" className="mt-4 text-meta text-ink-3">{previewStatus}</p> : null}
  </article>;
}

function AddPlayer({ board, onAdd }: { board: Board; onAdd: (player: PlayerHit) => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PlayerHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (query.trim().length < 2) return;
    let active = true;
    const timeout = setTimeout(() => {
      setLoading(true);
      setFailed(false);
      void resolveEntities(query, 6).then(result => { if (active) { setHits(result.players); setLoading(false); } }).catch(() => { if (active) { setHits([]); setLoading(false); setFailed(true); } });
    }, 200);
    return () => { active = false; clearTimeout(timeout); };
  }, [query, attempt]);
  return <span className="flex items-center gap-2"><Popover><PopoverTrigger asChild><Button size="sm" disabled={board.rows.length >= 50}><PlusIcon size={16} />Add player</Button></PopoverTrigger>
    <PopoverContent align="start" aria-label="Add a player" className="w-80 bg-surface text-ink">
      <TextField ref={searchRef} autoFocus aria-label="Find a player" placeholder="Jayson Tatum" value={query} onChange={event => { setQuery(event.target.value); setHits([]); setLoading(event.target.value.trim().length >= 2); setFailed(false); }} />
      <div aria-live="polite" className="max-h-64 overflow-auto">{query.trim().length < 2 ? <p className="p-3 text-meta text-ink-3">Keep typing to search players.</p> : loading ? <p className="p-3 text-meta text-ink-3">Searching players…</p> : failed ? <div role="alert" className="flex items-center justify-between gap-3 p-3 text-meta text-ink-2"><span>Player search is unavailable.</span><Button size="sm" variant="quiet" onClick={() => { setFailed(false); setLoading(true); setAttempt(value => value + 1); }}>Retry</Button></div> : hits.length ? hits.map(hit => <Button key={hit.id} variant="quiet" className="w-full justify-start" disabled={board.rows.some(row => row.player_id === hit.id)} onClick={() => { onAdd(hit); setQuery(""); setHits([]); requestAnimationFrame(() => searchRef.current?.focus()); }}><span className="flex items-center gap-2"><PlayerHeadshot id={hit.id} name={hit.name} className="flex size-6" /><span>{hit.name}</span></span></Button>) : <p className="p-3 text-meta text-ink-3">No players match.</p>}</div>
    </PopoverContent>
  </Popover>{board.rows.length >= 40 ? <span className="text-meta tabular-nums text-ink-3">{board.rows.length >= 50 ? "Player limit reached" : `${50 - board.rows.length} player slots left`}</span> : null}</span>;
}

function MetricPicker({ metrics, board, onAdd, catalogError, catalogLoading, onRetryCatalog }: { metrics: BoardMetric[]; board: Board; onAdd: (id: string) => void; catalogError: string; catalogLoading: boolean; onRetryCatalog: () => void }) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const filtered = metrics.filter(metric => `${metric.label} ${metric.definition}`.toLowerCase().includes(query.toLowerCase()));
  return <span className="flex items-center gap-2"><Dialog><DialogTrigger asChild><Button size="sm" disabled={board.columns.length >= 30}><PlusIcon size={16} />Add metric</Button></DialogTrigger>
    <DialogContent className="max-w-lg p-6"><DialogDescription className="sr-only">Search and add metrics to this board.</DialogDescription><div className="flex items-start justify-between gap-4"><div><DialogTitle className="text-body font-bold">Choose a metric</DialogTitle></div><DialogClose asChild><Button size="icon" variant="quiet" aria-label="Close metric picker"><XIcon size={16} /></Button></DialogClose></div>
      {catalogError ? <div role="alert" className="my-4 flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 flex-1 basis-52 text-ui text-red">{catalogError}</p><Button size="sm" onClick={onRetryCatalog}>Retry</Button></div> : catalogLoading ? <p role="status" className="my-8 text-center text-ui text-ink-3">Loading metrics…</p> : <>
      <TextField ref={searchRef} autoFocus className="my-4" aria-label="Search metrics" placeholder="Search metrics…" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="max-h-[55vh] overflow-auto">{[...new Set(filtered.map(metric => metric.category))].map(category => <section key={category}><h3 className="sticky top-0 bg-surface py-3 text-meta text-ink-3">{category}</h3>{filtered.filter(metric => metric.category === category).map(metric => <div key={metric.id} className="flex items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="text-body font-bold">{metric.label}</p><p className="mt-1 text-meta leading-relaxed text-ink-3">{metric.definition}</p></div><Button size="sm" disabled={board.columns.some(column => column.metric_id === metric.id)} onClick={() => { onAdd(metric.id); setQuery(""); requestAnimationFrame(() => searchRef.current?.focus()); }}>{board.columns.some(column => column.metric_id === metric.id) ? "Added" : "Add"}<span className="sr-only"> {metric.label}</span></Button></div>)}</section>)}{!filtered.length && <p role="status" className="py-6 text-body text-ink-3">No matching metrics.</p>}</div>
      </>}
    </DialogContent>
  </Dialog>{board.columns.length >= 24 ? <span className="text-meta tabular-nums text-ink-3">{board.columns.length >= 30 ? "Metric limit reached" : `${30 - board.columns.length} metric slots left`}</span> : null}</span>;
}

function EmptyBoardComposer({ board, seeding, template, onPopulate }: { board: Board; seeding: boolean; template?: BoardTemplate; onPopulate: () => void }) {
  const lead = seeding ? "Building your starting pool" : !board.rows.length ? "Add players to start the board." : "Choose the metrics to compare.";
  return <div className="border-b border-line-soft py-6">
    <h2 className="font-head text-body font-bold text-ink">{lead}</h2>
    {!seeding ? <div className="mt-6 grid gap-6 sm:grid-cols-2 sm:gap-0">
      <section aria-label="Players" className="min-w-0 border-t border-line-soft pt-4 sm:pr-6">
        <h3 className="text-ui font-medium text-ink">Players</h3>
        <p className="mt-2 text-ui leading-snug text-ink-2">Search by name. Add up to 50 players.</p>
        {template?.seed && !board.rows.length ? <Button size="sm" className="mt-3" onClick={onPopulate}>Add template players</Button> : null}
      </section>
      <section aria-label="Metrics" className="min-w-0 border-t border-line-soft pt-4 sm:border-l sm:pl-6">
        <h3 className="text-ui font-medium text-ink">Metrics</h3>
        <p className="mt-2 text-ui leading-snug text-ink-2">Choose the columns to compare.</p>
      </section>
    </div> : null}
  </div>;
}

function CustomBoardStrip({ creatingType, onCreateComparison, onCreateBlank }: { creatingType: ComparisonEntityType | null; onCreateComparison: (type: ComparisonEntityType) => void; onCreateBlank: () => void }) {
  return <section aria-labelledby="custom-board-heading" className="mb-6 rounded-card border border-line-soft bg-surface px-4 py-4 sm:px-4">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h2 id="custom-board-heading" className="font-head text-lg font-semibold tracking-tight text-ink">Start a comparison</h2>
      <Button size="sm" variant="quiet" className="text-ink-2 hover:text-ink" onClick={onCreateBlank}>Blank player board</Button>
    </div>
    <div className="mt-4 grid gap-2 sm:grid-cols-3">
      {comparisonTypes.map(({ type, meta, action }) => <Button key={type} variant={type === "player" ? "accent" : "secondary"} className="h-auto min-h-16 w-full justify-start whitespace-normal rounded-card px-4 py-3 text-left" loading={creatingType === type} disabled={creatingType !== null} onClick={() => onCreateComparison(type)}>
        <span className="grid min-w-0 gap-0 text-left">
          <span className="text-ui font-semibold">{action}</span>
          <span className={"text-meta font-normal " + (type === "player" ? "text-page" : "text-ink-3")}>{meta}</span>
        </span>
      </Button>)}
    </div>
  </section>;
}

function TemplatesSection({ metrics, onCreate }: { metrics: BoardMetric[]; onCreate: (template: BoardTemplate) => void }) {
  return <section aria-labelledby="board-templates-heading" className="mb-2">
    <div className="overflow-hidden rounded-card border border-line-soft bg-surface">
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h2 id="board-templates-heading" className="font-head text-lg font-semibold tracking-tight text-ink">Player templates</h2>
          <p className="mt-1 text-meta leading-4 text-ink-3">10-player pools, top three rows shown, {statsSeasonLabel}</p>
        </div>
      </div>
      <div className="mt-4 grid items-stretch lg:grid-cols-2">{orderedBoardTemplates().map((template, index) => <TemplateCard key={template.id} template={template} metrics={metrics} onCreate={() => onCreate(template)} className={"border-t border-line-soft" + (index % 2 === 0 ? " lg:border-r" : "")} />)}</div>
    </div>
  </section>;
}

function boardReportId(boardId: string | null): string | null {
  if (!boardId) return null;
  try {
    return window.localStorage.getItem(`dime_board_report${boardScope()}:${boardId}`)
      ?? (isLegacyBoard(boardId) ? window.localStorage.getItem(`dime_board_report:${boardId}`) : null);
  } catch {
    return null;
  }
}

function exportCsv(board: Board, metrics: BoardMetric[]) {
  if (!board) return;
  downloadText(`${board.title.replace(/[^a-z0-9-]/gi, "-")}.csv`, boardCsv(board, metrics), "text/csv");
}

function duplicateBoardForOpen(board: Board, onOpen: (id: string | null) => void) {
  const copy = duplicateBoard(board);
  copy.title = `${board.title.slice(0, 150)} copy`;
  onOpen(saveBoard(copy).id);
}

interface BoardsPanelProps {
  project?: Project;
  projects?: Project[];
  boardId: string | null;
  onOpen: (id: string | null) => void;
  onAsk: (prompt: string, context?: ViewContext) => void;
}

function useBoardIndex({ boardId, scope, belongs, onOpen, setError }: {
  boardId: string | null;
  scope: string;
  belongs: (id: string) => boolean;
  onOpen: BoardsPanelProps["onOpen"];
  setError: (message: string) => void;
}) {
  const [savedBoardCount, setSavedBoardCount] = useState<number | null>(null);
  const [comparisons, setComparisons] = useState<ObjectMetadata[] | null>();
  const [comparisonAttempt, setComparisonAttempt] = useState(0);
  const [creatingComparison, setCreatingComparison] = useState<ComparisonEntityType | null>(null);

  useEffect(() => {
    const update = () => setSavedBoardCount(listBoards(scope).length);
    update();
    window.addEventListener("dime:boards", update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener("dime:boards", update);
      window.removeEventListener("storage", update);
    };
  }, [scope]);
  useEffect(() => {
    if (boardId) return;
    let active = true;
    setComparisons(undefined);
    void listValidatedObjects("comparison_board", "Comparison boards could not be loaded.").then(objects => {
      if (!active) return;
      setComparisons(objects.filter(object => !object.archived && belongs(object.object_id))
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
    }).catch(() => { if (active) setComparisons(null); });
    return () => { active = false; };
  }, [boardId, comparisonAttempt, belongs]);

  async function createComparisonWorkspace(entityType: ComparisonEntityType) {
    if (creatingComparison || scope !== boardScope()) return;
    const kind = comparisonTypes.find(entry => entry.type === entityType);
    setCreatingComparison(entityType);
    setError("");
    try {
      const minted = await createComparisonBoard(`Untitled ${kind?.noun || entityType} comparison`, emptyComparisonBoard(entityType));
      if (scope === boardScope()) onOpen(comparisonBoardUrlSegment(minted.object_id));
    } catch {
      setError("Could not create the comparison board. Try again.");
    } finally {
      setCreatingComparison(null);
    }
  }

  const retryComparisons = () => setComparisonAttempt(attempt => attempt + 1);
  return { savedBoardCount, comparisons, retryComparisons, creatingComparison, createComparisonWorkspace };
}

type BoardShare =
  | { phase: "idle" }
  | { phase: "minting" }
  | { phase: "minted"; link: string; copied: boolean; omittedPins: number; objectId: string; rotating?: boolean; rotated?: boolean }
  | { phase: "error" };

function useBoardActions({ boardId, scope, latest, metrics, commit, setError, setStaleValues }: {
  boardId: string | null;
  scope: string;
  latest: RefObject<Board | null>;
  metrics: BoardMetric[];
  commit: (board: Board) => void;
  setError: (message: string) => void;
  setStaleValues: (stale: boolean) => void;
}) {
  const [exporting, setExporting] = useState(false);
  const [share, setShare] = useState<BoardShare>({ phase: "idle" });

  async function exportReport(format: "md" | "print") {
    const current = latest.current;
    if (!current) return;
    setExporting(true);
    setError("");
    try {
      const { board: refreshed, failed } = desktopApp
        ? { board: current, failed: [] }
        : await refreshBoardPins(current, sql => rerunSql(sql));
      if (refreshed !== current) commit(refreshed);
      if (failed.length) setError(`Could not refresh ${failed.join(", ")}; the export uses the pinned values.`);
      const report = buildBoardReport(refreshed, metrics);
      const base = current.title.replace(/[^a-z0-9-]/gi, "-");
      if (!exportDocumentFile(report, `${base}-report`, format)) {
        setError("The browser blocked the PDF window. Allow pop-ups for Dime, then export again.");
      }
    } finally { setExporting(false); }
  }

  async function compileReport() {
    setStaleValues(false);
    const current = latest.current;
    if (!current) return;
    const sections: ReportSection[] = [];
    let skipped = 0;
    for (const pin of current.pins ?? []) {
      if (scope !== boardScope() || current.id !== latest.current?.id) return;
      const objectId = !desktopApp && pin.ref && !pin.refreshed_at ? await mintPinObject(pin) : null;
      const section = objectId ? { kind: "pin" as const, object_id: objectId } : captureBoardPin(pin);
      if (section) sections.push(section);
      else skipped += 1;
    }
    if (sections.length === 0) {
      setError(skipped ? "None of this board’s pins can be included in a report." : "Save a pin to the board before compiling a report.");
      return;
    }
    if (scope !== boardScope() || current.id !== latest.current?.id) return;
    const minted = await mintReport(`${current.title} report`, { season: current.season, sections });
    if (scope !== boardScope() || current.id !== latest.current?.id) return;
    if (!minted) {
      setStaleValues(false);
      setError("Could not create the report. The board is unchanged. Try again.");
      return;
    }
    try {
      window.localStorage.setItem(`dime_board_report${scope}:${current.id}`, minted.object_id);
    } catch {}
    window.location.href = `/compose?id=${encodeURIComponent(minted.object_id)}${skipped > 0 ? `&skipped=${skipped}` : ""}`;
  }

  useEffect(() => { setShare({ phase: "idle" }); }, [boardId]);

  function mintBoardShare() {
    const current = latest.current;
    if (!current || share.phase === "minting") return;
    setShare({ phase: "minting" });
    boardShareToken(current)
      .then((result) => {
        if (current.id !== latest.current?.id || scope !== boardScope()) return;
        if (!result) throw new Error("share failed");
        setShare({ phase: "minted", link: objectShareLink(result.readToken), copied: false, omittedPins: result.omittedPins, objectId: result.objectId });
      })
      .catch(() => setShare({ phase: "error" }));
  }

  function rotateBoardShare() {
    if (share.phase !== "minted" || share.rotating) return;
    const objectId = share.objectId;
    setShare({ ...share, rotating: true });
    rotateObjectShare(objectId)
      .then((token) => {
        if (!token) throw new Error("rotate failed");
        setShare((current) => current.phase === "minted" ? { ...current, link: objectShareLink(token), copied: false, rotating: false, rotated: true } : current);
      })
      .catch(() => setShare((current) => current.phase === "minted" ? { ...current, rotating: false } : current));
  }

  function copyBoardShareLink(link: string) {
    copyToClipboard(link, () => setShare((current) => current.phase === "minted" ? { ...current, copied: true } : current));
  }

  return { exporting, exportReport, compileReport, share, mintBoardShare, rotateBoardShare, copyBoardShareLink };
}

function BoardToolbar({ board, metrics, onOpen, onAsk, loading, refresh, actions, children }: {
  board: Board;
  metrics: BoardMetric[];
  onOpen: BoardsPanelProps["onOpen"];
  onAsk: BoardsPanelProps["onAsk"];
  loading: boolean;
  refresh: () => void;
  actions: ReturnType<typeof useBoardActions>;
  children: ReactNode;
}) {
  const { exporting, exportReport, compileReport, share, mintBoardShare, rotateBoardShare, copyBoardShareLink } = actions;
  const hasGrid = board.rows.length > 0 && board.columns.length > 0;
  const canShare = !desktopApp && (hasGrid || board.pins?.some(pin => pin.ref));
  const reportDisabled = exporting || (desktopApp && !hasGrid && !board.pins?.length);

  return <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-y border-line-soft py-1">
      <div className="flex flex-wrap gap-2">{children}</div>
      <div className="flex flex-wrap items-center gap-2">
        <AskAction onAsk={onAsk} label="Ask Dime to analyze the board" text={boardPrompt(board, metrics)} context={{ kind: "board", summary: `${board.title}, ${board.rows.length} players, ${board.columns.length} metrics`, entities: { title: board.title, season: board.season, players: board.rows.map((row) => ({ player_id: row.player_id, name: row.name })), metrics: board.columns.map((column) => column.metric_id) } }} />
        <OverflowMenu label="Board actions">
          {canShare && share.phase !== "minted" && (
            <OverflowMenuItem onSelect={mintBoardShare} disabled={share.phase === "minting"}>
              <ShareNetworkIcon size={16} />{share.phase === "minting" ? "Sharing…" : "Share"}
            </OverflowMenuItem>
          )}
          <OverflowMenuItem onSelect={refresh} disabled={loading}><ArrowsClockwiseIcon size={16} />Refresh</OverflowMenuItem>
          <OverflowMenuItem onSelect={() => exportCsv(board, metrics)} disabled={desktopApp && !board.rows.length}><DownloadIcon size={16} />Export CSV</OverflowMenuItem>
          <OverflowMenuItem onSelect={() => void compileReport()} disabled={desktopApp && !board.pins?.length}>Compile report</OverflowMenuItem>
          <OverflowMenuItem onSelect={() => void exportReport("md")} disabled={reportDisabled}>Report (.md)</OverflowMenuItem>
          <OverflowMenuItem onSelect={() => void exportReport("print")} disabled={reportDisabled}>{desktopApp ? "Report (.html)" : "Report (PDF)"}</OverflowMenuItem>
          <OverflowMenuItem onSelect={() => duplicateBoardForOpen(board, onOpen)}><CopyIcon size={16} />Duplicate</OverflowMenuItem>
        </OverflowMenu>
      </div>
    </div>
    {share.phase === "minted" && (
      <div className="mb-6 max-w-xl">
        <MintedLink
          link={share.link}
          copied={share.copied}
          onCopy={copyBoardShareLink}
          onRotate={rotateBoardShare}
          rotating={share.rotating}
          note={`Share link created. Recipients see this board recomputed with current stats when they open it. Future edits appear on the same link.${share.omittedPins > 0 ? ` ${share.omittedPins} pinned artifact${share.omittedPins === 1 ? " is" : "s are"} not included. Only artifacts pinned from a chat answer can be shared.` : ""}${share.rotated ? " The previous link was retired. Only this link works now." : ""}`}
        />
      </div>
    )}
    {share.phase === "error" && <p role="alert" className="mb-6 text-body text-red">Could not create the share link. The board is unchanged. Try again.</p>}
  </>;
}

export function BoardsPanel({ boardId, onOpen, onAsk, project, projects }: BoardsPanelProps) {
  const [scope] = useState(() => boardScope(project?.id));
  const belongs = useMemo(() => boardMembership(project, projects), [project, projects]);
  const [board, setBoard] = useState<Board | null>(null);
  const [metrics, setMetrics] = useState<BoardMetric[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [error, setError] = useState("");
  const [staleValues, setStaleValues] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [retry, setRetry] = useState(0);
  const [sort, setSort] = useState<{ id: string; best: boolean } | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const latest = useRef<Board | null>(null);
  const seedAbort = useRef<AbortController | null>(null);
  const commit = useCallback((next: Board, cacheOnly = false) => {
    if (!boardIsCurrent(next) || scope !== boardScope() || next.id !== latest.current?.id) return;
    const saved = saveBoard(next, metrics, cacheOnly);
    latest.current = saved;
    setBoard(saved);
  }, [metrics, scope]);
  useEffect(() => { if (latest.current?.id !== boardId) { seedAbort.current?.abort(); setSeeding(false); setError(""); setStaleValues(false); } const next = boardId ? getBoard(boardId, scope) : null; latest.current = next; setBoard(next); setTitleDraft(next?.title || ""); setSort(null); }, [boardId, scope]);
  useEffect(() => { const ctrl = new AbortController(); setCatalogError(""); setCatalogLoading(true); getBoardMetrics(ctrl.signal).then(metrics => { if (!metrics.length) throw new Error("The metric catalog is unavailable."); if (!ctrl.signal.aborted) { setMetrics(metrics); setCatalogLoading(false); } }).catch((e) => { if (!ctrl.signal.aborted) { setCatalogError(describeRequestFailure(e, "Could not load the metric catalog. Check the connection, then retry.")); setCatalogLoading(false); } }); return () => ctrl.abort(); }, [catalogAttempt]);
  useEffect(() => () => {
    seedAbort.current?.abort();
    latest.current = null;
  }, []);
  const { savedBoardCount, comparisons, retryComparisons, creatingComparison, createComparisonWorkspace } =
    useBoardIndex({ boardId, scope, belongs, onOpen, setError });
  useEffect(() => { if (latest.current && metrics.length) commit(latest.current, true); }, [metrics, boardId, commit]);
  const signature = board ? boardShape(board) : "";
  useEffect(() => {
    const current = latest.current;
    if (!current?.rows.length || !current.columns.length) { setBusy(false); return; }
    const ctrl = new AbortController(); setBusy(true); setError(""); setStaleValues(false);
    fillBoardCells(current.season, current.rows.map((r) => r.player_id), current.columns.map((c) => c.metric_id), ctrl.signal).then((data) => {
      if (ctrl.signal.aborted || !latest.current || boardShape(latest.current) !== boardShape(current)) return;
      const active = latest.current;
      commit({ ...active, cells: data.cells, rows: active.rows.map((r) => ({ ...r, name: data.players[r.player_id]?.name || r.name, team: data.players[r.player_id]?.team || "" })) }, true);
    }).catch((e) => { if (!ctrl.signal.aborted) { setError(describeRequestFailure(e, "Could not fill this board. Check the connection, then retry.")); setStaleValues(true); } }).finally(() => { if (!ctrl.signal.aborted) setBusy(false); });
    return () => ctrl.abort();
  }, [signature, retry, commit]);
  async function populate(current: Board, template: BoardTemplate) {
    if (!template.seed) return;
    seedAbort.current?.abort(); const ctrl = new AbortController(); seedAbort.current = ctrl;
    setSeeding(true); setError(""); setStaleValues(false);
    try {
      const result = await seedTemplateRows(current.season, template, template.seed.n, ctrl.signal);
      if (ctrl.signal.aborted || latest.current?.id !== current.id || latest.current.season !== current.season) return;
      const active = latest.current;
      const seeded = result.player_ids.filter((id) => !active.rows.some((r) => r.player_id === id)).map((id) => ({ player_id: id, name: result.players[id]?.name || "Player not recorded", team: result.players[id]?.team || "" }));
      commit({ ...active, rows: [...active.rows, ...seeded].slice(0, 50), cells: {} });
      if (!result.player_ids.length) setError("No players matched this template in the selected season. Try another season or add players manually.");
    } catch (e) { if (!ctrl.signal.aborted && latest.current?.id === current.id) { setError(describeRequestFailure(e, "Could not populate this template. Check the connection, then retry.")); setStaleValues(true); } }
    finally { if (!ctrl.signal.aborted) setSeeding(false); }
  }
  function create(template: BoardTemplate) { const next = saveBoard(newBoard(template), metrics); latest.current = next; setBoard(next); setError(""); onOpen(next.id); if (template.seed) void populate(next, template); }
  const template = boardTemplates.find((t) => t.id === board?.template_id);
  const blankTemplate = boardTemplates.find((entry) => !entry.seed);
  function refresh() { if (board && !board.rows.length && template?.seed) void populate(board, template); else setRetry((n) => n + 1); }
  const actions = useBoardActions({ boardId, scope, latest, metrics, commit, setError, setStaleValues });
  const notice = catalogError || error;
  const comparisonObjectId = boardId ? comparisonObjectIdFromSegment(boardId) : null;
  if (comparisonObjectId) return belongs(comparisonObjectId)
    ? <ComparisonBoardEditor key={comparisonObjectId} objectId={comparisonObjectId} scope={scope} belongs={belongs} onOpen={onOpen} />
    : <div className="workspace-page"><PageHeader title="Comparison not found" description="This comparison is unavailable in this project." actions={<Button onClick={() => onOpen(null)}>All boards</Button>} /></div>;
  if (!boardId) {
    const createBlank = () => { if (blankTemplate) create(blankTemplate); };
    const createComparison = (type: ComparisonEntityType) => void createComparisonWorkspace(type);
    return <div className="workspace-page workspace-page-compact">
      <div className="mx-auto w-full max-w-6xl">
      <header className="mb-6">
        <div className="min-w-0 max-w-2xl">
          <h1 className="ds-page-title font-head text-title font-bold">Boards</h1>
          <p className="mt-1 text-ui leading-6 text-ink-2">Compare production, cost and efficiency across players, lineups and trades.</p>
        </div>
      </header>
      {savedBoardCount === null || comparisons === undefined
        ? <p role="status" className="mb-6 text-ui text-ink-3">Loading boards…</p>
        : savedBoardCount || comparisons?.length || comparisons === null ? (
          <div className="flex flex-col [&>section:first-child]:mt-0 [&>section:first-child]:border-t-0 [&>section:first-child]:pt-0">
            <ComparisonBoardsIndex onOpen={onOpen} boards={comparisons} retry={retryComparisons} />
            <SavedBoards onOpen={onOpen} scope={scope} />
          </div>
        ) : null}
      {notice && <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 flex-1 basis-60 text-body text-red">{notice}</p>{catalogError ? <Button size="sm" className="shrink-0" onClick={() => setCatalogAttempt(value => value + 1)}>Retry</Button> : null}</div>}
      <CustomBoardStrip creatingType={creatingComparison} onCreateComparison={createComparison} onCreateBlank={createBlank} />
      <TemplatesSection metrics={metrics} onCreate={create} />
      </div>
    </div>;
  }
  if (!board) return <div className="workspace-page"><PageHeader title="Board not found" description="This board may have been deleted, or saved in another browser." actions={<Button onClick={() => onOpen(null)}>All boards</Button>} /></div>;
  return <div className="workspace-page workspace-page-compact">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
      <Button size="sm" variant="quiet" onClick={() => onOpen(null)}><ArrowLeftIcon size={16} />All boards</Button>
      {!boardsArePersistent() && <div role="alert" className="flex flex-wrap items-center gap-2 text-meta text-orange">
        <span>Storage unavailable. Changes will be lost on reload.</span>
        <Button size="sm" onClick={() => commit(board)}>Retry save</Button>
      </div>}
    </div>
    <header className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 flex-1 max-sm:w-full max-sm:flex-none">
        <DocumentTitle
          id="board-title"
          label="Board title"
          value={titleDraft}
          onChange={setTitleDraft}
          onBlur={() => {
            const title = titleDraft.trim() || "Untitled board";
            setTitleDraft(title);
            if (title !== board.title) commit({ ...board, title });
          }}
        />
        <p className="mt-0 text-meta text-ink-3">{board.rows.length} player{board.rows.length === 1 ? "" : "s"}, {board.columns.length} metric{board.columns.length === 1 ? "" : "s"}</p>
      </div>
      <div className="flex items-center gap-2"><span className="text-meta text-ink-3">Season</span><SegmentedControl label="Board season" options={[...new Set([board.season, boardStatsSeason, "2024-25", "2023-24"])]} value={board.season} onChange={season => { seedAbort.current?.abort(); setSeeding(false); setError(""); commit({ ...board, season, cells: {} }); }} /></div>
    </header>
    {boardReportId(boardId) && (
      <p className="mb-3 text-meta text-ink-3">
        <a className="underline decoration-line underline-offset-2 hover:text-ink" href={`/compose?id=${encodeURIComponent(boardReportId(boardId) ?? "")}`}>Report draft</a>
        {" "}compiled from this board&apos;s pins.
      </p>
    )}
    <BoardToolbar board={board} metrics={metrics} onOpen={onOpen} onAsk={onAsk}
      loading={busy || seeding} refresh={refresh} actions={actions}>
      <AddPlayer board={board} onAdd={player => commit(addRow(board, { player_id: player.id, name: player.name, team: "" }))} />
      <MetricPicker metrics={metrics} board={board} onAdd={id => commit(addColumn(board, id))}
        catalogError={catalogError} catalogLoading={catalogLoading} onRetryCatalog={() => setCatalogAttempt(value => value + 1)} />
    </BoardToolbar>
    {notice && <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3"><p className="text-body text-red">{notice}{staleValues && board.rows.length > 0 && " Cached values have not been refreshed."}</p><Button size="sm" onClick={() => catalogError ? setCatalogAttempt(value => value + 1) : refresh()}>Retry</Button></div>}
    {(busy || seeding) && <p role="status" className="mb-4 text-meta text-ink-3">{seeding ? "Finding the starting player pool…" : "Filling in current stats…"}</p>}
    {board.rows.length && board.columns.length ? <BoardsTable board={board} metrics={metrics} loading={busy} sort={sort} onSort={metric => { const best = sort?.id === metric.id ? !sort.best : true; setSort({ id: metric.id, best }); commit(sortByColumn(board, metric, best)); }} onRemoveRow={id => commit(removeRow(board, id))} onRemoveColumn={id => commit(removeColumn(board, id))} onMoveRow={(from, to) => { setSort(null); commit(reorderRows(board, from, to)); }} onMoveColumn={(from, to) => commit(reorderColumns(board, from, to))} /> : <EmptyBoardComposer board={board} seeding={seeding} template={template} onPopulate={() => { if (template) void populate(board, template); }} />}
    <BoardPins board={board} onCommit={commit} />
  </div>;
}
