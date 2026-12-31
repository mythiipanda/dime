import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ChatRequest, postChatStream } from "@/lib/api";
import { sourceVersionsMatch } from "@/lib/dashboard-updates";
import { askCellContext, MAX_CELL_SOURCE, updateCell, type Notebook, type NotebookCell } from "@/lib/notebooks";
import { queryCell, type CellPatch, type WaitNotice } from "@/lib/notebook-query";
import { useNotebookEditor } from "../useNotebookEditor";

async function ask(book: Notebook, cell: NotebookCell, request: ChatRequest, projectId?: string): Promise<CellPatch> {
  if (!cell.source.trim()) return { error: "Enter a question before running the cell.", error_kind: "validation" };
  try {
    let answer = "";
    let streamError = "";
    await postChatStream(cell.source.trim(), null, {
      onEvent: (type, data) => {
        if (type === "final_answer") answer = (data as { text?: string })?.text ?? answer;
        if (type === "failure" && (data as { kind?: string })?.kind === "cancelled") request.abort();
        if (type === "failure" || type === "error") streamError = (data as { message?: string })?.message ?? "Dime couldn’t answer this question.";
      },
      onDone: () => {},
      onError: message => { streamError = message; },
    }, request, projectId ? crypto.randomUUID() : null, { context: askCellContext(book, cell) });
    if (streamError || !answer.trim()) throw new Error(streamError || "No answer was returned. Try the question again.");
    return { result: { answer: answer.trim() }, error: undefined, error_kind: undefined, ran_at: new Date().toISOString() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Ask cell failed.", error_kind: "execution" };
  }
}

export function useNotebookRuns(notebookId: string, projectId?: string) {
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const [execOrder, setExecOrder] = useState<Record<string, number>>({});
  const counter = useRef(0);
  const active = useRef(new Map<string, ChatRequest>());
  const [refreshing, setRefreshing] = useState<{ current: number; total: number }>();
  const runningCell = Object.values(running).some(Boolean);
  const editor = useNotebookEditor(notebookId, runningCell);
  const { notebook, mutate } = editor;

  useEffect(() => {
    const controllers = active.current;
    return () => {
      for (const controller of controllers.values()) controller.disconnect();
      controllers.clear();
    };
  }, []);

  function markExecution(id: string) {
    const order = ++counter.current;
    setExecOrder(current => ({ ...current, [id]: order }));
  }

  async function runCell(id: string, offset = 0) {
    const cell = notebook?.cells.find(item => item.id === id);
    if (!notebook || !cell || cell.source.length > MAX_CELL_SOURCE || active.current.has(id)) return;
    const controller = new ChatRequest();
    active.current.set(id, controller);
    const hasInput = !!cell.source.trim();
    if (hasInput) {
      if (offset === 0) markExecution(id);
      setRunning(current => ({ ...current, [id]: true }));
    }
    try {
      const patch = cell.kind === "sql" ? await queryCell(cell, offset, controller.signal) : await ask(notebook, cell, controller, projectId);
      if (controller.signal.aborted || active.current.get(id) !== controller) return;
      if (cell.kind === "sql" && patch.result && !sourceVersionsMatch(cell, patch.result)) return "changed";
      mutate(current => current.cells.some(item => item.id === id && item.source === cell.source) ? updateCell(current, id, patch) : current, true);
    } finally {
      active.current.delete(id);
      if (hasInput) setRunning(current => ({ ...current, [id]: false }));
    }
  }

  async function refreshQueries(onWait: WaitNotice, id?: string): Promise<"changed" | void> {
    if (!notebook || active.current.size) return;
    const cells = notebook.cells.filter(cell => cell.kind === "sql" && cell.dashboard && (!id || cell.id === id));
    if (!cells.length || cells.some(cell => cell.source.length > MAX_CELL_SOURCE)) return;
    const controller = new ChatRequest();
    for (const cell of cells) active.current.set(cell.id, controller);
    setRunning(Object.fromEntries(cells.map(cell => [cell.id, true])));
    const updates = new Map<string, CellPatch>();
    try {
      for (const [index, cell] of cells.entries()) {
        setRefreshing({ current: index + 1, total: cells.length });
        const patch = await queryCell(cell, cell.result?.offset ?? 0, controller.signal, onWait);
        if (controller.signal.aborted) return;
        if (patch.result && !sourceVersionsMatch(cell, patch.result)) return "changed";
        updates.set(cell.id, patch);
      }
      mutate(current => ({ ...current, cells: current.cells.map(cell => updates.has(cell.id) ? { ...cell, ...updates.get(cell.id) } : cell) }), true);
    } finally {
      active.current.clear();
      setRefreshing(undefined);
      setRunning({});
    }
  }

  async function cancel(id: string) {
    const request = active.current.get(id);
    if (request && !await request.stop() && active.current.get(id) === request)
      toast.error("Couldn’t confirm the stop. This cell may still finish.");
  }

  return { editor, running, runningCell, refreshing, execOrder, runCell, cancel, refreshQueries };
}
