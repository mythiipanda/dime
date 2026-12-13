import type { ViewContext } from "./view-context";

const KEY = "dime_ask_handoff_v1";

export interface AskHandoff {
  text: string;
  source: string;
  createdAt: number;
  context?: ViewContext;
}

function validContext(context: unknown): context is ViewContext {
  if (!context || typeof context !== "object") return false;
  const candidate = context as Record<string, unknown>;
  return typeof candidate.kind === "string" && typeof candidate.summary === "string" && typeof candidate.entities === "object" && candidate.entities !== null;
}

export function writeAskHandoff(handoff: AskHandoff) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(handoff));
  } catch {}
}

export function consumeAskHandoff(): AskHandoff | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Record<string, unknown>;
    if (typeof candidate.text !== "string" || candidate.text.trim().length === 0) return null;
    return {
      text: candidate.text,
      source: typeof candidate.source === "string" ? candidate.source : "",
      createdAt: typeof candidate.createdAt === "number" ? candidate.createdAt : 0,
      ...(validContext(candidate.context) ? { context: candidate.context } : {}),
    };
  } catch {
    return null;
  }
}

export function mergeAskHandoff(draft: string, addition: string): string {
  const seed = addition.trim();
  if (!seed) return draft;
  const existing = draft.trimEnd();
  if (!existing.trim()) return seed;
  return `${existing}\n\n${seed}`;
}

export interface AskSeedRange {
  start: number;
  end: number;
  text: string;
}

export function locateAskSeed(draft: string, addition: string): AskSeedRange | null {
  const seed = addition.trim();
  if (!seed) return null;
  const existing = draft.trimEnd();
  const start = existing.trim() ? existing.length + 2 : 0;
  return { start, end: start + seed.length, text: seed };
}

function editRange(previous: string, next: string) {
  let start = 0;
  const shortest = Math.min(previous.length, next.length);
  while (start < shortest && previous[start] === next[start]) start += 1;
  let previousEnd = previous.length;
  let nextEnd = next.length;
  while (previousEnd > start && nextEnd > start && previous[previousEnd - 1] === next[nextEnd - 1]) {
    previousEnd -= 1;
    nextEnd -= 1;
  }
  return { start, previousEnd, nextEnd };
}

export function adjustAskSeedRange(range: AskSeedRange, previous: string, next: string): AskSeedRange | null {
  if (previous === next) return range;
  const edit = editRange(previous, next);
  const insertion = edit.previousEnd === edit.start;
  const delta = edit.nextEnd - edit.previousEnd;
  if (insertion) {
    if (edit.start <= range.start) return { ...range, start: range.start + delta, end: range.end + delta };
    if (edit.start >= range.end) return range;
    return null;
  }
  if (edit.previousEnd <= range.start) return { ...range, start: range.start + delta, end: range.end + delta };
  if (edit.start >= range.end) return range;
  return null;
}

export function removeAskSeed(draft: string, range: AskSeedRange): string | null {
  if (draft.slice(range.start, range.end) !== range.text) return null;
  const separatorStart = range.start - 2;
  const removeStart = separatorStart >= 0 && draft.slice(separatorStart, range.start) === "\n\n" ? separatorStart : range.start;
  return `${draft.slice(0, removeStart)}${draft.slice(range.end)}`;
}

export function sendToAsk(handoff: { text: string; source: string; context?: ViewContext }) {
  const text = handoff.text.trim();
  if (!text) return;
  writeAskHandoff({ text, source: handoff.source, createdAt: Date.now(), ...(handoff.context ? { context: handoff.context } : {}) });
  window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab: "chat" } }));
}
