import { getClientId } from "./api";
import { validNotebookDraft, type Notebook } from "./notebooks";

export type DraftHandle = { key: string; raw: string };
type LocalDraft = DraftHandle & { notebook: Notebook; edited: number };

export const draftsChanged = "dime:notebook-drafts";
const prefix = () => `dime.notebook-draft:${getClientId()}:`;
const temporary = new Map<string, { raw: string; base: string | null }>();

function protectTemporary(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

function blockClose(event: Event) {
  (event as CustomEvent<{ waitUntil: (save: Promise<boolean>) => void }>).detail.waitUntil(Promise.resolve(false));
}

// When the device runs out of storage, keep the editor recoverable after a route change.
function keepTemporary(key: string, raw?: string, base: string | null = null) {
  if (raw === undefined) temporary.delete(key);
  else temporary.set(key, { raw, base });
  if (temporary.size) {
    window.addEventListener("beforeunload", protectTemporary);
    window.addEventListener("dime:prepare-close", blockClose);
  } else {
    window.removeEventListener("beforeunload", protectTemporary);
    window.removeEventListener("dime:prepare-close", blockClose);
  }
}

export function notebookDrafts() {
  const drafts = new Map<string, LocalDraft>();
  const start = prefix();
  const read = (key: string, raw: string | null) => {
    if (!key.startsWith(start) || !raw) return;
    try {
      const { notebook, edited } = JSON.parse(raw);
      if (!Number.isSafeInteger(edited) || !validNotebookDraft(notebook) || !key.startsWith(start + notebook.id + ":")) return;
      if (notebook.revision !== undefined && (!Number.isSafeInteger(notebook.revision) || notebook.revision < 1)) return;
      if ((drafts.get(notebook.id)?.edited ?? -1) <= edited) drafts.set(notebook.id, { key, raw, notebook, edited });
    } catch {}
  };
  const storage = window.localStorage;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(start) && !temporary.has(key)) read(key, storage.getItem(key));
  }
  for (const [key, { raw }] of temporary) read(key, raw);
  return drafts;
}

export function rememberDraft(notebook: Notebook, previous?: DraftHandle): DraftHandle {
  const storage = window.localStorage;
  const start = prefix() + notebook.id + ":";
  // A second window may have edited the recovered draft since this one opened.
  const pending = previous && temporary.get(previous.key);
  const persisted = previous ? storage.getItem(previous.key) : null;
  const current = pending ? pending.raw === previous?.raw && pending.base === persisted : persisted === previous?.raw;
  const key = current && previous?.key.startsWith(start) ? previous.key : start + crypto.randomUUID();
  if (pending && previous && previous.key !== key && pending.raw === previous.raw) keepTemporary(previous.key);
  const raw = JSON.stringify({ notebook, edited: Date.now() });
  try {
    storage.setItem(key, raw);
    if (temporary.has(key)) keepTemporary(key);
  } catch {
    keepTemporary(key, raw, key === previous?.key ? persisted : null);
  }
  if (previous?.key !== key) window.dispatchEvent(new Event(draftsChanged));
  return { key, raw };
}

export function isTemporary(draft?: DraftHandle) {
  return !!draft && temporary.has(draft.key);
}

export function forgetDraft(draft?: DraftHandle) {
  if (!draft) return;
  const { key, raw } = draft;
  const storage = window.localStorage;
  const pending = temporary.get(key);
  if (pending?.raw === raw) keepTemporary(key);
  const expected = pending?.raw === raw ? pending.base : raw;
  if (expected && storage.getItem(key) === expected) storage.removeItem(key);
  window.dispatchEvent(new Event(draftsChanged));
}
