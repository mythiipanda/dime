"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, Download, Info, Plus, RefreshCw, Share2, X } from "lucide-react";
import { OverflowMenu, OverflowMenuItem } from "./ds/OverflowMenu";
import { resolvePlayers, rerunSql, type PlayerHit } from "../lib/api";
import { fillBoardCells, getBoardMetrics, seedTemplateRows } from "../lib/boards-api";
import { boardShareToken, startBoardSync } from "../lib/board-objects";
import { listObjectsDetailed, shareLink as objectShareLink, rotateObjectShare } from "../lib/objects-client";
import { MintedLink, copyToClipboard } from "./dime/MintedLink";
import { ContinuationFade, useScrollContinuation } from "./dime/scroll-continuation";
import { TeamDot } from "./dime/TeamDot";
import { AskAction } from "./dime/AskAction";
import { addColumn, addRow, boardCsv, boardPrompt, boardStatsSeason, boardTemplates, boardsArePersistent, duplicateBoard, getBoard, listBoards, newBoard, removeColumn, removeRow, reorderColumns, reorderRows, saveBoard, sortByColumn, metricPresentation, type Board, type BoardMetric, type BoardPresentation, type BoardTemplate } from "../lib/boards";
import { capDraftObjectFor } from "../lib/cap-draft";
import { measureColumnProfile } from "../lib/numeric-semantics";
import { mintReport } from "../lib/report-client";
import { boardReportHtml, boardReportMarkdown, buildBoardReport, refreshBoardPins } from "../lib/board-report";
import { BoardsTable, PlayerHeadshot, formatBoardValue } from "./BoardsTable";
import { SavedBoards } from "./SavedBoards";
import BoardPins from "./BoardPins";
import { ComparisonBoardEditor, ComparisonBoardsIndex } from "./ComparisonBoards";
import { comparisonBoardUrlSegment, comparisonObjectIdFromSegment, createComparisonBoard, emptyComparisonBoard, type ComparisonEntityType } from "../lib/comparison-boards";
import { Button } from "./ds/Button";
import { PageHeader } from "./ds/Panel";
import { SegmentedControl } from "./ds/SegmentedControl";
import { SyncStatus } from "./ds/SyncStatus";
import { TextField } from "./ds/TextField";
import { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription, DialogClose } from "./ui/dialog";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";

function boardShape(board: Board): string {
  return JSON.stringify([board.id, board.season, board.rows.map(row => row.player_id).sort(), board.columns.map(column => column.metric_id).sort()]);
}

const comparisonTypes: readonly { type: ComparisonEntityType; noun: string; meta: string; action: string }[] = [
  { type: "player", noun: "player", meta: "Season stats", action: "Compare players" },
  { type: "lineup", noun: "lineup", meta: "Five-man units", action: "Compare lineups" },
  { type: "trade", noun: "trade", meta: "Saved constructions", action: "Compare trades" },
];

function CustomBoardChooser({ creatingType, onCreateComparison, onCreateBlank }: { creatingType: ComparisonEntityType | null; onCreateComparison: (type: ComparisonEntityType) => void; onCreateBlank: () => void }) {
  return <Popover>
    <PopoverTrigger asChild><Button size="sm" variant="accent"><Plus size={14} />Create custom board</Button></PopoverTrigger>
    <PopoverContent align="end" aria-label="Choose a custom board" className="w-72 gap-1 bg-surface p-2 text-ink">
      {comparisonTypes.map(({ type, meta, action }) => <Button key={type} variant="quiet" className="h-auto w-full justify-start px-3 py-2" disabled={creatingType !== null} onClick={() => onCreateComparison(type)}>
        <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
          <span className="text-ui font-medium text-ink">{creatingType === type ? "Starting…" : action}</span>
          <span className="text-meta font-normal text-ink-3">{meta}</span>
        </span>
      </Button>)}
      <Button variant="quiet" className="h-auto w-full justify-start px-3 py-2" disabled={creatingType !== null} onClick={onCreateBlank}>
        <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
          <span className="text-ui font-medium text-ink">Blank board</span>
          <span className="text-meta font-normal text-ink-3">Your own players and metrics</span>
        </span>
      </Button>
    </PopoverContent>
  </Popover>;
}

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

function useTemplatePreview(template: BoardTemplate): TemplatePreviewRow[] | null {
  const [preview, setPreview] = useState<TemplatePreviewRow[] | null>(() => templatePreviewCache.get(template.id) ?? null);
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
      .catch(() => {});
    return () => ctrl.abort();
  }, [template]);
  return preview;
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
  if (metric.id === valueIndexMetricId) return { short: metric.label.replace(" per $1M", " / $1M") };
  const known = compactMetricHeaders[metric.id];
  if (known) return known;
  return { short: metric.label, ...(metric.unit === "per_game" ? { gloss: "per game" } : {}) };
}

function directionLegend(metrics: BoardMetric[]): string {
  const lower = metrics.filter(metric => !metric.higher_is_better).map(metric => metric.label);
  if (!lower.length) return "Higher is better for every metric.";
  if (lower.length === metrics.length) return "Lower is better for every metric.";
  const labels = new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(lower);
  return `Lower is better for ${labels}. Higher is better for the other metrics.`;
}

function previewCaption(template: BoardTemplate, rowsShown: number): string {
  const seed = template.seed;
  const parts = [`Top ${rowsShown} of ${seed?.n ?? rowsShown}`];
  if (seed?.min_mpg) parts.push(`${seed.min_mpg}+ MPG`);
  if (seed?.min_gp) parts.push(`${seed.min_gp}+ games`);
  parts.push(statsSeasonLabel);
  return parts.join(" · ");
}

function TemplatePreviewTable({ rows, columns, label }: { rows: TemplatePreviewRow[]; columns: PreviewColumn[]; label: string }) {
  const { ref, edges } = useScrollContinuation();
  const signedByMetric = Object.fromEntries(columns.map(({ metric }) => [metric.id, measureColumnProfile(rows.map(row => row.values[metric.id] ?? null), metric.id, metric.label, true).signed]));
  const fullRows = rows.slice(0, 3);
  const renderCells = (row: TemplatePreviewRow) => columns.map(({ metric, emphasis, format }) => <td key={metric.id} className={"whitespace-nowrap py-2 pl-3 align-middle text-right tabular-nums " + (emphasis ? "ds-data-lg text-ink" : "text-ui font-medium text-ink-2")}>{format ? format(row.values[metric.id] ?? null) : exemplarValue(exemplarStat(row, metric, signedByMetric[metric.id] ?? false))}</td>);
  const renderPlayerCell = (row: TemplatePreviewRow) => <th scope="row" className="max-w-0 py-2 pr-3 align-middle font-normal">
    <span className="flex min-w-0 items-center gap-2 sm:gap-2.5">
      <PlayerHeadshot id={row.id} name={row.name} className="flex size-9 shrink-0" />
      <span className="min-w-0">
        <span className="block truncate text-body font-semibold leading-snug text-ink" title={row.name}>{row.name}</span>
        <span className="mt-0.5 flex items-center gap-1 truncate whitespace-nowrap text-meta tabular-nums text-ink-3"><TeamDot team={row.team} />{row.team || "Team not recorded"}</span>
      </span>
    </span>
  </th>;
  return <div className="relative">
    <ContinuationFade edge="left" visible={edges.left} />
    <ContinuationFade edge="right" visible={edges.right} />
    <div ref={ref} role="region" aria-label={label} tabIndex={0} className="mt-4 min-w-0 overflow-x-auto overscroll-x-contain border-t border-line-soft pt-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
      <table className="w-full min-w-[25rem] table-fixed border-collapse">
        <colgroup>
          <col style={{ width: "42%" }} />
          {columns.map(({ metric }) => <col key={metric.id} style={{ width: `${58 / columns.length}%` }} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="pb-2 pr-3 text-left text-meta font-medium leading-4 text-ink-3"><span className="sr-only">Player</span></th>
            {columns.map(({ metric }) => {
              const header = previewMetricHeader(metric);
              return <th key={metric.id} scope="col" aria-label={`${metric.label}${metric.unit === "per_game" ? " per game" : ""}, ${metric.higher_is_better ? "higher" : "lower"} is better`} className="pb-2 pl-3 align-top text-right text-meta leading-4 text-ink-3">
                <span className="block truncate whitespace-nowrap font-medium text-ink-2">{header.short}</span>
                {header.gloss ? <span className="mt-0.5 block truncate whitespace-nowrap font-normal">{header.gloss}</span> : null}
              </th>;
            })}
          </tr>
        </thead>
        <tbody>
          {fullRows.map(row => <tr key={row.id} className="border-t border-line-soft transition-colors duration-150 hover:bg-hover/50 motion-reduce:transition-none">
            {renderPlayerCell(row)}
            {renderCells(row)}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}

const templateQuestionTypes: Record<string, string> = {
  "scoring-guards": "Offense",
  playmakers: "Offense",
  "rim-protectors": "Defense",
  "value-contracts": "Contract value",
};
const templateOrder = new Map(["scoring-guards", "playmakers", "rim-protectors", "value-contracts"].map((id, index) => [id, index]));

function orderedBoardTemplates(): BoardTemplate[] {
  return boardTemplates.filter(template => template.seed).sort((a, b) => (templateOrder.get(a.id) ?? templateOrder.size) - (templateOrder.get(b.id) ?? templateOrder.size));
}

function TemplateCard({ template, metrics, onCreate }: { template: BoardTemplate; metrics: BoardMetric[]; onCreate: () => void }) {
  const preview = useTemplatePreview(template);
  const seedMetricId = template.seed?.metric_id;
  const seedMetric = metrics.find(metric => metric.id === seedMetricId);
  const previewMetrics = templatePreviewMetricIds(template).map(id => metrics.find(metric => metric.id === id));
  const columnList = template.columns.map(id => ({ id, metric: metrics.find(metric => metric.id === id) }));
  const columnsReady = columnList.length > 0 && columnList.every(({ metric }) => !!metric);
  const costMetric = metrics.find(metric => metric.id === template.cost_metric_id);
  const costAdjusted = !!(seedMetric && costMetric && seedMetricId && template.cost_metric_id);
  const previewColumns: PreviewColumn[] = [seedMetric, ...previewMetrics]
    .filter((metric): metric is BoardMetric => !!metric)
    .filter((metric, index, list) => list.findIndex(entry => entry.id === metric.id) === index)
    .sort((a, b) => (a.id === seedMetricId ? 0 : 1) - (b.id === seedMetricId ? 0 : 1))
    .map(metric => ({ metric, emphasis: !costAdjusted && metric.id === seedMetricId }));
  const indexMetric = costAdjusted && seedMetric && costMetric ? valueIndexMetric(seedMetric, costMetric) : null;
  if (indexMetric) previewColumns.unshift({ metric: indexMetric, emphasis: true, format: formatValueIndex });
  const previewRows = preview && costAdjusted && seedMetricId && template.cost_metric_id ? withValueIndex(preview, seedMetricId, template.cost_metric_id) : preview;
  const definitionMetrics = columnList.map(({ metric }) => metric).filter((metric): metric is BoardMetric => !!metric);
  return <article aria-label={`${template.title} template`} className="flex h-full min-h-40 w-full min-w-0 flex-col rounded-2xl border border-line-soft bg-surface px-5 py-5 text-left">
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="min-w-0 font-head text-base font-semibold tracking-tight text-ink">{template.title}</h3>
        {templateQuestionTypes[template.id] ? <span className="shrink-0 text-meta text-ink-3">{templateQuestionTypes[template.id]}</span> : null}
      </div>
      <p className="mt-1 text-ui leading-snug text-ink-2">{template.summary}</p>
      {previewRows && previewRows.length > 0 && previewColumns.length > 0 ? <TemplatePreviewTable rows={previewRows} columns={previewColumns} label={`${template.title} preview`} /> : null}
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-end gap-x-2 gap-y-2 border-t border-line-soft pt-3">
      {previewRows && previewRows.length > 0 ? <p className="mr-auto min-w-0 flex-1 text-meta leading-4 text-ink-3 max-sm:basis-full">{previewCaption(template, Math.min(previewRows.length, 3))}</p> : null}
      {columnsReady ? <Popover>
        <PopoverTrigger asChild><Button size="sm" variant="quiet" className="text-ink-2" aria-label={`Metric definitions for the ${template.title} board`}><Info size={13} />Definitions</Button></PopoverTrigger>
        <PopoverContent align="end" aria-label={`Metric definitions for the ${template.title} board`} className="w-80 bg-surface text-ink">
          <p className="text-meta leading-relaxed text-ink-3">{directionLegend(indexMetric ? [indexMetric, ...definitionMetrics] : definitionMetrics)}</p>
          {indexMetric ? <div className="mb-3 border-b border-line-soft pb-2.5 min-w-0">
            <p className="text-ui font-medium text-ink">{indexMetric.label}</p>
            <p className="mt-0.5 text-meta leading-relaxed text-ink-3">{indexMetric.definition}</p>
          </div> : null}
          {columnList.map(({ id, metric }) => <div key={id} className="min-w-0">
            <p className="text-ui font-medium text-ink">{metric?.label || id}</p>
            {metric?.definition ? <p className="mt-0.5 text-meta leading-relaxed text-ink-3">{metric.definition}</p> : null}
          </div>)}
        </PopoverContent>
      </Popover> : null}
      <Button size="sm" variant="quiet" className="shrink-0" aria-label={`Use the ${template.title} template`} onClick={onCreate}>Use template</Button>
    </div>
  </article>;
}

function AddPlayer({ board, onAdd }: { board: Board; onAdd: (player: PlayerHit) => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PlayerHit[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (query.trim().length < 2) return;
    let active = true;
    const timeout = setTimeout(() => { setLoading(true); void resolvePlayers(query, 6).then(rows => { if (active) { setHits(rows); setLoading(false); } }); }, 200);
    return () => { active = false; clearTimeout(timeout); };
  }, [query]);
  return <span className="flex items-center gap-2"><Popover><PopoverTrigger asChild><Button size="sm" disabled={board.rows.length >= 50}><Plus size={14} />Add player</Button></PopoverTrigger>
    <PopoverContent align="start" aria-label="Add a player" className="w-80 bg-surface text-ink">
      <TextField autoFocus aria-label="Find a player" placeholder="Jayson Tatum" value={query} onChange={event => { setQuery(event.target.value); setHits([]); setLoading(event.target.value.trim().length >= 2); }} />
      <div aria-live="polite" className="max-h-64 overflow-auto">{query.trim().length < 2 ? <p className="p-3 text-meta text-ink-3">Keep typing to search players.</p> : loading ? <p className="p-3 text-meta text-ink-3">Searching players…</p> : hits.length ? hits.map(hit => <Button key={hit.id} variant="quiet" className="w-full justify-start" disabled={board.rows.some(row => row.player_id === hit.id)} onClick={() => { onAdd(hit); setQuery(""); setHits([]); }}><span className="flex items-center gap-2"><PlayerHeadshot id={hit.id} name={hit.name} className="flex size-6" /><span>{hit.name}</span></span></Button>) : <p className="p-3 text-meta text-ink-3">No players match.</p>}</div>
    </PopoverContent>
  </Popover>{board.rows.length >= 40 ? <span className="text-meta tabular-nums text-ink-3">{board.rows.length >= 50 ? "Player limit reached" : `${50 - board.rows.length} player slots left`}</span> : null}</span>;
}

function MetricPicker({ metrics, board, onAdd }: { metrics: BoardMetric[]; board: Board; onAdd: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const filtered = metrics.filter(metric => `${metric.label} ${metric.definition}`.toLowerCase().includes(query.toLowerCase()));
  return <span className="flex items-center gap-2"><Dialog><DialogTrigger asChild><Button size="sm" disabled={board.columns.length >= 30}><Plus size={14} />Add metric</Button></DialogTrigger>
    <DialogContent className="max-w-lg p-6"><DialogDescription className="sr-only">Search and add metrics to this board.</DialogDescription><div className="flex items-start justify-between gap-4"><div><DialogTitle className="text-body font-bold">Choose a metric</DialogTitle></div><DialogClose asChild><Button size="icon" variant="quiet" aria-label="Close metric picker"><X size={16} /></Button></DialogClose></div>
      <TextField className="my-4" aria-label="Search metrics" placeholder="Search metrics…" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="max-h-[55vh] overflow-auto">{[...new Set(filtered.map(metric => metric.category))].map(category => <section key={category}><h3 className="sticky top-0 bg-surface py-3 text-meta text-ink-3">{category}</h3>{filtered.filter(metric => metric.category === category).map(metric => <div key={metric.id} className="flex items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="text-body font-bold">{metric.label}</p><p className="mt-1 text-meta leading-relaxed text-ink-3">{metric.definition}</p></div><Button size="sm" disabled={board.columns.some(column => column.metric_id === metric.id)} onClick={() => onAdd(metric.id)}>{board.columns.some(column => column.metric_id === metric.id) ? "Added" : "Add"}<span className="sr-only"> {metric.label}</span></Button></div>)}</section>)}{!filtered.length && <p role="status" className="py-6 text-body text-ink-3">No matching metrics.</p>}</div>
    </DialogContent>
  </Dialog>{board.columns.length >= 24 ? <span className="text-meta tabular-nums text-ink-3">{board.columns.length >= 30 ? "Metric limit reached" : `${30 - board.columns.length} metric slots left`}</span> : null}</span>;
}

function CustomBoardStrip({ emptyLibrary, creatingType, onCreateComparison, onCreateBlank }: { emptyLibrary: boolean; creatingType: ComparisonEntityType | null; onCreateComparison: (type: ComparisonEntityType) => void; onCreateBlank: () => void }) {
  return <section aria-labelledby="custom-board-heading" className="mb-8 border-y border-line-soft py-4">
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h2 id="custom-board-heading" className="font-head text-lg font-semibold tracking-tight text-ink">{emptyLibrary ? "No boards yet" : "Build your own board"}</h2>
      </div>
      <CustomBoardChooser creatingType={creatingType} onCreateComparison={onCreateComparison} onCreateBlank={onCreateBlank} />
    </div>
  </section>;
}

function TemplatesSection({ metrics, onCreate }: { metrics: BoardMetric[]; onCreate: (template: BoardTemplate) => void }) {
  return <section aria-labelledby="board-templates-heading" className="mb-2">
    <div className="mb-4">
      <h2 id="board-templates-heading" className="font-head text-lg font-semibold tracking-tight text-ink">Player templates</h2>
    </div>
    <div className="grid items-stretch gap-4 xl:grid-cols-2">{orderedBoardTemplates().map(template => <TemplateCard key={template.id} template={template} metrics={metrics} onCreate={() => onCreate(template)} />)}</div>
  </section>;
}

function boardReportId(boardId: string | null): string | null {
  if (!boardId) return null;
  try {
    return window.localStorage.getItem(`dime_board_report:${boardId}`);
  } catch {
    return null;
  }
}

function exportCsv(board: Board, metrics: BoardMetric[]) {
  if (!board) return;
  const url = URL.createObjectURL(new Blob([boardCsv(board, metrics)], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${board.title.replace(/[^a-z0-9-]/gi, "-")}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function BoardsPanel({ boardId, onOpen, onAsk }: { boardId: string | null; onOpen: (id: string | null) => void; onAsk: (prompt: string, context?: import("../lib/view-context").ViewContext) => void }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [metrics, setMetrics] = useState<BoardMetric[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [error, setError] = useState(""); const [staleValues, setStaleValues] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [retry, setRetry] = useState(0);
  const [sort, setSort] = useState<{ id: string; best: boolean } | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [exporting, setExporting] = useState(false);
  const [savedBoardCount, setSavedBoardCount] = useState<number | null>(null);
  const [comparisonBoardCount, setComparisonBoardCount] = useState<number | null>(null);
  const [comparisonListFailed, setComparisonListFailed] = useState(false);
  const [creatingComparison, setCreatingComparison] = useState<ComparisonEntityType | null>(null);
  const latest = useRef<Board | null>(null);
  const seedAbort = useRef<AbortController | null>(null);
  const commit = useCallback((next: Board) => { const saved = saveBoard(next, metrics); latest.current = saved; setBoard(saved); }, [metrics]);
  useEffect(() => { if (latest.current?.id !== boardId) { seedAbort.current?.abort(); setSeeding(false); setError(""); setStaleValues(false); } const next = boardId ? getBoard(boardId) : null; latest.current = next; setBoard(next); setTitleDraft(next?.title || ""); setSort(null); }, [boardId]);
  useEffect(() => { const ctrl = new AbortController(); setCatalogError(""); getBoardMetrics(ctrl.signal).then(setMetrics).catch((e) => { if (!ctrl.signal.aborted) setCatalogError(e instanceof Error ? e.message : "Metric catalog unavailable."); }); return () => ctrl.abort(); }, [catalogAttempt]);
  useEffect(() => () => seedAbort.current?.abort(), []);
  useEffect(() => {
    const update = () => setSavedBoardCount(listBoards().length);
    update();
    window.addEventListener("dime:boards", update); window.addEventListener("storage", update);
    return () => { window.removeEventListener("dime:boards", update); window.removeEventListener("storage", update); };
  }, []);
  useEffect(() => {
    if (boardId) return;
    let active = true;
    void listObjectsDetailed("comparison_board").then(({ objects, error: listError }) => {
      if (!active) return;
      setComparisonListFailed(!!listError); setComparisonBoardCount(listError ? null : objects.filter(object => !object.archived).length);
    });
    return () => { active = false; };
  }, [boardId]);
  useEffect(() => { if (latest.current && metrics.length) commit(latest.current); }, [metrics, boardId, commit]);
  const signature = board ? boardShape(board) : "";
  useEffect(() => {
    const current = latest.current;
    if (!current?.rows.length || !current.columns.length) { setBusy(false); return; }
    const ctrl = new AbortController(); setBusy(true); setError(""); setStaleValues(false);
    fillBoardCells(current.season, current.rows.map((r) => r.player_id), current.columns.map((c) => c.metric_id), ctrl.signal).then((data) => {
      if (ctrl.signal.aborted || !latest.current || boardShape(latest.current) !== boardShape(current)) return;
      const active = latest.current;
      commit({ ...active, cells: data.cells, rows: active.rows.map((r) => ({ ...r, name: data.players[r.player_id]?.name || r.name, team: data.players[r.player_id]?.team || "" })) });
    }).catch((e) => { if (!ctrl.signal.aborted) { setError(e instanceof Error ? e.message : "Could not fill this board."); setStaleValues(true); } }).finally(() => { if (!ctrl.signal.aborted) setBusy(false); });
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
    } catch (e) { if (!ctrl.signal.aborted && latest.current?.id === current.id) { setError(e instanceof Error ? e.message : "Could not populate this template."); setStaleValues(true); } }
    finally { if (!ctrl.signal.aborted) setSeeding(false); }
  }
  function create(template: BoardTemplate) { const next = saveBoard(newBoard(template), metrics); latest.current = next; setBoard(next); setError(""); onOpen(next.id); if (template.seed) void populate(next, template); }
  async function createComparisonWorkspace(entityType: ComparisonEntityType) {
    if (creatingComparison) return;
    const kind = comparisonTypes.find(entry => entry.type === entityType);
    setCreatingComparison(entityType); setError("");
    try {
      const minted = await createComparisonBoard(`Untitled ${kind?.noun || entityType} comparison`, emptyComparisonBoard(entityType));
      onOpen(comparisonBoardUrlSegment(minted.object_id));
    } catch {
      setError("Could not create the comparison board. Try again.");
    } finally {
      setCreatingComparison(null);
    }
  }
  const template = boardTemplates.find((t) => t.id === board?.template_id);
  const blankTemplate = boardTemplates.find((entry) => !entry.seed);
  function refresh() { if (board && !board.rows.length && template?.seed) void populate(board, template); else setRetry((n) => n + 1); }
  async function exportReport(pdf: boolean) {
    const current = latest.current;
    if (!current) return;
    setExporting(true); setError("");
    try {
      const { board: refreshed, failed } = await refreshBoardPins(current, sql => rerunSql(sql));
      if (refreshed !== current) commit(refreshed);
      if (failed.length) setError(`Could not refresh ${failed.join(", ")}; the export uses the pinned values.`);
      const report = buildBoardReport(refreshed, metrics);
      const base = current.title.replace(/[^a-z0-9-]/gi, "-");
      if (pdf) {
        const win = window.open("", "_blank");
        if (!win) { setError("The browser blocked the PDF window. Allow pop-ups for Dime, then export again."); return; }
        win.document.write(boardReportHtml(report)); win.document.close(); win.print();
      } else {
        const url = URL.createObjectURL(new Blob([boardReportMarkdown(report)], { type: "text/markdown;charset=utf-8;" }));
        const a = document.createElement("a"); a.href = url; a.download = `${base}-report.md`; a.click(); URL.revokeObjectURL(url);
      }
    } finally { setExporting(false); }
  }
  async function compileReport() {
    setStaleValues(false);
    const current = latest.current;
    if (!current) return;
    const sections: { kind: "pin"; object_id: string; note?: string; since?: string }[] = [];
    let skipped = 0;
    for (const pin of current.pins ?? []) {
      const artifact = pin.artifact as { kind?: string; team?: string; season?: string; title?: string };
      if (artifact.kind === "cap_scenario" && artifact.team && artifact.season) {
        const draftId = capDraftObjectFor(artifact.team, artifact.season);
        if (draftId) {
          sections.push({ kind: "pin", object_id: draftId, since: new Date().toISOString(), ...(artifact.title ? { note: artifact.title.slice(0, 280) } : {}) });
          continue;
        }
      }
      skipped += 1;
    }
    if (sections.length === 0) {
      setStaleValues(false); setError(skipped > 0
        ? "None of this board's pins can be linked to a live cap scenario. Open the scenario in the cap sheet, then compile again."
        : "This board has no pins yet. Save a scenario to the board before compiling a report.");
      return;
    }
    const minted = await mintReport(`${current.title} report`, { season: current.season, sections });
    if (!minted) {
      setStaleValues(false); setError("Could not create the report. The board is unchanged. Try again.");
      return;
    }
    try {
      window.localStorage.setItem(`dime_board_report:${current.id}`, minted.object_id);
    } catch {}
    window.location.href = `/compose?id=${encodeURIComponent(minted.object_id)}${skipped > 0 ? `&skipped=${skipped}` : ""}`;
  }
  const [share, setShare] = useState<{ phase: "idle" } | { phase: "minting" } | { phase: "minted"; link: string; copied: boolean; omittedPins: number; objectId: string; rotating?: boolean; rotated?: boolean } | { phase: "error" }>({ phase: "idle" });
  useEffect(() => { startBoardSync(); }, []);
  useEffect(() => { setShare({ phase: "idle" }); }, [boardId]);
  function mintBoardShare() {
    const current = latest.current;
    if (!current || share.phase === "minting") return;
    setShare({ phase: "minting" });
    boardShareToken(current)
      .then((result) => {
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
  const notice = catalogError || error;
  const workspaceLibraryReady = savedBoardCount !== null && (comparisonBoardCount !== null || comparisonListFailed);
  const showEmptyWorkspaceLibrary = workspaceLibraryReady && savedBoardCount === 0 && comparisonBoardCount === 0;
  const comparisonObjectId = boardId ? comparisonObjectIdFromSegment(boardId) : null;
  if (comparisonObjectId) return <ComparisonBoardEditor objectId={comparisonObjectId} onOpen={onOpen} />;
  if (!boardId) {
    const createBlank = () => { if (blankTemplate) create(blankTemplate); };
    const createComparison = (type: ComparisonEntityType) => void createComparisonWorkspace(type);
    return <div className="workspace-page workspace-page-compact">
      <header className="mb-6">
        <div className="min-w-0 max-w-2xl">
          <h1 className="ds-page-title font-head text-title font-bold">Boards</h1>
          <p className="mt-1 text-ui leading-6 text-ink-2">Compare production, cost and efficiency across players, lineups and trades.</p>
        </div>
      </header>
      {!workspaceLibraryReady ? <p role="status" className="mb-6 text-ui text-ink-3">Loading boards…</p> : !showEmptyWorkspaceLibrary ? <div className="flex flex-col [&>section:first-child]:mt-0 [&>section:first-child]:border-t-0 [&>section:first-child]:pt-0"><ComparisonBoardsIndex onOpen={onOpen} /><SavedBoards onOpen={onOpen} /></div> : null}
      {notice && <p role="alert" className="mb-5 text-body text-red">{notice}{catalogError ? <Button size="sm" className="ml-3" onClick={() => setCatalogAttempt(value => value + 1)}>Retry</Button> : null}</p>}
      <CustomBoardStrip emptyLibrary={workspaceLibraryReady && showEmptyWorkspaceLibrary} creatingType={creatingComparison} onCreateComparison={createComparison} onCreateBlank={createBlank} />
      <TemplatesSection metrics={metrics} onCreate={create} />
    </div>;
  }
  if (!board) return <div className="workspace-page"><PageHeader title="Board not found" description="This board may have been deleted, or saved in another browser." actions={<Button onClick={() => onOpen(null)}>All boards</Button>} /></div>;
  return <div className="workspace-page workspace-page-compact">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-3"><Button size="sm" variant="quiet" onClick={() => onOpen(null)}><ArrowLeft size={14} />All boards</Button>{!boardsArePersistent() && <SyncStatus state="session-only" />}</div>
    <header className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 flex-1 max-sm:w-full max-sm:flex-none">
        <input id="board-title" aria-label="Board title" value={titleDraft} maxLength={160} onChange={event => setTitleDraft(event.target.value)} onBlur={() => { const title = titleDraft.trim() || "Untitled board"; setTitleDraft(title); commit({ ...board, title }); }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} className="ds-page-title font-head text-title font-bold w-full max-w-3xl border-0 bg-transparent p-0 outline-none focus-visible:outline-2 focus-visible:outline-accent-ink" />
        <p className="mt-0.5 text-meta text-ink-3">{board.rows.length} player{board.rows.length === 1 ? "" : "s"} · {board.columns.length} metric{board.columns.length === 1 ? "" : "s"}</p>
      </div>
      <div className="flex items-center gap-2"><span className="text-meta text-ink-3">Season</span><SegmentedControl label="Board season" options={[...new Set([board.season, boardStatsSeason, "2024-25", "2023-24"])]} value={board.season} onChange={season => { seedAbort.current?.abort(); setSeeding(false); setError(""); commit({ ...board, season, cells: {} }); }} /></div>
    </header>
    {boardReportId(boardId) && (
      <p className="mb-3 text-meta text-ink-3">
        <a className="underline decoration-line underline-offset-2 hover:text-ink" href={`/compose?id=${encodeURIComponent(boardReportId(boardId) ?? "")}`}>Report draft</a>
        {" "}compiled from this board&apos;s pins.
      </p>
    )}
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-y border-line-soft py-1.5"><div className="flex flex-wrap gap-2"><AddPlayer board={board} onAdd={player => commit(addRow(board, { player_id: player.id, name: player.name, team: "" }))} /><MetricPicker metrics={metrics} board={board} onAdd={id => commit(addColumn(board, id))} /></div><div className="flex flex-wrap items-center gap-2"><AskAction onAsk={onAsk} label="Ask Dime to analyze the board" text={boardPrompt(board, metrics)} context={{ kind: "board", summary: `${board.title} · ${board.rows.length} players · ${board.columns.length} metrics`, entities: { title: board.title, season: board.season, players: board.rows.map((row) => ({ player_id: row.player_id, name: row.name })), metrics: board.columns.map((column) => column.metric_id) } }} /><OverflowMenu label="Board actions">{((board.rows.length > 0 && board.columns.length > 0) || (board.pins ?? []).some(pin => !!pin.ref)) && share.phase !== "minted" && <OverflowMenuItem onSelect={mintBoardShare} disabled={share.phase === "minting"}><Share2 size={13} />{share.phase === "minting" ? "Sharing…" : "Share"}</OverflowMenuItem>}<OverflowMenuItem onSelect={refresh} disabled={busy || seeding}><RefreshCw size={13} />Refresh</OverflowMenuItem><OverflowMenuItem onSelect={() => exportCsv(board, metrics)}><Download size={13} />Export CSV</OverflowMenuItem><OverflowMenuItem onSelect={() => void compileReport()}>Compile report</OverflowMenuItem><OverflowMenuItem onSelect={() => void exportReport(false)} disabled={exporting}>Report (.md)</OverflowMenuItem><OverflowMenuItem onSelect={() => void exportReport(true)} disabled={exporting}>Report (PDF)</OverflowMenuItem><OverflowMenuItem onSelect={() => onOpen(saveBoard(duplicateBoard(board)).id)}><Copy size={13} />Duplicate</OverflowMenuItem></OverflowMenu></div></div>
    {share.phase === "minted" && (
      <div className="mb-5 max-w-xl">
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
    {share.phase === "error" && <p role="alert" className="mb-5 text-body text-red">Could not create the share link. The board is unchanged. Try again.</p>}
    {notice && <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3"><p className="text-body text-red">{notice}{staleValues && board.rows.length > 0 && " Cached values have not been refreshed."}</p><Button size="sm" onClick={() => catalogError ? setCatalogAttempt(value => value + 1) : refresh()}>Retry</Button></div>}
    {(busy || seeding) && <p role="status" className="mb-4 text-meta text-ink-3">{seeding ? "Finding the starting player pool…" : "Filling in current stats…"}</p>}
    {board.rows.length && board.columns.length ? <BoardsTable board={board} metrics={metrics} loading={busy} sort={sort} onSort={metric => { const best = sort?.id === metric.id ? !sort.best : true; setSort({ id: metric.id, best }); commit(sortByColumn(board, metric, best)); }} onRemoveRow={id => commit(removeRow(board, id))} onRemoveColumn={id => commit(removeColumn(board, id))} onMoveRow={(from, to) => { setSort(null); commit(reorderRows(board, from, to)); }} onMoveColumn={(from, to) => commit(reorderColumns(board, from, to))} /> : <div className="border-b border-line-soft px-1 py-5"><h2 className="font-head text-body font-bold text-ink">{seeding ? "Building your starting pool" : !board.rows.length ? "Add players to start the board." : "Choose the metrics to compare."}</h2>{!seeding && !board.rows.length && template?.seed && <Button className="mt-3" onClick={() => void populate(board, template)}>Add template players</Button>}</div>}
    <BoardPins board={board} onCommit={commit} />
    
  </div>;
}
