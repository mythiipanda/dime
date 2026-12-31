import { threadStorage } from "./thread-storage";
import { validThread } from "./shell-navigation";
import { toolDraftScope } from "./tool-draft-scope";

type SavedDraft = { text: string; updated: string; first: boolean };
export type ChatDraft = Omit<SavedDraft, "text"> & { id: string; title: string };

function readDraft(key: string): SavedDraft | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "null");
    return typeof value?.text === "string" && typeof value.first === "boolean"
      && typeof value.updated === "string" && Number.isFinite(Date.parse(value.updated)) ? value : null;
  } catch {
    return null;
  }
}

export function loadChatDraft(thread: string): string | null {
  try {
    const store = threadStorage("chat-draft", thread);
    if (!store) return null;
    if (store.scoped && window.localStorage.getItem(store.key) !== null) return readDraft(store.key)?.text ?? null;
    return store.read() || null;
  } catch {
    return null;
  }
}

export function saveChatDraft(thread: string, text: string, first: boolean): boolean {
  if (!text) {
    clearChatDraft(thread);
    return true;
  }
  try {
    const store = threadStorage("chat-draft", thread);
    if (!store) return false;
    const saved: SavedDraft = { text, updated: new Date().toISOString(), first };
    store.write(store.scoped ? JSON.stringify(saved) : text);
    return true;
  } catch {
    return false;
  }
}

export function clearChatDraft(thread: string): void {
  try {
    threadStorage("chat-draft", thread)?.write(null);
  } catch { }
}

export function listChatDrafts(project: string): ChatDraft[] {
  const scope = toolDraftScope(project);
  if (!scope) return [];
  const start = `dime.chat-draft${scope}:`;
  const drafts: ChatDraft[] = [];
  try {
    const store = window.localStorage;
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key?.startsWith(start)) continue;
      const id = key.slice(start.length);
      if (!validThread(id)) continue;
      const saved = readDraft(key);
      if (!saved?.text.trim()) continue;
      const title = saved.text.trim().replace(/\s+/g, " ").slice(0, 160);
      drafts.push({ id, title, first: saved.first, updated: saved.updated });
    }
  } catch { }
  return drafts;
}
