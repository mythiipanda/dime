import { appendCachedRun, getClientId, getRuns, rememberCachedThread, type RunInfo } from "./api";
import { BACKEND } from "./chat";
import { DimeStream, type StreamSnapshot } from "./dime-stream";
import { projectSourceLabel } from "./evidence";
import { toolLabelFor } from "./stream/labels";
import { splitViewContext } from "./view-context";
import { answerContentEmpty, cleanseAnswerText } from "./stream/sanitize";

type PersistedRun = RunInfo & { snapshot?: StreamSnapshot };
type SupersededTurn = { question: string; occurrence: number };

const modelKey = (thread: string) => `dime_chat_model_${getClientId()}_${thread}`;

export function chatModel(thread: string) {
  try {
    return window.localStorage.getItem(modelKey(thread)) || null;
  } catch {
    return null;
  }
}

export function rememberChatModel(thread: string, model: string) {
  try {
    window.localStorage.setItem(modelKey(thread), model);
  } catch {
    // The current session can still use the selection when storage is full.
  }
}

const SUPERSEDED_KEY = (thread: string) => `dime_superseded_${getClientId()}_${thread}`;

function loadSupersededTurns(thread: string): SupersededTurn[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SUPERSEDED_KEY(thread));
    const rows = raw ? JSON.parse(raw) : [];
    return Array.isArray(rows) ? rows.filter((row): row is SupersededTurn => typeof row?.question === "string" && Number.isInteger(row?.occurrence)) : [];
  } catch {
    return [];
  }
}

export function markChatTurnSuperseded(thread: string, question: string, occurrence: number): void {
  if (typeof window === "undefined" || occurrence < 1) return;
  const rows = loadSupersededTurns(thread);
  if (!rows.some(row => row.question === question && row.occurrence === occurrence)) rows.push({ question, occurrence });
  try {
    window.localStorage.setItem(SUPERSEDED_KEY(thread), JSON.stringify(rows.slice(-80)));
  } catch {
  }
}

export interface PendingChatRun {
  runId?: string;
  question: string;
  startedAt: string;
}

const PENDING_RUN_KEY = (thread: string) => `dime_pending_run_${getClientId()}_${thread}`;
const SERVER_QUESTION_CHARS = 2000;
const PENDING_RUN_START_SKEW_MS = 30_000;
const IN_FLIGHT_WINDOW_MS = 12 * 60 * 1000;

export function savePendingChatRun(thread: string, question: string): PendingChatRun {
  const pending = { question, startedAt: new Date().toISOString() };
  storePendingChatRun(thread, pending);
  return pending;
}

export function attachChatRunId(thread: string, pending: PendingChatRun, runId: string) {
  const current = loadPendingChatRun(thread);
  if (current?.startedAt !== pending.startedAt || current.question !== pending.question) return;
  storePendingChatRun(thread, { ...pending, runId });
}

function storePendingChatRun(thread: string, pending: PendingChatRun) {
  try {
    localStorage.setItem(PENDING_RUN_KEY(thread), JSON.stringify(pending));
  } catch {
  }
}

export function loadPendingChatRun(thread: string): PendingChatRun | null {
  try {
    const raw = localStorage.getItem(PENDING_RUN_KEY(thread));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<PendingChatRun>;
    if (typeof value.question !== "string" || !value.question || typeof value.startedAt !== "string" || !Date.parse(value.startedAt)) return null;
    const pending: PendingChatRun = { question: value.question, startedAt: value.startedAt };
    if (typeof value.runId === "string" && value.runId) pending.runId = value.runId;
    if (pendingRunExpired(pending)) {
      localStorage.removeItem(PENDING_RUN_KEY(thread));
      return null;
    }
    return pending;
  } catch {
    return null;
  }
}

export function listPendingThreads(): string[] {
  if (typeof window === "undefined") return [];
  const prefix = PENDING_RUN_KEY("");
  const out: string[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(prefix)) continue;
      const thread = key.slice(prefix.length);
      if (thread && loadPendingChatRun(thread)) out.push(thread);
    }
  } catch {
  }
  return out;
}

export function clearPendingChatRun(thread: string, question?: string, runId?: string): void {
  try {
    if (question) {
      const existing = loadPendingChatRun(thread);
      if (existing && (existing.question !== question || (runId && existing.runId !== runId))) return;
    }
    localStorage.removeItem(PENDING_RUN_KEY(thread));
  } catch {
  }
}

export function pendingRunExpired(pending: PendingChatRun, now = Date.now()): boolean {
  const started = Date.parse(pending.startedAt);
  return !Number.isFinite(started) || now - started >= IN_FLIGHT_WINDOW_MS || started - now > IN_FLIGHT_WINDOW_MS;
}

function serverQuestionMatches(serverQuestion: string, clientQuestion: string): boolean {
  const serverTruncation = clientQuestion.slice(0, SERVER_QUESTION_CHARS);
  const split = splitViewContext(clientQuestion);
  const contextFallback = !!split.context && split.text.length >= 12 && (serverQuestion.endsWith(split.text) || serverQuestion.startsWith(split.text));
  return serverQuestion === clientQuestion || serverQuestion === serverTruncation || contextFallback;
}

export function pendingRunCompleted(run: RunInfo, pending: PendingChatRun): boolean {
  if (!run.id) return false;
  if (pending.runId) return run.id === pending.runId;
  if (!serverQuestionMatches(run.question, pending.question)) return false;
  const created = Date.parse(run.created_at);
  const started = Date.parse(pending.startedAt);
  if (!Number.isFinite(created) || !Number.isFinite(started)) return true;
  return created >= started - PENDING_RUN_START_SKEW_MS;
}

export function cacheChatRun(thread: string, question: string, snapshot: StreamSnapshot, id = snapshot.carry?.runId): void {
  const run: PersistedRun = {
    id,
    question, answer: snapshot.text, tables: [], suggestions: snapshot.suggestions,
    created_at: new Date().toISOString(), snapshot,
  };
  appendCachedRun(thread, run);
  rememberCachedThread(thread, splitViewContext(question).text);
}


function retryableSnapshot(snapshot: StreamSnapshot): boolean {
  if (snapshot.failed) return true;
  const cleansed = cleanseAnswerText(snapshot.text ?? "");
  const omitted = snapshot.carry?.submission?.omitted ?? [];
  const artifacts = [...(snapshot.artifacts ?? []), ...cleansed.artifacts];
  const emptyContent = answerContentEmpty(cleansed.text, snapshot.carry, artifacts);
  return cleansed.noiseSuppressed || omitted.length > 0 || emptyContent;
}

export function reconcileRetryRuns<T extends { question: string; snapshot: StreamSnapshot }>(runs: T[]): T[] {
  return runs.filter((run, index) => {
    const next = runs[index + 1];
    if (!next) return true;
    if (!retryableSnapshot(run.snapshot)) return true;
    return !serverQuestionMatches(next.question, run.question);
  });
}

export async function loadChatRuns(thread: string): Promise<{ question: string; snapshot: StreamSnapshot; inFlight?: boolean; superseded?: boolean }[]> {
  const runs = await getRuns(thread);
  const marks = loadSupersededTurns(thread);
  const hydrated = await Promise.all(runs.map(async (run: PersistedRun) => {
    if (run.snapshot) {
      const snapshot = run.snapshot;
      for (const source of snapshot.carry?.sources ?? []) {
        source.label = projectSourceLabel(source) || source.label;
      }
      for (const tool of snapshot.tools ?? []) {
        if (tool.label === toolLabelFor("tool", tool.status)) tool.label = toolLabelFor(tool.name, tool.status);
      }
      return { question: run.question, snapshot, ...(runIsInFlight(run) ? { inFlight: true } : {}) };
    }
    let carry: unknown;
    if (run.id) {
      try {
        const url = new URL(`${BACKEND}/api/v2/runs/${encodeURIComponent(run.id)}/sources`, window.location.origin);
        url.searchParams.set("client", getClientId());
        url.searchParams.set("thread", thread);
        const response = await fetch(url);
        if (response.ok) {
          const source = await response.json();
          carry = { run_id: run.id, source_refs: source.source_refs ?? source.sources?.map((item: { ref: string }) => item.ref), sources: source.sources, submission: source.submission };
        }
      } catch {  }
    }
    const stream = new DimeStream();
    if (run.reasoning) stream.handle("reasoning", { text: run.reasoning });
    stream.handle("custom_data", { tables: run.tables });
    stream.handle("final_answer", { text: run.answer, tables: run.tables, suggestions: run.suggestions, carry });
    stream.handle("suggestions", { items: run.suggestions });
    stream.finish();
    const snap = stream.snapshot();
    if (typeof run.duration_ms === "number" && run.duration_ms > 0) snap.durationMs = run.duration_ms;
    return { question: run.question, snapshot: snap };
  }));
  const occurrences = new Map<string, number>();
  return reconcileRetryRuns(hydrated).map(run => {
    const occurrence = (occurrences.get(run.question) ?? 0) + 1;
    occurrences.set(run.question, occurrence);
    return { ...run, superseded: marks.some(mark => mark.question === run.question && mark.occurrence === occurrence) };
  });
}

export function runIsInFlight(run: { created_at: string; answer: string; snapshot?: StreamSnapshot }): boolean {
  if (!run.snapshot) return false;
  if (!["interrupted", "timeout"].includes(run.snapshot.failed?.kind ?? "")) return false;
  const age = Date.now() - new Date(run.created_at).getTime();
  return age >= 0 && age < IN_FLIGHT_WINDOW_MS;
}
