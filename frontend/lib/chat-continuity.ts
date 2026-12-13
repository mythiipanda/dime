import { MAX_ATTACHMENTS, PER_ATTACHMENT_CAP, type ComposerAttachment } from "./attachments";

type ComposerCaret = { start: number; end: number };

export type ChatContinuity = {
  attachments?: ComposerAttachment[];
  scrollTop?: number;
  following?: boolean;
  caret?: ComposerCaret | null;
};

const continuityKey = (thread: string) => `dime.chat-continuity:${thread || "new"}`;

function validAttachment(value: unknown): value is ComposerAttachment {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<ComposerAttachment>;
  return typeof row.id === "string" && typeof row.name === "string" && typeof row.content === "string" && typeof row.truncated === "boolean";
}

function validCaret(value: unknown): value is ComposerCaret {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<ComposerCaret>;
  return Number.isInteger(row.start) && Number.isInteger(row.end) && (row.start as number) >= 0 && (row.end as number) >= (row.start as number);
}

function sanitize(raw: unknown): ChatContinuity | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const out: ChatContinuity = {};
  if (Array.isArray(row.attachments)) {
    const attachments = row.attachments.filter(validAttachment).slice(0, MAX_ATTACHMENTS).map(item => ({ ...item, content: item.content.slice(0, PER_ATTACHMENT_CAP + 200) }));
    if (attachments.length) out.attachments = attachments;
  }
  if (typeof row.scrollTop === "number" && Number.isFinite(row.scrollTop) && row.scrollTop >= 0) out.scrollTop = row.scrollTop;
  if (typeof row.following === "boolean") out.following = row.following;
  if (row.caret === null) out.caret = null;
  else if (validCaret(row.caret)) out.caret = { start: row.caret.start, end: row.caret.end };
  return Object.keys(out).length ? out : null;
}

export function loadChatContinuity(thread: string): ChatContinuity | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(continuityKey(thread));
    if (!raw) return null;
    return sanitize(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function patchChatContinuity(thread: string, patch: ChatContinuity): void {
  if (typeof window === "undefined") return;
  try {
    const key = continuityKey(thread);
    const current = sanitize(JSON.parse(window.localStorage.getItem(key) ?? "null")) ?? {};
    const next: ChatContinuity = { ...current };
    if (patch.attachments !== undefined) {
      if (patch.attachments.length) next.attachments = patch.attachments;
      else delete next.attachments;
    }
    if (patch.scrollTop !== undefined) next.scrollTop = patch.scrollTop;
    if (patch.following !== undefined) next.following = patch.following;
    if (patch.caret !== undefined) {
      if (patch.caret) next.caret = patch.caret;
      else delete next.caret;
    }
    if (Object.keys(next).length) window.localStorage.setItem(key, JSON.stringify(next));
    else window.localStorage.removeItem(key);
  } catch {
  }
}

export function clearChatContinuity(thread: string): void {
  try {
    window.localStorage.removeItem(continuityKey(thread));
  } catch {
  }
}
