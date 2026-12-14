import type { postChatStream } from "./api";

export function replayName(search: string, environment: string = process.env.NODE_ENV): string | null {
  const name = new URLSearchParams(search).get("replay");
  return environment === "development" && (name === "scouting" || name === "generative" || name === "worstcase" || name === "histogram") ? name : null;
}

export async function replayStream(name: string, handlers: Parameters<typeof postChatStream>[2], signal?: AbortSignal, turn: number = 0, paceMs?: number): Promise<void> {
  if (process.env.NODE_ENV !== "development" || (name !== "scouting" && name !== "generative" && name !== "worstcase" && name !== "histogram")) {
    handlers.onError("Replay is unavailable.");
    return;
  }
  const events = name === "generative" ? (await import("./generative-fixture")).generativeTurns[turn % (await import("./generative-fixture")).generativeTurns.length] : name === "worstcase" ? (await import("./worstcase-fixture")).worstcaseEvents : name === "histogram" ? (await import("./histogram-fixture")).histogramEvents : (await import("./replay-fixture")).scoutingEvents;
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
