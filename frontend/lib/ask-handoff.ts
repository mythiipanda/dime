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

export function sendToAsk(handoff: { text: string; source: string; context?: ViewContext }) {
  const text = handoff.text.trim();
  if (!text) return;
  writeAskHandoff({ text, source: handoff.source, createdAt: Date.now(), ...(handoff.context ? { context: handoff.context } : {}) });
  window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab: "chat" } }));
}
