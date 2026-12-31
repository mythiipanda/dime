import { BACKEND, ModelsResponse } from "./chat";
import { selectedProjectId } from "./project-selection";
export function apiPath(p: string): string {
  return `/api${p}`;
}

export interface FreshRow {
  table: string;
  rows: number;
  last_fetch: string | null;
  data_through?: string | null;
}

const MODELS_CACHE_TTL_MS = 5 * 60 * 1000;
let modelsCache: { at: number; value: ModelsResponse; transport: typeof fetch } | null = null;
let modelsInFlight: Promise<ModelsResponse> | null = null;
let modelsInFlightTransport: typeof fetch | null = null;

export function getModels({ refresh = false } = {}): Promise<ModelsResponse> {
  if (refresh) modelsCache = null;
  if (modelsCache && modelsCache.transport === fetch && Date.now() - modelsCache.at < MODELS_CACHE_TTL_MS) return Promise.resolve(modelsCache.value);
  if (modelsInFlight && modelsInFlightTransport === fetch) return modelsInFlight;
  const transport = fetch;
  const request = (async (): Promise<ModelsResponse> => {
    const res = await transport(`${BACKEND}${apiPath("/models")}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`models failed: ${res.status}`);
    const value = (await res.json()) as ModelsResponse;
    modelsCache = { at: Date.now(), value, transport };
    return value;
  })();
  modelsInFlight = request;
  modelsInFlightTransport = transport;
  const release = () => { if (modelsInFlight === request) { modelsInFlight = null; modelsInFlightTransport = null; } };
  request.then(release, release);
  return request;
}

export interface SqlSource {
  table: string;
  id: string;
  revision: number;
  project_id: string;
  title: string;
  row_count: number;
  updated_at: string;
}

export interface SqlRerunRows {
  tables?: string[];
  sources?: SqlSource[];
  columns: string[];
  rows: Record<string, unknown>[];
  ms: number;
  capped: boolean;
  bytes_capped?: boolean;
  total_rows?: number;
  offset?: number;
  limit?: number;
  returned_rows?: number;
}

export class SqlExecutionError extends Error {
  constructor(message: string, readonly kind = "execution", readonly line?: number, readonly column?: number, readonly engineType?: string, readonly retryAfter?: number) { super(message); }
}

export async function rerunSql(sql: string, page?: { offset: number; limit: number }, signal?: AbortSignal): Promise<SqlRerunRows> {
  const res = await fetch(`${BACKEND}${apiPath("/sql/rerun")}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-dime-owner": getClientId() },
    body: JSON.stringify({ sql, ...(page ? { offset: page.offset, limit: page.limit } : {}) }),
    signal,
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    detail?: unknown;
    rows?: SqlRerunRows;
    error?: string;
    error_kind?: string;
    error_line?: number;
    error_column?: number;
    error_type?: string;
  };
  if (!res.ok || !data || data.ok === false) {
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after"));
      const delay = Number.isSafeInteger(wait) && wait > 0 ? wait : undefined;
      const when = delay ? `in ${delay} ${delay === 1 ? "second" : "seconds"}` : "shortly";
      throw new SqlExecutionError(`Query limit reached. Try again ${when}.`, "unavailable", undefined, undefined, undefined, delay);
    }
    const message = data?.error || (typeof data?.detail === "string" ? data.detail : `Query failed with status ${res.status}.`);
    throw new SqlExecutionError(message, data?.error_kind, data?.error_line, data?.error_column, data?.error_type);
  }
  return (data.rows ?? { columns: [], rows: [], ms: 0, capped: false }) as SqlRerunRows;
}

export interface WarehouseCatalogColumn {
  name: string;
  type?: string;
  unit?: string;
}

export interface WarehouseCatalogTable {
  name: string;
  row_count?: number;
  columns?: WarehouseCatalogColumn[];
  coverage?: { season_min?: string | null; season_max?: string | null };
}

export async function getWarehouseCatalog(): Promise<WarehouseCatalogTable[]> {
  const res = await fetch(`${BACKEND}${apiPath("/warehouse/tables")}`);
  if (!res.ok) throw new Error(`warehouse catalog failed: ${res.status}`);
  const data = await res.json() as { ok?: boolean; tables?: WarehouseCatalogTable[] };
  if (!data.ok || !Array.isArray(data.tables)) throw new Error("warehouse catalog unavailable");
  return data.tables;
}

interface StreamHandlers {
  onEvent: (type: string, data: unknown) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

export function getClientId(): string {
  if (typeof window === "undefined") return "";
  let id = window.localStorage.getItem("dime_client");
  if (!id) {
    id = (window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`).slice(0, 58);
    window.localStorage.setItem("dime_client", `anon:${id}`);
    return `anon:${id}`;
  }
  if (!id.includes(":")) {
    id = `anon:${id}`.slice(0, 64);
    window.localStorage.setItem("dime_client", id);
  }
  return id;
}

export async function loadAnswerSources(thread: string, run: string, signal?: AbortSignal) {
  try {
    const query = new URLSearchParams({ thread, client: getClientId(), scope: "answer" });
    const response = await fetch(`${BACKEND}/api/v2/runs/${encodeURIComponent(run)}/sources?${query}`, { signal });
    if (!response.ok) return;
    const artifact = await response.json();
    if (!Array.isArray(artifact?.sources)) return;
    const sources: { ref: string }[] = artifact.sources.filter((source: { ref?: unknown } | null) => typeof source?.ref === "string");
    return {
      run_id: run, sources, source_refs: sources.map(source => source.ref),
      ...(artifact.submission ? { submission: artifact.submission } : {}),
    };
  } catch {
    // The answer is still readable when the source request fails.
    return;
  }
}

async function withPiSources(payload: unknown, thread: string | null | undefined, signal: AbortSignal): Promise<unknown> {
  if (!thread || !payload || typeof payload !== "object" || !("carry" in payload)) return payload;
  const { carry } = payload;
  if (!carry || typeof carry !== "object" || !("run_id" in carry) || typeof carry.run_id !== "string" || !("source_refs" in carry)) return payload;
  const evidence = await loadAnswerSources(thread, carry.run_id, signal);
  return evidence ? { ...payload, carry: { ...carry, ...evidence } } : payload;
}

function parseSseFrame(frame: string): { type: string; payload: unknown } {
  const lines = frame.split("\n");
  const typeLine = lines.find(line => line.startsWith("event:"));
  const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trim());
  if (!typeLine || !data.length) throw new SyntaxError("Incomplete SSE frame");
  return { type: typeLine.slice(6).trim(), payload: JSON.parse(data.join("\n")) };
}

export async function cancelChatRun(run: string, thread: string, client = getClientId()): Promise<boolean> {
  try {
    const result = await fetch(`${BACKEND}/api/v2/runs/${encodeURIComponent(run)}/cancel`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client, thread }), keepalive: true, signal: AbortSignal.timeout(8000),
    });
    return result.ok && (await result.json()).ok === true;
  } catch {
    return false;
  }
}

// Leaving a tab disconnects the stream. Only an explicit Stop cancels the analyst’s work.
export class ChatRequest extends AbortController {
  onRunId?: (run: string) => void;
  private cancelRun?: () => Promise<boolean>;
  private pending?: Promise<boolean>;

  bind(response: Promise<Response>, client: string, thread: string) {
    this.cancelRun = async () => {
      const stream = await response;
      const run = stream.headers.get("x-dime-run-id");
      return stream.ok && !!run && cancelChatRun(run, thread, client);
    };
  }

  async stop() {
    if (this.cancelRun) {
      this.pending ??= this.cancelRun().catch(() => false);
      if (!await this.pending) {
        this.pending = undefined;
        return false;
      }
    }
    this.abort();
    return true;
  }

  disconnect() {
    if (this.pending) void this.pending.finally(() => this.abort());
    else this.abort();
  }
}

export async function postChatStream(
  q: string,
  model: string | null,
  handlers: StreamHandlers,
  request?: AbortSignal | ChatRequest,
  thread?: string | null,
  options?: { diagnostics?: boolean; context?: unknown },
): Promise<void> {
  const signal = request instanceof ChatRequest ? request.signal : request;
  const STALL_MS = 90_000;
  const FALLBACK_RUN_MS = 480_000;
  const SERVER_GRACE_MS = 15_000;
  let maxRunMs = FALLBACK_RUN_MS;
  const ctrl = new AbortController();
  const startedAt = Date.now();
  let lastByte = startedAt;
  type AbortCause = "idle" | "ceiling" | null;
  let cause: AbortCause = null;
  const watchdog = setInterval(() => {
    const now = Date.now();
    if (now - lastByte > STALL_MS) {
      cause = "idle";
      ctrl.abort();
    } else if (now - startedAt > maxRunMs) {
      cause = "ceiling";
      ctrl.abort();
    }
  }, 5_000);
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener("abort", () => ctrl.abort(), { once: true });
  }
  function timeoutError(): string {
    if (cause === "idle") {
      return "No response from the server for 90s. The backend may be down - try again in a moment.";
    }
    if (cause === "ceiling") {
      return "This run is taking longer than the live window, but it continues on the server - reload this thread in a few minutes to see the completed answer.";
    }
    return "Request cancelled.";
  }
  let res: Response;
  try {
    const client = getClientId();
    const response = fetch(`${BACKEND}/api/v2/chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        q,
        model,
        thread,
        client,
        project_id: thread ? selectedProjectId() : undefined,
        ...(options?.diagnostics ? { diagnostics: true } : null),
        ...(options?.context ? { context: options.context } : null),
      }),
      signal: ctrl.signal,
    });
    if (request instanceof ChatRequest && thread) request.bind(response, client, thread);
    res = await response;
  } catch (e) {
    clearInterval(watchdog);
    if (signal?.aborted) return;
    if (cause || (e as Error)?.name === "AbortError") {
      handlers.onError(timeoutError());
    } else {
      handlers.onError("Could not reach the Dime backend. Check your connection and try again.");
    }
    return;
  }
  const serverRunMs = Number(res.headers.get("x-dime-run-timeout-ms"));
  if (Number.isFinite(serverRunMs) && serverRunMs > 0) {
    maxRunMs = serverRunMs + SERVER_GRACE_MS;
  }
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok || !res.body || !contentType.includes("text/event-stream")) {
    clearInterval(watchdog);
    if (res.status === 429) {
      handlers.onError("Too many requests. Wait a minute and try again.");
    } else {
      handlers.onError(`Chat failed with status ${res.status}. Try again.`);
    }
    return;
  }
  if (request instanceof ChatRequest && request.onRunId) {
    const run = res.headers.get("x-dime-run-id");
    if (run) request.onRunId(run);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let terminal = false;
  try {
  for (;;) {
    let read: ReadableStreamReadResult<Uint8Array>;
    try {
      read = await reader.read();
    } catch (e) {
      clearInterval(watchdog);
      if (cause === "idle") {
        handlers.onError("No response from the server for 90s. The backend may be down - try again in a moment.");
      } else if (cause === "ceiling") {
        handlers.onError("This run is taking longer than the live window, but it continues on the server - reload this thread in a few minutes to see the completed answer.");
      } else if ((e as Error)?.name !== "AbortError") {
        handlers.onError("The live connection dropped before the run completed.");
      }
      return;
    }
    const { done, value } = read;
    if (done) break;
    lastByte = Date.now();
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = parts.pop() || "";
    for (const part of parts) {
      try {
        const frame = parseSseFrame(part);
        if (frame.type === "graph_end") terminal = true;
        if (frame.type === "final_answer") {
          handlers.onEvent(frame.type, await withPiSources(frame.payload, thread, ctrl.signal));
        } else {
          handlers.onEvent(frame.type, frame.payload);
        }
      } catch {
        continue;
      }
    }
  }
  } finally {
    clearInterval(watchdog);
  }
  if (!terminal) {
    handlers.onError(
      "The live connection ended before the run completed.",
    );
    return;
  }
  handlers.onDone();
}


export interface ThreadInfo {
  id: string;
  title: string;
  updated: string;
  turns: number;
  preview?: string;
  archived?: boolean;
  archived_at?: string;
  match?: {
    excerpt: string;
    excerpt_start?: number;
    excerpt_end?: number;
    turn: number;
    role?: "human" | "ai";
    occurrence?: number;
    offset?: number;
  };
}

export type ThreadArchiveScope = "exclude" | "only" | "all";

const THREADS_KEY = () => `dime_threads_${getClientId()}`;
const RUNS_KEY = (id: string) => `dime_runs_${getClientId()}_${id}`;
const MAX_CACHED_THREADS = 50;
const MAX_CACHED_RUNS = 40;

function lsGet(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function lsSet(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
  }
}

function threadInArchiveScope(thread: ThreadInfo, scope: ThreadArchiveScope): boolean {
  if (scope === "all") return true;
  return scope === "only" ? thread.archived === true : thread.archived !== true;
}

const ARCHIVES_KEY = () => `dime_thread_archives_${getClientId()}`;

export function loadThreadArchiveMap(): Record<string, string> {
  const v = lsGet(ARCHIVES_KEY());
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [id, stamp] of Object.entries(v as Record<string, unknown>)) {
    if (typeof stamp === "string") out[id] = stamp;
  }
  return out;
}

function saveThreadArchiveMap(map: Record<string, string>): void {
  lsSet(ARCHIVES_KEY(), map);
}

function withArchiveOverlay(rows: ThreadInfo[]): ThreadInfo[] {
  const map = loadThreadArchiveMap();
  return rows.map(row => {
    const stamp = map[row.id];
    if (stamp && row.archived !== true) return { ...row, archived: true, archived_at: row.archived_at || stamp };
    return row;
  });
}

function loadCachedThreads(scope: ThreadArchiveScope = "all"): ThreadInfo[] {
  const v = lsGet(THREADS_KEY());
  const rows = Array.isArray(v) ? (v as ThreadInfo[]) : [];
  return withArchiveOverlay(rows).filter(row => threadInArchiveScope(row, scope));
}

function saveThreads(list: ThreadInfo[]): void {
  const sorted = [...list].sort((a, b) =>
    String(b.updated).localeCompare(String(a.updated)),
  );
  lsSet(THREADS_KEY(), sorted.slice(0, MAX_CACHED_THREADS));
}

function mergeThreads(server: ThreadInfo[], scope: ThreadArchiveScope): ThreadInfo[] {
  const byId = new Map<string, ThreadInfo>();
  for (const t of loadCachedThreads()) byId.set(t.id, t);
  for (const t of server) byId.set(t.id, t);
  const merged = [...byId.values()];
  saveThreads(merged);
  return merged.filter(row => threadInArchiveScope(row, scope));
}

export function rememberCachedThread(thread: string, question: string): void {
  const cached = loadCachedThreads();
  const existing = cached.find(item => item.id === thread);
  const row: ThreadInfo = {
    id: thread,
    title: existing?.title || question.slice(0, 90),
    updated: new Date().toISOString(),
    turns: (existing?.turns ?? 0) + 2,
  };
  if (existing?.archived) {
    row.archived = true;
    if (existing.archived_at) row.archived_at = existing.archived_at;
  }
  saveThreads([row, ...cached.filter(item => item.id !== thread)]);
}

const RUN_DEDUPE_SKEW_MS = 10 * 60 * 1000;

function createdMs(v: unknown): number | null {
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : null;
}

function isSameTurn(a: RunInfo, b: RunInfo): boolean {
  if (a.id && b.id) return a.id === b.id;

  const ta = createdMs(a.created_at);
  const tb = createdMs(b.created_at);
  const withinSkew = ta === null || tb === null ? a.created_at === b.created_at : Math.abs(ta - tb) <= RUN_DEDUPE_SKEW_MS;
  if (a.id || b.id) {
    if (a.question !== b.question || !withinSkew) return false;
    return a.answer === b.answer || a.answer.startsWith(b.answer) || b.answer.startsWith(a.answer);
  }

  if (a.question !== b.question || a.answer !== b.answer) return false;
  return withinSkew;
}

function mergeRuns(thread: string, serverOldestFirst: RunInfo[]): RunInfo[] {
  const merged: RunInfo[] = [];
  const push = (r: RunInfo) => {
    const dupe = merged.findIndex((m) => isSameTurn(m, r));
    if (dupe === -1) {
      merged.push(r);
      return;
    }
    if (!merged[dupe].id && r.id) merged[dupe] = r;
  };
  for (const r of loadCachedRuns(thread)) push(r);
  for (const r of serverOldestFirst) push(r);
  merged.sort((a, b) =>
    String(a.created_at).localeCompare(String(b.created_at)),
  );
  const out = merged.slice(-MAX_CACHED_RUNS);
  lsSet(RUNS_KEY(thread), out);
  return out;
}

export function loadCachedRuns(thread: string): RunInfo[] {
  const v = lsGet(RUNS_KEY(thread));
  const runs = Array.isArray(v) ? (v as RunInfo[]) : [];

  if (runs.length > 1) {
    const first = runs[0]?.created_at;
    const last = runs[runs.length - 1]?.created_at;
    if (typeof first === "string" && typeof last === "string" && first > last) {
      return [...runs].reverse();
    }
  }
  return runs;
}

export function appendCachedRun(thread: string, run: RunInfo): void {
  const cached = loadCachedRuns(thread);
  const last = cached[cached.length - 1];
  if (last) {
    if (run.id && last.id === run.id) return;

    if (
      !run.id &&
      last.question === run.question &&
      last.answer === run.answer
    ) {
      return;
    }
  }
  cached.push(run);
  lsSet(RUNS_KEY(thread), cached.slice(-MAX_CACHED_RUNS));
}

type ThreadLoad = { rows: ThreadInfo[]; error: string | null; fromCache: boolean };

const threadsInFlight = new Map<ThreadArchiveScope, Promise<ThreadLoad>>();

function fetchThreads(scope: ThreadArchiveScope): Promise<ThreadLoad> {
  const pending = threadsInFlight.get(scope);
  if (pending) return pending;
  const request = (async (): Promise<ThreadLoad> => {
    try {
      const res = await fetch(`${BACKEND}${apiPath(`/threads?client=${encodeURIComponent(getClientId())}&archived=${scope}`)}`);
      if (!res.ok) throw new Error(`Could not load conversations (HTTP ${res.status}).`);
      const server = ((await res.json()).threads || []) as ThreadInfo[];
      return { rows: mergeThreads(server, scope), error: null, fromCache: false };
    } catch (error) {
      return { rows: loadCachedThreads(scope), error: error instanceof Error ? error.message : "Could not load conversations.", fromCache: true };
    }
  })();
  threadsInFlight.set(scope, request);
  const release = () => { threadsInFlight.delete(scope); };
  request.then(release, release);
  return request;
}

export function getThreads(options?: { archived?: ThreadArchiveScope }): Promise<ThreadInfo[]>;
export function getThreads(options: { withStatus: true; archived?: ThreadArchiveScope }): Promise<ThreadLoad>;
export async function getThreads(options?: { withStatus?: boolean; archived?: ThreadArchiveScope }): Promise<ThreadInfo[] | ThreadLoad> {
  const scope = options?.archived ?? "exclude";
  const result = await fetchThreads(scope);
  return options?.withStatus ? result : result.rows;
}

export function excerptWidthForViewports(): number {
  if (typeof window === "undefined") return 120;
  return window.innerWidth < 760 ? 48 : 120;
}

export async function searchThreads(query: string, archived: ThreadArchiveScope = "exclude", width: number = 120): Promise<ThreadInfo[] | null> {
  const phrase = query.trim().slice(0, 120);
  if (!phrase) return null;
  try {
    const res = await fetch(`${BACKEND}${apiPath(`/threads?client=${encodeURIComponent(getClientId())}&query=${encodeURIComponent(phrase)}&archived=${archived}&width=${Math.round(width)}`)}`);
    if (!res.ok) return null;
    return (((await res.json()).threads || []) as ThreadInfo[]);
  } catch {
    return null;
  }
}

function responseError(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "detail" in data) {
    const detail = (data as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  if (data && typeof data === "object" && "error" in data) {
    const error = (data as { error?: unknown }).error;
    if (typeof error === "string" && error.trim()) return error;
  }
  return fallback;
}

export async function renameThread(thread: string, title: string): Promise<ThreadInfo> {
  const res = await fetch(`${BACKEND}${apiPath(`/threads/${encodeURIComponent(thread)}`)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client: getClientId(), title }),
  });
  const data = await res.json().catch(() => null) as { ok?: boolean; thread?: ThreadInfo; title?: string } | null;
  if (!res.ok || data?.ok === false) throw new Error(responseError(data, `Could not rename conversation (HTTP ${res.status}).`));
  const normalized = typeof data?.title === "string" && data.title.trim() ? data.title : title.trim();
  const cached = loadCachedThreads();
  const existing = cached.find(item => item.id === thread);
  const server = data?.thread && typeof data.thread.id === "string"
    ? { ...data.thread, title: data.thread.title || normalized }
    : { id: thread, title: normalized, updated: existing?.updated ?? new Date().toISOString(), turns: existing?.turns ?? 0 };
  if (existing) saveThreads(cached.map(item => item.id === thread ? { ...item, ...server, title: server.title, updated: item.updated, turns: server.turns || item.turns } : item));
  else saveThreads([server, ...cached]);
  return server;
}
export async function listArchivedThreads(): Promise<ThreadInfo[] | null> {
  try {
    const res = await fetch(`${BACKEND}${apiPath(`/threads?client=${encodeURIComponent(getClientId())}&archived=only`)}`);
    if (!res.ok) return null;
    return (((await res.json()).threads || []) as ThreadInfo[]);
  } catch {
    return null;
  }
}

function writeCachedThreadArchive(thread: string, archived: boolean, archivedAt: string, server?: ThreadInfo): void {
  const cached = loadCachedThreads();
  const existing = cached.find(item => item.id === thread);
  const fallback: ThreadInfo = { id: thread, title: "", updated: new Date().toISOString(), turns: 0 };
  const base: ThreadInfo = existing ?? server ?? fallback;
  const row: ThreadInfo = { ...base, ...(server ?? {}), archived, archived_at: archived ? archivedAt : undefined };
  if (!archived) {
    delete row.archived;
    delete row.archived_at;
  }
  saveThreads([row, ...cached.filter(item => item.id !== thread)]);
}

export async function setThreadArchived(thread: string, archived: boolean): Promise<{ ok: boolean; archived?: boolean; archived_at?: string; error?: string }> {
  try {
    const res = await fetch(`${BACKEND}${apiPath(`/threads/${encodeURIComponent(thread)}/archive`)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client: getClientId(), archived }),
    });
    const body = await res.json().catch(() => null) as { ok?: boolean; archived?: boolean; archived_at?: string; error?: string; thread?: ThreadInfo } | null;
    if (!res.ok) return { ok: false, error: body?.error || `Could not update the archive state (HTTP ${res.status}).` };
    const stamp = body?.archived_at ?? (archived ? new Date().toISOString() : "");
    const map = loadThreadArchiveMap();
    if (archived) map[thread] = stamp;
    else delete map[thread];
    saveThreadArchiveMap(map);
    writeCachedThreadArchive(thread, archived, stamp, body?.thread && typeof body.thread.id === "string" ? body.thread : undefined);
    return { ok: true, archived: body?.archived ?? archived, archived_at: body?.archived_at };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not update the archive state." };
  }
}

export async function getThreadMeta(thread: string): Promise<ThreadInfo | null> {
  try {
    const res = await fetch(`${BACKEND}${apiPath(`/threads/${encodeURIComponent(thread)}?client=${encodeURIComponent(getClientId())}`)}`);
    if (!res.ok) return null;
    const data = await res.json().catch(() => null) as { thread?: ThreadInfo } | null;
    if (!data?.thread || typeof data.thread.id !== "string") return null;
    return data.thread;
  } catch {
    return null;
  }
}
export interface RunInfo {
  id?: string;
  question: string;
  answer: string;
  tables: unknown[];
  suggestions: string[];
  created_at: string;
  duration_ms?: number;
  reasoning?: string;
}

export interface ThreadRunStatus {
  pending?: { id: string; stoppable: boolean }[];
  runs: RunInfo[];
  serverReachable: boolean;
}

export async function getThreadRunStatus(thread: string): Promise<ThreadRunStatus> {
  try {
    const res = await fetch(
      `${BACKEND}${apiPath(`/threads/${thread}/runs?client=${encodeURIComponent(getClientId())}`)}`,
    );
    if (!res.ok) return { runs: loadCachedRuns(thread), serverReachable: false };
    const result = await res.json();
    if (!Array.isArray(result.runs) || result.ok === false) return { runs: loadCachedRuns(thread), serverReachable: false };
    const runs = mergeRuns(thread, [...result.runs].reverse());
    return { runs, serverReachable: true, pending: Array.isArray(result.pending_runs) ? result.pending_runs : undefined };
  } catch {
    return { runs: loadCachedRuns(thread), serverReachable: false };
  }
}

export async function getRuns(thread: string): Promise<RunInfo[]> {
  return (await getThreadRunStatus(thread)).runs;
}

export interface PlayerHit {
  id: number;
  name: string;
}


export async function resolvePlayers(q: string, limit = 4): Promise<PlayerHit[]> {
  try {
    const res = await fetch(`${BACKEND}${apiPath(`/resolve?q=${encodeURIComponent(q)}`)}`);
    const data = (await res.json()) as unknown;
    if (typeof data !== "object" || data === null || !("rows" in data)) return [];
    const players = (data as { rows: { players?: { id: number; full_name: string }[] } }).rows.players;
    return (players || []).slice(0, limit).map((v) => ({ id: v.id, name: v.full_name }));
  } catch {
    return [];
  }
}

interface ResolvePlayerRow {
  id: number;
  full_name: string;
}

interface ResolveTeamRow {
  id: number;
  full_name: string;
  abbreviation?: string | null;
}

interface ResolveHits {
  players: ResolvePlayerRow[];
  teams: ResolveTeamRow[];
}

export interface TeamHit {
  id: number;
  name: string;
  abbreviation: string;
}

export async function resolveEntities(q: string, limit = 4): Promise<{ players: PlayerHit[]; teams: TeamHit[] }> {
  const res = await fetch(`${BACKEND}${apiPath(`/resolve?q=${encodeURIComponent(q)}`)}`);
  if (!res.ok) throw new Error(`entity search failed (${res.status})`);
  const data = (await res.json()) as unknown;
  if (typeof data !== "object" || data === null || !("rows" in data)) return { players: [], teams: [] };
  const rows = (data as { rows?: Partial<ResolveHits> }).rows;
  return {
    players: (rows?.players || []).slice(0, limit).map((v) => ({ id: v.id, name: v.full_name })),
    teams: (rows?.teams || []).slice(0, limit).map((v) => ({ id: v.id, name: v.full_name, abbreviation: v.abbreviation || v.full_name })),
  };
}
