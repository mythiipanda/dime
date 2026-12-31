import type { DimeArtifact } from "./dime-stream";
import { rowsCsv } from "./csv";
import type { Project } from "./analyst-projects";
import { getClientId } from "./api";
import { selectedProjectId } from "./project-selection";
import { toolDraftScope } from "./tool-draft-scope";

type MetricCategory = "Scoring" | "Efficiency" | "Playmaking" | "Rebounding" | "Defense" | "Impact" | "Contract";
export interface BoardMetric {
  id: string; label: string; category: MetricCategory;
  unit: "per_game" | "pct" | "rating" | "usd" | "count";
  table: string; column: string; higher_is_better: boolean; definition: string;
}
export interface BoardPresentation {
  label: string; unit: BoardMetric["unit"]; format: "currency" | "percent" | "integer" | "decimal";
}
export interface BoardColumn { metric_id: string; presentation?: BoardPresentation }
export function metricPresentation(metric: BoardMetric): BoardPresentation {
  return { label: metric.label, unit: metric.unit, format: metric.unit === "usd" ? "currency" : metric.unit === "pct" ? "percent" : metric.unit === "count" ? "integer" : "decimal" };
}
interface BoardCitation {
  table: string | null; column: string | null; season: string;
  sql: string | null; params: unknown[]; source: string | null; fetched_at: string | null;
  row_key: Record<string, unknown>; salary_vintage?: { season: string; fetched_at: string | null };
  identity_resolution?: Record<string, unknown>;
}
export interface BoardCell { value: number | null; reason?: string; citation: BoardCitation }
type BoardCells = Record<string, Record<string, BoardCell>>;
export interface BoardRow { player_id: number; name: string; team: string }
// Spread edits keep their originating project without exporting client IDs in board JSON.
const origin = Symbol("board project");
export interface Board {
  [origin]?: string;
  id: string; title: string; season: string; rows: BoardRow[]; columns: BoardColumn[];
  cells: BoardCells; created_at: string; updated_at: string; template_id?: string;
  pins?: BoardPin[];
}
export interface BoardPin {
  id: string; pinned_at: string; refreshed_at?: string;
  artifact: DimeArtifact;
  ref?: { run_id: string; thread: string; artifact_index: number };
}
export interface BoardFill {
  ok: boolean; cells: BoardCells; players: Record<string, { name: string | null; team: string | null }>;
}
export interface BoardSeed extends BoardFill { player_ids: number[] }
export interface BoardTemplate {
  id: string; title: string; summary: string; columns: string[];
  seed?: { metric_id: string; n: number; min_mpg?: number; min_gp?: number };
  cost_metric_id?: string;
}
export const boardStatsSeason = "2025-26";
export const boardTemplates: readonly BoardTemplate[] = [
  { id: "scoring-guards", title: "Scoring guards", summary: "Judge whether a high-volume guard is efficient enough to build an offense around.", seed: { metric_id: "ppg", n: 10, min_mpg: 20 }, columns: ["ppg", "ts_pct", "usg_pct", "ast_pct", "fg3_pct", "salary_2026_27"] },
  { id: "rim-protectors", title: "Rim protectors", summary: "Price out the league's best rim protection before committing cap space to a big.", seed: { metric_id: "bpg", n: 10, min_mpg: 15 }, columns: ["bpg", "reb_pct", "def_rating", "mpg", "salary_2026_27"] },
  { id: "playmakers", title: "Playmakers", summary: "Find creators who keep the ball moving without giving it away.", seed: { metric_id: "apg", n: 10, min_mpg: 20 }, columns: ["apg", "ast_pct", "ast_to", "tov_pct", "usg_pct"] },
  { id: "value-contracts", title: "Value contracts", summary: "Spot rotation players outproducing their pay before the rest of the league does.", seed: { metric_id: "pie", n: 10, min_mpg: 15 }, cost_metric_id: "salary_2026_27", columns: ["salary_2026_27", "net_rating", "pie", "gp", "mpg"] },
  { id: "blank", title: "Blank board", summary: "Choose the players and metrics that answer your roster question.", columns: [] },
];

const KEY = "dime_boards_v1";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string";
const nullableText = (value: unknown) => value === null || text(value);
const season = (value: unknown) => text(value) && /^\d{4}-\d{2}$/.test(value);
const date = (value: unknown) => text(value) && Number.isFinite(Date.parse(value));
export function validBoard(value: unknown): value is Board {
  if (!object(value) || !text(value.id) || !value.id || !text(value.title) || value.title.length > 160 || !season(value.season) || !date(value.created_at) || !date(value.updated_at) || (value.template_id !== undefined && !text(value.template_id))) return false;
  if (!Array.isArray(value.rows) || value.rows.length > 50 || !Array.isArray(value.columns) || value.columns.length > 30 || !object(value.cells)) return false;
  const rowIds = new Set<string>(), columnIds = new Set<string>();
  for (const row of value.rows) {
    if (!object(row) || !Number.isSafeInteger(row.player_id) || Number(row.player_id) <= 0 || !text(row.name) || !text(row.team) || rowIds.has(String(row.player_id))) return false;
    rowIds.add(String(row.player_id));
  }
  for (const col of value.columns) {
    if (!object(col) || !text(col.metric_id) || !col.metric_id || columnIds.has(col.metric_id)) return false;
    if (col.presentation !== undefined && (!object(col.presentation) || !text(col.presentation.label) || !["per_game", "pct", "rating", "usd", "count"].includes(String(col.presentation.unit)) || !["currency", "percent", "integer", "decimal"].includes(String(col.presentation.format)))) return false;
    columnIds.add(col.metric_id);
  }
  for (const [pid, cells] of Object.entries(value.cells)) {
    if (!rowIds.has(pid) || !object(cells)) return false;
    for (const [metric, cell] of Object.entries(cells)) {
      if (!columnIds.has(metric) || !object(cell) || !(cell.value === null || (typeof cell.value === "number" && Number.isFinite(cell.value))) || (cell.reason !== undefined && !text(cell.reason)) || !object(cell.citation)) return false;
      const c = cell.citation;
      if (!nullableText(c.table) || !nullableText(c.column) || !season(c.season) || !nullableText(c.sql) || !Array.isArray(c.params) || !nullableText(c.source) || !nullableText(c.fetched_at) || !object(c.row_key)) return false;
      if (c.salary_vintage !== undefined && (!object(c.salary_vintage) || !season(c.salary_vintage.season) || !nullableText(c.salary_vintage.fetched_at))) return false;
      if (c.identity_resolution !== undefined && !object(c.identity_resolution)) return false;
    }
  }
  if (value.pins !== undefined) {
    if (!Array.isArray(value.pins) || value.pins.length > 60) return false;
    const pinIds = new Set<string>();
    for (const pin of value.pins) {
      if (!object(pin) || !text(pin.id) || !pin.id || pinIds.has(pin.id) || !date(pin.pinned_at) ||
          (pin.refreshed_at !== undefined && !date(pin.refreshed_at)) ||
          !object(pin.artifact) || !text(pin.artifact.kind) || !text(pin.artifact.title)) return false;
      pinIds.add(pin.id);
    }
  }
  return true;
}

type BoardShadow = { data: string; disk: string | null };
const shadows = new WeakMap<Window, Map<string, BoardShadow>>();
const legacyHome = "dime_board_home_v1";
const legacy = new WeakMap<Window, { owner: string; project: string; groups: Map<string, Board[]> }>();
const storage = () => { try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; } };

export function boardScope(projectId = selectedProjectId()) {
  // An old bookmark may lack a project. Once assigned, never expose the
  // browser-wide document again, even while the project index is offline.
  if (!projectId && typeof window !== "undefined") {
    try {
      const home = legacy.get(window) ?? JSON.parse(storage()?.getItem(legacyHome) ?? "null");
      if (home?.project) projectId = home.project;
    } catch { return ":session:offline"; }
  }
  return toolDraftScope(projectId) ?? ":session:" + projectId;
}

export function boardIsCurrent(board: Board) {
  return board[origin] === undefined || board[origin] === boardScope();
}

function parseBoards(raw: string | null): Board[] {
  try {
    const parsed: unknown = JSON.parse(raw || "null");
    if (!object(parsed) || parsed.version !== 1 || !Array.isArray(parsed.boards)) return [];
    return parsed.boards.filter(validBoard).filter((board, i, all) => all.findIndex((b) => b.id === board.id) === i);
  } catch { return []; }
}

// The old browser-wide document stays untouched. Only use it until a project saves
// its own copy, including an intentionally empty one after deleting its last board.
export function registerBrowserBoards(projects: Project[]) {
  if (!projects.length) return;
  const store = storage();
  if (!store) return;
  try {
    const boards = parseBoards(store.getItem(KEY));
    if (!boards.length) return;
    const owner = getClientId();
    const saved = store.getItem(legacyHome);
    const home = JSON.parse(saved ?? "null") ?? legacy.get(window) ?? { owner, project: projects[0].id };
    if (home.owner !== owner) return;
    if (!saved) {
      try { store.setItem(legacyHome, JSON.stringify({ owner, project: home.project })); } catch {}
    }
    const groups = new Map<string, Board[]>();
    for (const board of boards) {
      const mapped = store.getItem("dime_board_object:" + board.id);
      const project = mapped && projects.find(item => item.member_object_ids.includes(mapped));
      const scope = boardScope(project ? project.id : home.project);
      const group = groups.get(scope) ?? [];
      group.push(board);
      groups.set(scope, group);
    }
    legacy.set(window, { owner, project: home.project, groups });
  } catch {}
}

export function isLegacyBoard(id: string, scope = boardScope()) {
  return typeof window !== "undefined" && !!legacy.get(window)?.groups.get(scope)?.some(board => board.id === id);
}

function read(scope = boardScope()): Board[] {
  if (typeof window === "undefined") return [];
  const shadow = shadows.get(window)?.get(scope);
  let raw: string | null = null;
  try { raw = storage()?.getItem(KEY + scope) ?? null; } catch {}
  if (shadow && raw === shadow.disk) raw = shadow.data;
  const boards = raw === null ? legacy.get(window)?.groups.get(scope) ?? [] : parseBoards(raw);
  return scope ? boards.map(board => ({ ...board, [origin]: scope })) : boards;
}

export type BoardChange = { saved: Board } | { deleted: string };
function write(boards: Board[], change?: BoardChange, scope = boardScope()) {
  const data = JSON.stringify({ version: 1, boards });
  const store = storage();
  const memory = shadows.get(window) ?? new Map<string, BoardShadow>();
  let disk: string | null = null;
  try {
    if (!store) throw new Error("Local storage unavailable");
    disk = store.getItem(KEY + scope);
    store.setItem(KEY + scope, data);
    memory.delete(scope);
  } catch {
    memory.set(scope, { data, disk });
    shadows.set(window, memory);
  }
  window.dispatchEvent(new window.CustomEvent<BoardChange>("dime:boards", { detail: change }));
}

export function boardsArePersistent(): boolean {
  return !!storage() && !shadows.get(window)?.has(boardScope());
}
export function listBoards(scope = boardScope()): Board[] { return read(scope).sort((a, b) => b.updated_at.localeCompare(a.updated_at)); }
export function getBoard(id: string, scope = boardScope()): Board | null { return read(scope).find((b) => b.id === id) || null; }
export function saveBoard(board: Board, metrics: BoardMetric[] = [], cacheOnly = false): Board {
  if (!boardIsCurrent(board)) throw new Error("This board belongs to a different project.");
  const columns = board.columns.map(column => { const metric = metrics.find(item => item.id === column.metric_id); return metric ? { ...column, presentation: metricPresentation(metric) } : column; });
  const saved = { ...board, columns, title: board.title.trim() || "Untitled board", updated_at: cacheOnly ? board.updated_at : new Date().toISOString() };
  if (!validBoard(saved)) throw new Error("This board could not be saved: invalid document.");
  write([saved, ...read().filter((b) => b.id !== saved.id)], cacheOnly ? undefined : { saved });
  return saved;
}
export function deleteBoard(id: string) {
  const boards = read();
  if (boards.some(board => board.id === id)) write(boards.filter(board => board.id !== id), { deleted: id });
}
export function newBoard(template: BoardTemplate = boardTemplates[4]): Board {
  const now = new Date().toISOString();
  const scope = boardScope();
  return { ...(scope ? { [origin]: scope } : {}), id: `board-${globalThis.crypto.randomUUID()}`, title: template.title, season: boardStatsSeason, rows: [], columns: template.columns.map((metric_id) => ({ metric_id })), cells: {}, created_at: now, updated_at: now, template_id: template.id };
}
export function duplicateBoard(board: Board): Board { const copy = newBoard(); return { ...board, id: copy.id, title: `${board.title.slice(0, 150)} · copy`, created_at: copy.created_at, updated_at: copy.updated_at }; }
export function addRow(board: Board, row: BoardRow): Board { return board.rows.length >= 50 || board.rows.some((r) => r.player_id === row.player_id) ? board : { ...board, rows: [...board.rows, row] }; }
export function removeRow(board: Board, id: number): Board { return { ...board, rows: board.rows.filter((r) => r.player_id !== id), cells: Object.fromEntries(Object.entries(board.cells).filter(([pid]) => pid !== String(id))) }; }
export function addColumn(board: Board, id: string): Board { return board.columns.length >= 30 || board.columns.some((c) => c.metric_id === id) ? board : { ...board, columns: [...board.columns, { metric_id: id }] }; }
export function removeColumn(board: Board, id: string): Board { return { ...board, columns: board.columns.filter((c) => c.metric_id !== id), cells: Object.fromEntries(Object.entries(board.cells).map(([pid, cells]) => [pid, Object.fromEntries(Object.entries(cells).filter(([key]) => key !== id))])) }; }
function move<T>(items: T[], from: number, to: number): T[] { if (from < 0 || to < 0 || from >= items.length || to >= items.length) return items; const copy = [...items]; copy.splice(to, 0, copy.splice(from, 1)[0]); return copy; }
export const reorderRows = (b: Board, from: number, to: number): Board => ({ ...b, rows: move(b.rows, from, to) });
export const reorderColumns = (b: Board, from: number, to: number): Board => ({ ...b, columns: move(b.columns, from, to) });
export function sortByColumn(board: Board, metric: BoardMetric, bestFirst = true): Board {
  return { ...board, rows: [...board.rows].sort((a, b) => {
    const av = board.cells[a.player_id]?.[metric.id]?.value, bv = board.cells[b.player_id]?.[metric.id]?.value;
    if (av == null) return bv == null ? 0 : 1;
    if (bv == null) return -1;
    return (av - bv) * (metric.higher_is_better === bestFirst ? -1 : 1);
  }) };
}
export function columnPercentiles(board: Board, metric: BoardMetric): Record<string, number> {
  const values = board.rows.map((r) => ({ id: r.player_id, value: board.cells[r.player_id]?.[metric.id]?.value })).filter((r): r is { id: number; value: number } => r.value != null);
  return Object.fromEntries(values.map(({ id, value }) => {
    const worse = values.filter((r) => metric.higher_is_better ? r.value < value : r.value > value).length;
    const ties = values.filter((r) => r.value === value).length;
    return [id, values.length === 1 ? .5 : (worse + (ties - 1) / 2) / (values.length - 1)];
  }));
}
export function boardCsv(board: Board, metrics: BoardMetric[]): string {
  const headers = ["Player", "Team", ...board.columns.flatMap((c) => [metrics.find((m) => m.id === c.metric_id)?.label || c.metric_id, `${c.metric_id} citation`])];
  const rows = board.rows.map((r) => [r.name, r.team, ...board.columns.flatMap((c) => { const cell = board.cells[r.player_id]?.[c.metric_id]; return [cell?.value ?? "", cell ? JSON.stringify({ ...cell.citation, ...(cell.reason ? { reason: cell.reason } : {}) }) : "Not filled"]; })]);
  return rowsCsv(headers, rows);
}
export function pinArtifact(board: Board, artifact: DimeArtifact, ref?: { run_id: string; thread: string; artifact_index: number }): Board {
  const pins = board.pins ?? [];
  if (pins.length >= 60) return board;
  return { ...board, pins: [...pins, { id: `pin-${globalThis.crypto.randomUUID()}`, pinned_at: new Date().toISOString(), artifact, ...(ref ? { ref } : {}) }] };
}
export function unpinArtifact(board: Board, pinId: string): Board {
  return { ...board, pins: (board.pins ?? []).filter(pin => pin.id !== pinId) };
}
export function updatePin(board: Board, pinId: string, artifact: DimeArtifact): Board {
  return { ...board, pins: (board.pins ?? []).map(pin => pin.id === pinId ? { ...pin, artifact, refreshed_at: new Date().toISOString() } : pin) };
}
export interface PinRequery { key: "header" | number; sql: string; row: number }
interface PinCardShape { provenance?: { sql?: string }; sourceRow?: number; metrics?: { column: string; label: string; value: number | null }[]; sections?: { sourceRow?: number; provenance?: { sql?: string }; metrics?: { column: string; label: string; value: number | null }[]; fields?: { column: string; label: string; value: string | null }[] }[] }
function pinCard(artifact: DimeArtifact): PinCardShape | null {
  const kind = (artifact as { kind: string }).kind;
  return kind === "player_card" || kind === "team_card" ? artifact as PinCardShape : null;
}
export function cardRequeries(artifact: DimeArtifact): PinRequery[] {
  const card = pinCard(artifact);
  if (!card) return [];
  const queries: PinRequery[] = [];
  if (typeof card.provenance?.sql === "string") queries.push({ key: "header", sql: card.provenance.sql, row: card.sourceRow ?? 0 });
  card.sections?.forEach((section, index) => {
    if (typeof section.provenance?.sql === "string") queries.push({ key: index, sql: section.provenance.sql, row: section.sourceRow ?? 0 });
  });
  return queries;
}
export function applyPinRerun(artifact: DimeArtifact, rows: Map<PinRequery["key"], Record<string, unknown> | undefined>): DimeArtifact {
  const card = pinCard(artifact);
  if (!card) return artifact;
  const pick = (key: PinRequery["key"], column: string): unknown => {
    const row = rows.get(key);
    return row && Object.hasOwn(row, column) ? row[column] : undefined;
  };
  const number = (key: PinRequery["key"], column: string): { value: number | null } | undefined => {
    const value = pick(key, column);
    return value === undefined ? undefined : value === null || (typeof value === "number" && Number.isFinite(value)) ? { value } : undefined;
  };
  const text = (key: PinRequery["key"], column: string): { value: string | null } | undefined => {
    const value = pick(key, column);
    return value === undefined ? undefined : value === null || typeof value === "string" ? { value } : undefined;
  };
  return { ...artifact,
    ...(card.metrics ? { metrics: card.metrics.map(metric => ({ ...metric, ...number("header", metric.column) })) } : {}),
    ...(card.sections ? { sections: card.sections.map((section, index) => ({
      ...section,
      ...(section.metrics ? { metrics: section.metrics.map(metric => ({ ...metric, ...number(index, metric.column) })) } : {}),
      ...(section.fields ? { fields: section.fields.map(item => ({ ...item, ...text(index, item.column) })) } : {}),
    })) } : {}),
  } as DimeArtifact;
}
export function boardPrompt(board: Board, metrics: BoardMetric[]): string {
  return `Analyze my board "${board.title}" for ${board.season}.\nPlayers: ${board.rows.map((r) => `${r.name} (${r.team || "team unknown"}, player ID ${r.player_id})`).join("; ") || "None selected"}.\nMetrics: ${board.columns.map((c) => metrics.find((m) => m.id === c.metric_id)?.label || c.metric_id).join(", ") || "None selected"}.\nCompare trade-offs and identify the most promising targets. Source numbers from the warehouse with citations; state when data is missing. Salary, if requested, is the 2026-27 vintage.`;
}
