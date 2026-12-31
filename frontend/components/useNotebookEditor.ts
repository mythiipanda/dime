"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { ArchivedNotebook, loadStoredNotebook, saveNotebookCopy, saveStoredNotebook } from "@/lib/notebook-store";
import { MAX_CELL_SOURCE, type Notebook } from "@/lib/notebooks";
import { draftsChanged, forgetDraft, isTemporary, notebookDrafts, rememberDraft, type DraftHandle } from "@/lib/notebook-drafts";
import { ObjectRevisionConflict } from "@/lib/objects-client";

type Session = {
  notebook: Notebook;
  dirty: boolean;
  draft?: DraftHandle;
  conflict: boolean;
  timer?: number;
  writing?: Promise<Notebook>;
};

type EditorState = {
  notebook: Notebook | null;
  status: "loading" | "saved" | "pending" | "saving" | "failed" | "conflict";
  message?: string;
  temporary?: boolean;
  archived?: ArchivedNotebook;
};

export function useDraftNotebooks() {
  const [ids, setIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    const refresh = () => setIds(new Set(notebookDrafts().keys()));
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(draftsChanged, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(draftsChanged, refresh);
    };
  }, []);
  return ids;
}

function useNotebookSave(active: RefObject<Session | null>, setState: (state: EditorState) => void) {
  return useCallback(async (session: Session): Promise<Notebook> => {
    window.clearTimeout(session.timer);
    session.timer = undefined;
    if (session.conflict) throw new ObjectRevisionConflict();
    if (session.writing) return session.writing;
    if (!session.dirty) return session.notebook;

    const save = async () => {
      if (active.current === session) setState({ notebook: session.notebook, status: "saving" });
      try {
        while (session.dirty) {
          const submitted = session.notebook;
          const saved = await saveStoredNotebook(submitted);
          if (session.notebook === submitted) {
            forgetDraft(session.draft);
            session.draft = undefined;
            session.notebook = saved;
            session.dirty = false;
          } else {
            session.notebook = { ...session.notebook, revision: saved.revision, updated_at: saved.updated_at };
            session.draft = rememberDraft(session.notebook, session.draft);
          }
        }
        if (active.current === session) setState({ notebook: session.notebook, status: "saved" });
        return session.notebook;
      } catch (error) {
        session.conflict = error instanceof ObjectRevisionConflict;
        if (active.current === session) setState({
          notebook: session.notebook,
          status: session.conflict ? "conflict" : "failed",
          temporary: isTemporary(session.draft),
          message: error instanceof Error ? error.message : "The notebook could not be saved.",
        });
        throw error;
      } finally {
        session.writing = undefined;
      }
    };
    session.writing = save();
    return session.writing;
  }, [active, setState]);
}

export function useNotebookEditor(notebookId: string | null, pauseRefresh = false) {
  const [state, setState] = useState<EditorState>({ notebook: null, status: notebookId ? "loading" : "saved" });
  const [attempt, setAttempt] = useState(0);
  const active = useRef<Session | null>(null);

  const flush = useNotebookSave(active, setState);

  const replaceNotebook = useCallback((next: Notebook) => {
    if (next.id !== notebookId) return;
    if (active.current) {
      window.clearTimeout(active.current.timer);
      forgetDraft(active.current.draft);
    }
    active.current = { notebook: next, dirty: false, conflict: false };
    setState({ notebook: next, status: "saved" });
  }, [notebookId]);

  useEffect(() => {
    if (!notebookId) {
      setState({ notebook: null, status: "saved" });
      return;
    }
    let cancelled = false;
    setState({ notebook: null, status: "loading" });
    void loadStoredNotebook(notebookId).then(loaded => {
      if (cancelled) return;
      const draft = notebookDrafts().get(notebookId);
      if (!draft) return replaceNotebook(loaded);
      const { notebook } = draft;
      const conflict = notebook.revision !== loaded.revision;
      active.current = { notebook, draft, dirty: true, conflict };
      setState({ notebook, status: conflict ? "conflict" : "failed", temporary: isTemporary(draft), message: "Recovered unsaved changes on this device." });
    }).catch(error => {
      if (!cancelled) setState({ notebook: null, status: "failed", message: error.message,
        archived: error instanceof ArchivedNotebook ? error : undefined });
    });
    function savePending() {
      const session = active.current;
      if (session?.timer !== undefined) void flush(session).catch(() => {});
    }
    function prepareClose(event: Event) {
      const session = active.current;
      if (!session?.dirty) return;
      const { waitUntil } = (event as CustomEvent<{ waitUntil: (save: Promise<boolean>) => void }>).detail;
      const saving = session.writing ?? (session.timer !== undefined ? flush(session) : undefined);
      waitUntil(saving ? saving.then(() => !session.dirty, () => false) : Promise.resolve(false));
    }
    window.addEventListener("pagehide", savePending);
    window.addEventListener("dime:prepare-close", prepareClose);
    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", savePending);
      window.removeEventListener("dime:prepare-close", prepareClose);
      const session = active.current;
      active.current = null;
      if (session?.timer !== undefined) void flush(session).catch(() => {});
    };
  }, [notebookId, flush, replaceNotebook, attempt]);

  useEffect(() => {
    if (state.status !== "failed" && state.status !== "conflict") return;
    function protectDraft(event: BeforeUnloadEvent) {
      if (!active.current?.dirty) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [state.status]);

  const refresh = useCallback(async () => {
    const session = active.current;
    if (!session || session.dirty || pauseRefresh || !notebookId) return;
    const latest = await loadStoredNotebook(notebookId).catch(error => {
      if (error instanceof ArchivedNotebook && active.current === session && !session.dirty) {
        active.current = null;
        setState({ notebook: null, status: "failed", archived: error });
      }
      return null;
    });
    if (latest && active.current === session && !session.dirty && (latest.revision ?? 0) > (session.notebook.revision ?? 0)) {
      replaceNotebook(latest);
    }
  }, [notebookId, pauseRefresh, replaceNotebook]);

  useEffect(() => {
    window.addEventListener("focus", refresh);
    window.addEventListener("dime:work-changed", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("dime:work-changed", refresh);
    };
  }, [refresh]);

  const mutate = useCallback((change: (current: Notebook) => Notebook, immediate = false) => {
    const session = active.current;
    if (!session || session.notebook.id !== notebookId) return;
    const next = change(session.notebook);
    if (next === session.notebook) return;
    session.notebook = next;
    session.dirty = true;
    session.draft = rememberDraft(next, session.draft);
    if (!session.conflict && next.cells.some(cell => cell.source.length > MAX_CELL_SOURCE)) {
      window.clearTimeout(session.timer);
      session.timer = undefined;
      setState({ notebook: next, status: "failed", temporary: isTemporary(session.draft) });
      return;
    }
    setState({ notebook: next, status: session.conflict ? "conflict" : "pending", temporary: isTemporary(session.draft) });
    if (session.conflict || session.writing) return;
    window.clearTimeout(session.timer);
    const submit = () => { void flush(session).catch(() => {}); };
    if (immediate) submit();
    else session.timer = window.setTimeout(submit, 450);
  }, [notebookId, flush]);

  const flushPendingSave = useCallback(async () => {
    if (!active.current) throw new Error("Open a notebook first.");
    return flush(active.current);
  }, [flush]);

  const recover = useCallback(async (action: "reload" | "copy") => {
    const draft = active.current?.notebook;
    if (!draft) return;
    const saved = action === "reload" ? await loadStoredNotebook(draft.id) : await saveNotebookCopy(draft);
    if (active.current?.notebook !== draft) return;
    if (action === "reload") replaceNotebook(saved);
    else {
      active.current.dirty = false;
      forgetDraft(active.current.draft);
      active.current.draft = undefined;
    }
    return saved;
  }, [replaceNotebook]);

  return { ...state, mutate, replaceNotebook, flushPendingSave, recover, refresh, retryLoad: () => setAttempt(n => n + 1) };
}

export type NotebookEditor = ReturnType<typeof useNotebookEditor>;
