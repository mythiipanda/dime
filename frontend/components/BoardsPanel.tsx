"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, Download, Plus, RefreshCw, Share2, X } from "lucide-react";
import { OverflowMenu, OverflowMenuItem } from "./ds/OverflowMenu";
import { resolvePlayers, rerunSql, type PlayerHit } from "../lib/api";
import { fillBoardCells, getBoardMetrics, seedBoardRows } from "../lib/boards-api";
import { boardShareToken, startBoardSync } from "../lib/board-objects";
import { playerHeadshotUrl } from "../lib/team-colors";
import { listObjectsDetailed, shareLink as objectShareLink, rotateObjectShare } from "../lib/objects-client";
import { MintedLink, copyToClipboard } from "./dime/MintedLink";
import { TeamDot } from "./dime/TeamDot";
import { AskAction } from "./dime/AskAction";
import { addColumn, addRow, boardCsv, boardPrompt, boardStatsSeason, boardTemplates, boardsArePersistent, duplicateBoard, getBoard, listBoards, newBoard, removeColumn, removeRow, reorderColumns, reorderRows, saveBoard, sortByColumn, metricPresentation, type Board, type BoardMetric, type BoardTemplate } from "../lib/boards";
import { capDraftObjectFor } from "../lib/cap-draft";
import { mintReport } from "../lib/report-client";
import { boardReportHtml, boardReportMarkdown, buildBoardReport, refreshBoardPins } from "../lib/board-report";
import { BoardsTable, formatBoardValue } from "./BoardsTable";
import { SavedBoards } from "./SavedBoards";
import BoardPins from "./BoardPins";
import { ComparisonBoardEditor, ComparisonBoardsIndex } from "./ComparisonBoards";
import { comparisonBoardUrlSegment, comparisonObjectIdFromSegment, createComparisonBoard, emptyComparisonBoard, type ComparisonEntityType } from "../lib/comparison-boards";
import { Button } from "./ds/Button";
import { DataBar } from "./ds/DataBar";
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
    <PopoverTrigger asChild><Button variant="primary" size="sm"><Plus size={14} />Create custom board</Button></PopoverTrigger>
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

function templatePoolParts(template: BoardTemplate, metrics: BoardMetric[]): string[] {
  const seed = template.seed;
  if (!seed) return [];
  const seedMetric = metrics.find(metric => metric.id === seed.metric_id);
  const seedLabel = seedMetric?.label || seed.metric_id;
  const seedPhrase = /^[A-Z0-9%]+$/.test(seedLabel) ? seedLabel : seedLabel.charAt(0).toLowerCase() + seedLabel.slice(1);
  const seedUnit = seedMetric?.unit === "per_game" && !/per game$/i.test(seedLabel) ? " per game" : "";
  return [`${statsSeasonLabel} stats`, `${seed.n} players by ${seedPhrase}${seedUnit}`, seed.min_mpg ? `${seed.min_mpg}+ MPG` : "", seed.min_gp ? `${seed.min_gp}+ games` : "", template.columns.includes("salary_2026_27") ? "2026–27 salary" : ""].filter(Boolean);
}

const compactPreviewLabels: Record<string, string> = {
  ts_pct: "TS%",
  reb_pct: "Reb%",
  ast_pct: "Ast%",
  salary_2026_27: "Salary",
};

function previewMetricLabel(metric: BoardMetric | undefined): string {
  return metric ? compactPreviewLabels[metric.id] ?? metric.label : "";
}

function metricTitle(metric: BoardMetric | undefined): string | undefined {
  if (!metric) return undefined;
  return metric.definition ? `${metric.label} — ${metric.definition}` : metric.label;
}

interface TemplatePreviewRow { id: number; name: string; team: string; value: number | null; contextValue?: number | null }
const templatePreviewCache = new Map<string, TemplatePreviewRow[]>();

function useTemplatePreview(template: BoardTemplate): TemplatePreviewRow[] | null {
  const [preview, setPreview] = useState<TemplatePreviewRow[] | null>(() => templatePreviewCache.get(template.id) ?? null);
  useEffect(() => {
    if (!template.seed || templatePreviewCache.has(template.id)) return;
    const metricId = template.seed.metric_id;
    const contextMetricId = template.columns.find(id => id !== metricId);
    const ctrl = new AbortController();
    seedBoardRows(boardStatsSeason, { ...template.seed, n: 3 }, ctrl.signal)
      .then(result => {
        const ids = result.player_ids.slice(0, 3);
        const rowsFor = (contextCells: Record<string, Record<string, { value: number | null }>> = {}) => ids.map(id => ({ id, name: result.players[id]?.name || `Player ${id}`, team: result.players[id]?.team || "", value: result.cells?.[id]?.[metricId]?.value ?? null, contextValue: contextMetricId ? contextCells[id]?.[contextMetricId]?.value ?? null : null }));
        const rows = rowsFor();
        setPreview(rows);
        if (!contextMetricId || !ids.length) {
          templatePreviewCache.set(template.id, rows);
          return;
        }
        void fillBoardCells(boardStatsSeason, ids, [contextMetricId], ctrl.signal).then(filled => {
          if (ctrl.signal.aborted) return;
          const withContext = rowsFor(filled.cells as Record<string, Record<string, { value: number | null }>>);
          templatePreviewCache.set(template.id, withContext);
          setPreview(withContext);
        }).catch(() => {});
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [template]);
  return preview;
}

function TemplateCard({ template, metrics, onCreate }: { template: BoardTemplate; metrics: BoardMetric[]; onCreate: () => void }) {
  const preview = useTemplatePreview(template);
  const seedMetric = template.seed ? metrics.find(metric => metric.id === template.seed?.metric_id) : undefined;
  const presentation = seedMetric ? metricPresentation(seedMetric) : undefined;
  const values = (preview ?? []).map(row => row.value).filter((value): value is number => value != null);
  const hi = values.length ? Math.max(...values) : 0;
  const lo = values.length ? Math.min(...values) : 0;
  const domain: readonly [number, number] = [Math.min(0, lo), hi];
  const scaleFormat = (value: number) => formatBoardValue(value, presentation);
  const displayKeys = (preview ?? []).map(row => row.value != null ? scaleFormat(row.value) : null);
  const discriminates = new Set(displayKeys.filter(Boolean)).size > 1;
  const ranks = displayKeys.map(key => key == null ? null : displayKeys.indexOf(key) + 1);
  const columnList = template.columns.map(id => ({ id, metric: metrics.find(metric => metric.id === id) }));
  const contextMetric = template.seed ? metrics.find(metric => metric.id === template.columns.find(id => id !== template.seed?.metric_id)) : undefined;
  const contextPresentation = contextMetric ? metricPresentation(contextMetric) : undefined;
  const pool = templatePoolParts(template, metrics);
  return <article aria-label={`${template.title} template`} className="@container flex min-h-40 w-full flex-col rounded-2xl border border-line-soft bg-surface px-5 py-4 text-left">
    <h3 className="font-head text-lg font-semibold tracking-tight text-ink">{template.title}</h3>
    <span className="mt-1.5 block text-ui leading-relaxed text-ink-2">{template.summary}</span>
    {pool.length ? <span className="mt-3 block text-meta text-ink-3">{pool.join(" · ")}</span> : null}
    {preview?.length ? <span className="mt-1.5 block border-t border-line-soft">
      <span className="hidden grid-cols-[1rem_2rem_minmax(8rem,1fr)_6rem_3rem_4.5rem] items-center gap-2 border-b border-line-soft pb-1 text-meta text-ink-3 @lg:grid">
        <span className="col-start-4 col-span-2 whitespace-nowrap text-right" title={metricTitle(seedMetric)}>{previewMetricLabel(seedMetric)}</span>
        <span className="col-start-6 whitespace-nowrap text-right" title={metricTitle(contextMetric)}>{previewMetricLabel(contextMetric)}</span>
      </span>
      {preview.map((row, index) => {
        const shot = playerHeadshotUrl(row.id);
        return <span key={row.id} className="grid grid-cols-[1rem_minmax(0,1fr)_2.5rem] items-center gap-2 border-b border-line-soft py-2 last:border-b-0 @lg:grid-cols-[1rem_2rem_minmax(8rem,1fr)_6rem_3rem_4.5rem]">
          <span className="col-start-1 w-4 shrink-0 text-meta tabular-nums text-ink-3">{ranks[index] ?? "–"}</span>
          <span className="col-start-2 hidden h-6 w-8 shrink-0 overflow-hidden rounded @lg:block">{shot ? <img src={shot} alt="" loading="lazy" width={32} height={24} className="h-full w-full object-cover object-top" onError={event => { (event.target as HTMLImageElement).style.display = "none"; }} /> : null}</span>
          <span className="col-start-2 flex min-w-0 items-baseline gap-1.5 @lg:col-start-3">
            <span className="truncate text-ui font-medium text-ink" title={row.name}>{row.name}</span>
            <span className="flex shrink-0 items-center gap-1 text-meta tabular-nums text-ink-3"><TeamDot team={row.team} className="size-1.5" />{row.team}</span>
          </span>
          {discriminates ? <DataBar value={row.value} domain={domain} size="dense" labelPosition="hidden" format={scaleFormat} className="col-start-4 hidden w-24 shrink-0 @lg:flex" trackClassName="min-w-0" barClassName="bg-ink-3" ariaLabel={seedMetric ? `${row.name} ${seedMetric.label}` : row.name} /> : null}
          <span className="col-start-3 whitespace-nowrap text-right text-ui font-semibold tabular-nums text-ink @lg:col-start-5">{row.value != null ? formatBoardValue(row.value, presentation) : "-"}</span>
          <span className="col-start-6 hidden whitespace-nowrap text-right text-ui tabular-nums text-ink-2 @lg:block">{row.contextValue != null ? formatBoardValue(row.contextValue, contextPresentation) : "-"}</span>
        </span>;
      })}
      {!discriminates && values.length ? <span className="block pt-2 text-meta text-ink-3">All {values.length} players tied at {scaleFormat(values[0])} — the order carries no information.</span> : null}
    </span> : null}
    <span className="mt-auto flex items-center justify-between gap-3 pt-3">
      {columnList.length ? <Popover>
        <PopoverTrigger asChild><Button size="xs" variant="quiet" aria-label={`Columns on the ${template.title} board`}>{columnList.length} columns</Button></PopoverTrigger>
        <PopoverContent align="start" aria-label={`Columns on the ${template.title} board`} className="w-80 bg-surface text-ink">
          {columnList.map(({ id, metric }) => <div key={id} className="min-w-0">
            <p className="text-ui font-medium text-ink">{metric?.label || id}</p>
            {metric?.definition ? <p className="mt-0.5 text-meta leading-relaxed text-ink-3">{metric.definition}</p> : null}
          </div>)}
        </PopoverContent>
      </Popover> : <span />}
      <Button size="sm" aria-label={`Create ${template.title} board`} onClick={onCreate}>Create board</Button>
    </span>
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
      <div aria-live="polite" className="max-h-64 overflow-auto">{query.trim().length < 2 ? <p className="p-3 text-meta text-ink-3">Keep typing to search players.</p> : loading ? <p className="p-3 text-meta text-ink-3">Searching players…</p> : hits.length ? hits.map(hit => { const shot = playerHeadshotUrl(hit.id); return <Button key={hit.id} variant="quiet" className="w-full justify-start" disabled={board.rows.some(row => row.player_id === hit.id)} onClick={() => { onAdd(hit); setQuery(""); setHits([]); }}><span className="flex items-center gap-2">{shot ? <img src={shot} alt="" loading="lazy" width={26} height={19} className="h-[19px] w-[26px] shrink-0 rounded object-cover object-top" onError={event => { (event.target as HTMLImageElement).style.display = "none"; }} /> : null}<span>{hit.name}</span></span></Button>; }) : <p className="p-3 text-meta text-ink-3">No players match.</p>}</div>
    </PopoverContent>
  </Popover>{board.rows.length >= 40 ? <span className="text-meta tabular-nums text-ink-3">{board.rows.length >= 50 ? "Player limit reached" : `${50 - board.rows.length} player slots left`}</span> : null}</span>;
}

function MetricPicker({ metrics, board, onAdd }: { metrics: BoardMetric[]; board: Board; onAdd: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const filtered = metrics.filter(metric => `${metric.label} ${metric.definition}`.toLowerCase().includes(query.toLowerCase()));
  return <span className="flex items-center gap-2"><Dialog><DialogTrigger asChild><Button size="sm" disabled={board.columns.length >= 30}><Plus size={14} />Add metric</Button></DialogTrigger>
    <DialogContent className="max-w-lg p-6"><div className="flex items-start justify-between gap-4"><div><DialogTitle className="text-body font-bold">Choose a metric</DialogTitle></div><DialogClose asChild><Button size="icon" variant="quiet" aria-label="Close metric picker"><X size={16} /></Button></DialogClose></div>
      <TextField className="my-4" aria-label="Search metrics" placeholder="Search metrics…" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="max-h-[55vh] overflow-auto">{[...new Set(filtered.map(metric => metric.category))].map(category => <section key={category}><h3 className="sticky top-0 bg-surface py-3 text-meta text-ink-3">{category}</h3>{filtered.filter(metric => metric.category === category).map(metric => <div key={metric.id} className="flex items-center gap-3 py-3"><div className="min-w-0 flex-1"><p className="text-body font-bold">{metric.label}</p><p className="mt-1 text-meta leading-relaxed text-ink-3">{metric.definition}</p></div><Button size="sm" disabled={board.columns.some(column => column.metric_id === metric.id)} onClick={() => onAdd(metric.id)}>{board.columns.some(column => column.metric_id === metric.id) ? "Added" : "Add"}<span className="sr-only"> {metric.label}</span></Button></div>)}</section>)}{!filtered.length && <p role="status" className="py-6 text-body text-ink-3">No matching metrics.</p>}</div>
    </DialogContent>
  </Dialog>{board.columns.length >= 24 ? <span className="text-meta tabular-nums text-ink-3">{board.columns.length >= 30 ? "Metric limit reached" : `${30 - board.columns.length} metric slots left`}</span> : null}</span>;
}

function TemplatesSection({ trailing, metrics, showStartBlank, onCreate, blankTemplate, creationChooser, headingHidden }: { trailing: boolean; metrics: BoardMetric[]; showStartBlank: boolean; onCreate: (template: BoardTemplate) => void; blankTemplate: BoardTemplate | undefined; creationChooser?: { creatingType: ComparisonEntityType | null; onCreateComparison: (type: ComparisonEntityType) => void; onCreateBlank: () => void }; headingHidden?: boolean }) {
  return <section aria-labelledby={headingHidden ? undefined : "board-templates-heading"} className={trailing ? "mt-10 mb-2 border-t border-line-soft pt-5" : "mb-2"}>
    {headingHidden ? null : <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h2 id="board-templates-heading" className="font-head text-xl font-semibold tracking-tight text-ink">{creationChooser ? "Create a board" : "Board templates"}</h2>
        {creationChooser ? <p className="mt-1 max-w-2xl text-ui leading-relaxed text-ink-3">Start from a template, or create a custom board for the players, lineups or trades you are weighing.</p> : null}
      </div>
      {creationChooser ? <CustomBoardChooser {...creationChooser} /> : showStartBlank && blankTemplate ? <Button size="sm" variant="quiet" onClick={() => onCreate(blankTemplate)}><Plus size={14} />Start blank</Button> : null}
    </div>}
    <div className="grid gap-3 xl:grid-cols-2">{boardTemplates.filter(template => template.seed).map(template => <TemplateCard key={template.id} template={template} metrics={metrics} onCreate={() => onCreate(template)} />)}</div>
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
      const result = await seedBoardRows(current.season, template.seed, ctrl.signal);
      if (ctrl.signal.aborted || latest.current?.id !== current.id || latest.current.season !== current.season) return;
      const active = latest.current;
      const seeded = result.player_ids.filter((id) => !active.rows.some((r) => r.player_id === id)).map((id) => ({ player_id: id, name: result.players[id]?.name || `Player ${id}`, team: result.players[id]?.team || "" }));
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
    return <div className="workspace-page workspace-page-compact flex min-h-[calc(100dvh-7rem)] flex-col">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="ds-page-title font-head">Boards</h1>
          {showEmptyWorkspaceLibrary ? <p className="mt-1 max-w-2xl text-meta text-ink-3">Start from a template, or create a custom board.</p> : null}
        </div>
        {showEmptyWorkspaceLibrary ? <CustomBoardChooser creatingType={creatingComparison} onCreateComparison={type => void createComparisonWorkspace(type)} onCreateBlank={() => { if (blankTemplate) create(blankTemplate); }} /> : null}
      </header>
      {workspaceLibraryReady ? showEmptyWorkspaceLibrary ? <TemplatesSection trailing={false} metrics={metrics} showStartBlank={false} onCreate={create} blankTemplate={blankTemplate} creationChooser={{ creatingType: creatingComparison, onCreateComparison: type => void createComparisonWorkspace(type), onCreateBlank: () => { if (blankTemplate) create(blankTemplate); } }} headingHidden /> : <>
        <div className="flex flex-col [&>section:first-child]:mt-0 [&>section:first-child]:border-t-0 [&>section:first-child]:pt-0"><ComparisonBoardsIndex onOpen={onOpen} /><SavedBoards onOpen={onOpen} /></div>
        <TemplatesSection trailing={true} metrics={metrics} showStartBlank={workspaceLibraryReady && !showEmptyWorkspaceLibrary && !!blankTemplate} onCreate={create} blankTemplate={blankTemplate} />
      </> : <TemplatesSection trailing={false} metrics={metrics} showStartBlank={workspaceLibraryReady && !showEmptyWorkspaceLibrary && !!blankTemplate} onCreate={create} blankTemplate={blankTemplate} />}
      {notice && <p role="alert" className="mt-5 text-body text-red">{notice}<Button size="sm" className="ml-3" onClick={() => setCatalogAttempt(value => value + 1)}>Retry</Button></p>}
    </div>;
  }
  if (!board) return <div className="workspace-page"><PageHeader title="Board not found" description="This board may have been deleted, or saved in another browser." actions={<Button onClick={() => onOpen(null)}>All boards</Button>} /></div>;
  return <div className="workspace-page workspace-page-compact">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-3"><Button size="sm" variant="quiet" onClick={() => onOpen(null)}><ArrowLeft size={14} />All boards</Button>{!boardsArePersistent() && <SyncStatus state="session-only" />}</div>
    <header className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 flex-1 max-sm:w-full max-sm:flex-none">
        <input id="board-title" aria-label="Board title" value={titleDraft} maxLength={160} onChange={event => setTitleDraft(event.target.value)} onBlur={() => { const title = titleDraft.trim() || "Untitled board"; setTitleDraft(title); commit({ ...board, title }); }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} className="ds-page-title font-head w-full max-w-3xl border-0 bg-transparent p-0 outline-none focus-visible:outline-2 focus-visible:outline-accent-ink" />
        <p className="mt-0.5 text-meta text-ink-3">{board.rows.length} players · {board.columns.length} metrics</p>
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
          note={`Share link created. Recipients see this board recomputed with current stats when they open it. Future edits appear on the same link.${share.omittedPins > 0 ? ` ${share.omittedPins} pinned artifact${share.omittedPins === 1 ? " is" : "s are"} not included — only artifacts pinned from a chat answer can be shared.` : ""}${share.rotated ? " The previous link was retired — only this link works now." : ""}`}
        />
      </div>
    )}
    {share.phase === "error" && <p role="alert" className="mb-5 text-body text-red">Could not create the share link. The board is unchanged. Try again.</p>}
    {notice && <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3"><p className="text-body text-red">{notice}{staleValues && board.rows.length > 0 && " Cached values have not been refreshed."}</p><Button size="sm" onClick={() => catalogError ? setCatalogAttempt(value => value + 1) : refresh()}>Retry</Button></div>}
    {(busy || seeding) && <p role="status" className="mb-4 text-meta text-ink-3">{seeding ? "Finding the starting player pool…" : "Filling in current stats…"}</p>}
    {board.rows.length && board.columns.length ? <BoardsTable board={board} metrics={metrics} loading={busy} sort={sort} onSort={metric => { const best = sort?.id === metric.id ? !sort.best : true; setSort({ id: metric.id, best }); commit(sortByColumn(board, metric, best)); }} onRemoveRow={id => commit(removeRow(board, id))} onRemoveColumn={id => commit(removeColumn(board, id))} onMoveRow={(from, to) => { setSort(null); commit(reorderRows(board, from, to)); }} onMoveColumn={(from, to) => commit(reorderColumns(board, from, to))} /> : <div className="border-y border-line px-4 py-12 text-center"><h2 className="font-head text-body font-bold text-ink">{seeding ? "Building your starting pool" : !board.rows.length ? "Add players to start the board." : "Choose the metrics to compare."}</h2>{!seeding && !board.rows.length && template?.seed && <Button className="mt-4" onClick={() => void populate(board, template)}>Add template players</Button>}</div>}
    <BoardPins board={board} onCommit={commit} />
    
  </div>;
}
