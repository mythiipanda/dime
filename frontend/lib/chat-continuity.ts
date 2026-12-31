import { MAX_ATTACHMENTS, PER_ATTACHMENT_CAP, type ComposerAttachment } from "./attachments";
import type { AskSeedRange } from "./ask-handoff";
import { isViewContext, type ViewContext } from "./view-context";

type ComposerCaret = { start: number; end: number };

export type EditParkBundle = {
  draftText: string;
  caret: ComposerCaret | null;
  attachments: ComposerAttachment[];
  context: ViewContext | null;
  seed: AskSeedRange | null;
  scrollTop?: number | null;
  inputScrollTop?: number | null;
};

export type QueuedMessageRecord = {
  text: string;
  context?: ViewContext;
  seed?: AskSeedRange | null;
  paused?: boolean;
};

export type ChatContinuity = {
  attachments?: ComposerAttachment[];
  scrollTop?: number;
  following?: boolean;
  caret?: ComposerCaret | null;
  editPark?: EditParkBundle | null;
  queuedMessage?: QueuedMessageRecord | null;
  selectionMuted?: boolean;
  stagedContext?: { context: ViewContext; seed: AskSeedRange | null } | null;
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

function validSeedRange(value: unknown): value is AskSeedRange {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<AskSeedRange>;
  return Number.isInteger(row.start) && Number.isInteger(row.end) && typeof row.text === "string";
}

function validQueuedMessage(value: unknown): value is QueuedMessageRecord {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<QueuedMessageRecord>;
  if (typeof row.text !== "string" || !row.text.trim()) return false;
  if (row.seed !== null && row.seed !== undefined && !validSeedRange(row.seed)) return false;
  if (row.context != null && !isViewContext(row.context)) return false;
  if (row.paused !== undefined && typeof row.paused !== "boolean") return false;
  return true;
}

function validStagedContext(value: unknown): value is { context: ViewContext; seed: AskSeedRange | null } {
  if (typeof value !== "object" || value === null) return false;
  const row = value as { context?: unknown; seed?: unknown };
  if (!isViewContext(row.context)) return false;
  if (row.seed !== null && row.seed !== undefined && !validSeedRange(row.seed)) return false;
  return true;
}

function validEditPark(value: unknown): value is EditParkBundle {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<EditParkBundle>;
  if (typeof row.draftText !== "string") return false;
  if (!Array.isArray(row.attachments) || !row.attachments.every(validAttachment)) return false;
  if (row.caret !== null && row.caret !== undefined && !validCaret(row.caret)) return false;
  if (row.seed !== null && row.seed !== undefined && !validSeedRange(row.seed)) return false;
  if (row.context != null && !isViewContext(row.context)) return false;
  return true;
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
  if (row.editPark === null) out.editPark = null;
  else if (validEditPark(row.editPark)) out.editPark = row.editPark;
  if (row.queuedMessage === null) out.queuedMessage = null;
  else if (validQueuedMessage(row.queuedMessage)) out.queuedMessage = row.queuedMessage;
  if (row.selectionMuted === true) out.selectionMuted = true;
  if (row.stagedContext === null) out.stagedContext = null;
  else if (validStagedContext(row.stagedContext)) out.stagedContext = row.stagedContext;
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
    if (patch.editPark !== undefined) {
      if (patch.editPark) next.editPark = patch.editPark;
      else delete next.editPark;
    }
    if (patch.queuedMessage !== undefined) {
      if (patch.queuedMessage) next.queuedMessage = patch.queuedMessage;
      else delete next.queuedMessage;
    }
    if (patch.selectionMuted) next.selectionMuted = true;
    else if (patch.selectionMuted === false) delete next.selectionMuted;
    if (patch.stagedContext !== undefined) {
      if (patch.stagedContext) next.stagedContext = patch.stagedContext;
      else delete next.stagedContext;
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
