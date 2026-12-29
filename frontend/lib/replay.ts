import type { postChatStream } from "./api";

export const replayPrompts: Record<string, string> = {
  sample: "Who leads this shortlist in scoring and assists?",
  scouting: "Build a scouting report on Shai Gilgeous-Alexander",
  generative: "Build a scouting report on Alex Example and compare him with Blake Example.",
  histogram: "How does scoring vary among qualified wings?",
  worstcase: "Show me a detailed report for the sample dataset.",
};

export function replayName(search: string, environment: string = process.env.NODE_ENV): string | null {
  const name = new URLSearchParams(search).get("replay");
  return environment === "development" && name && Object.hasOwn(replayPrompts, name) ? name : null;
}

export async function replayStream(name: string, handlers: Parameters<typeof postChatStream>[2], signal?: AbortSignal, turn: number = 0, paceMs?: number): Promise<void> {
  if (process.env.NODE_ENV !== "development" || !Object.hasOwn(replayPrompts, name)) {
    handlers.onError("Replay is unavailable.");
    return;
  }
  const events = await replayEvents(name, turn);
  for (const [type, data] of events) {
    if (signal?.aborted) return;
    handlers.onEvent(type, data);
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
      const envPace = Number(process.env.DIME_REPLAY_PACE_MS); const eventPace = typeof (data as { paceMs?: unknown }).paceMs === "number" ? (data as { paceMs: number }).paceMs : typeof (data as { ms?: unknown }).ms === "number" ? (data as { ms: number }).ms : 340; const ms = paceMs ?? (Number.isFinite(envPace) && envPace >= 0 && process.env.DIME_REPLAY_PACE_MS !== undefined ? envPace : eventPace);
      const timer = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
    });
  }
  const hold = (globalThis as { __dimeReplayHold?: () => Promise<void> | void }).__dimeReplayHold;
  if (!signal?.aborted && hold) await hold();
  if (!signal?.aborted) handlers.onDone();
}

async function replayEvents(name: string, turn: number) {
  if (name === "scouting") return (await import("./replay-fixture")).scoutingEvents;
  if (name === "worstcase") return (await import("./worstcase-fixture")).worstcaseEvents;
  if (name === "histogram") return (await import("./histogram-fixture")).histogramEvents;
  const { sampleTurns, generativeTurns } = await import("./generative-fixture");
  const turns = name === "sample" ? sampleTurns : generativeTurns;
  return turns[turn % turns.length];
}
