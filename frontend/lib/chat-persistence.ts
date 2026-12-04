import { appendCachedRun, getClientId, getRuns, rememberCachedThread, type RunInfo } from "./api";
import { BACKEND } from "./chat";
import { DimeStream, type StreamSnapshot } from "./dime-stream";
import { splitViewContext } from "./view-context";

type PersistedRun = RunInfo & { snapshot?: StreamSnapshot };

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

export async function loadChatRuns(thread: string): Promise<{ question: string; snapshot: StreamSnapshot; inFlight?: boolean }[]> {
  const runs = await getRuns(thread);
  return reconcileRetryRuns(await Promise.all(runs.map(async (run: PersistedRun) => {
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
  })));
}

const IN_FLIGHT_WINDOW_MS = 12 * 60 * 1000;

export function runIsInFlight(run: { created_at: string; answer: string; snapshot?: StreamSnapshot }): boolean {
  if (!run.snapshot || run.answer?.trim()) return false;
  if (run.snapshot.failed?.kind !== "connection") return false;
  const age = Date.now() - new Date(run.created_at).getTime();
  return age >= 0 && age < IN_FLIGHT_WINDOW_MS;
}
