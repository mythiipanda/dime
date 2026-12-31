"use client";

import { useRef, useState } from "react";
import { MAX_CELL_SOURCE, splitNote } from "@/lib/notebooks";
import { Button } from "./ds/Button";
import type { NotebookEditor } from "./useNotebookEditor";

export function NotebookSaveNotice({ editor, onOpen, onRecovered, disabled }: {
  editor: NotebookEditor;
  onOpen: (id: string) => void;
  onRecovered: () => void;
  disabled?: boolean;
}) {
  const notice = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<"copy" | "reload" | "retry">();
  const [error, setError] = useState("");
  const conflict = editor.status === "conflict";
  if (!busy && !conflict && editor.status !== "failed") return null;
  const oversized = editor.notebook?.cells.findIndex(cell => cell.source.length > MAX_CELL_SOURCE) ?? -1;

  const parts = oversized >= 0 && editor.notebook ? splitNote(editor.notebook, oversized) : null;

  function keepNote() {
    if (!parts) return;
    editor.mutate(book => {
      const cells = [...book.cells];
      const note = cells[oversized];
      const pieces = parts.map((source, i) => ({
        ...note, source,
        id: i === 0 ? note.id : `cell-${crypto.randomUUID()}`,
        dashboard: note.dashboard && i > 0 ? {
          ...note.dashboard, title: `${note.dashboard.title.slice(0, 110)} (${i + 1})`,
        } : note.dashboard,
      }));
      cells.splice(oversized, 1, ...pieces);
      return { ...book, cells };
    }, true);
    onRecovered();
  }

  async function recover(action: "copy" | "reload" | "retry") {
    if (action === "reload" && !window.confirm("Discard this draft and load the latest saved version?")) return;
    setError("");
    setBusy(action);
    try {
      if (action === "retry") await editor.flushPendingSave();
      else {
        const saved = await editor.recover(action);
        if (saved && action === "copy") onOpen(saved.id);
      }
      if (action !== "copy" && notice.current?.contains(document.activeElement)) onRecovered();
    } catch {
      if (action !== "retry") setError("Couldn’t finish that action. Your draft is still open.");
    } finally {
      setBusy(undefined);
    }
  }

  return <div ref={notice} role="alert" className="space-y-2 border-t border-line py-3 text-ui text-ink">
    {editor.temporary && <p>Device storage is full. Save your edits or copy them before closing Dime.</p>}
    {conflict && <p>A newer version was saved. You’re viewing your local draft.{oversized < 0 && " Save a copy to keep both versions."}</p>}
    {oversized >= 0 ? <p>Cell {oversized + 1} exceeds {MAX_CELL_SOURCE.toLocaleString()} characters. {parts ? "Split it to keep the full text." : "Shorten it to save."}</p>
      : !conflict && <p>{busy === "retry" ? "Retrying save…" : editor.message}</p>}
    {error && <p className="text-red">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {parts && <Button variant="accent" size="sm" disabled={disabled || !!busy} onClick={keepNote}>Split into {parts.length} notes</Button>}
      {!conflict && oversized < 0 && <Button size="sm" disabled={disabled || (!!busy && busy !== "retry")} loading={busy === "retry"} onClick={() => void recover("retry")}>Retry save</Button>}
      {oversized < 0 && <Button variant={conflict ? "accent" : "secondary"} size="sm" disabled={disabled || (!!busy && busy !== "copy")} loading={busy === "copy"} onClick={() => void recover("copy")}>Save as copy</Button>}
      <Button variant="quiet" size="sm" disabled={disabled || (!!busy && busy !== "reload")} loading={busy === "reload"} onClick={() => void recover("reload")}>{conflict ? "Load latest" : "Discard draft"}</Button>
    </div>
  </div>;
}
