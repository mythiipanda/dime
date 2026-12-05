import { appendCachedRun, getClientId, getRuns, rememberCachedThread, type RunInfo } from "./api";
import { BACKEND } from "./chat";
import { DimeStream, type StreamSnapshot } from "./dime-stream";
import { splitViewContext } from "./view-context";

type PersistedRun = RunInfo & { snapshot?: StreamSnapshot };
type SupersededTurn = { question: string; occurrence: number };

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

export function cacheChatRun(thread: string, question: string, snapshot: StreamSnapshot): void {
  const run: PersistedRun = {
    id: snapshot.carry?.runId,
    question, answer: snapshot.text, tables: [], suggestions: snapshot.suggestions,
    created_at: new Date().toISOString(), snapshot,
  };
  appendCachedRun(thread, run);
  rememberCachedThread(thread, splitViewContext(question).text);
}


export function reconcileRetryRuns<T extends { question: string; snapshot: StreamSnapshot }>(runs: T[]): T[] {
  return runs.filter((run, index) => {
    const next = runs[index + 1];
    if (!next) return true;
    if (!run.snapshot.failed) return true;
    return next.question !== run.question;
  });
}

export async function loadChatRuns(thread: string): Promise<{ question: string; snapshot: StreamSnapshot; inFlight?: boolean; superseded?: boolean }[]> {
  const runs = await getRuns(thread);
  const marks = loadSupersededTurns(thread);
  const hydrated = await Promise.all(runs.map(async (run: PersistedRun) => {
    if (run.snapshot) return { question: run.question, snapshot: run.snapshot, ...(runIsInFlight(run) ? { inFlight: true } : {}) };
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

const IN_FLIGHT_WINDOW_MS = 12 * 60 * 1000;

export function runIsInFlight(run: { created_at: string; answer: string; snapshot?: StreamSnapshot }): boolean {
  if (!run.snapshot) return false;
  if (run.snapshot.failed?.kind !== "interrupted") return false;
  const age = Date.now() - new Date(run.created_at).getTime();
  return age >= 0 && age < IN_FLIGHT_WINDOW_MS;
}
