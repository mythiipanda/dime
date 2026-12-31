"use client";

import { useRef, useState } from "react";
import { MAX_CELL_SOURCE } from "@/lib/notebooks";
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

  async function recover(action: "copy" | "reload" | "retry") {
    if (action === "reload" && !window.confirm("Discard the changes in this tab and load the latest saved version?")) return;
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
    {conflict && <p>A newer version was saved. Your edits are still in this tab.{oversized < 0 && " Save a copy to keep both versions."}</p>}
    {oversized >= 0 ? <p>Cell {oversized + 1} is too long to save. Shorten it to {MAX_CELL_SOURCE.toLocaleString()} characters.</p>
      : !conflict && <p>{busy === "retry" ? "Retrying save…" : editor.message}</p>}
    {error && <p className="text-red">{error}</p>}
    {(oversized < 0 || conflict) && <div className="flex flex-wrap gap-2">
      {!conflict && <Button size="sm" disabled={disabled || (!!busy && busy !== "retry")} loading={busy === "retry"} onClick={() => void recover("retry")}>Retry save</Button>}
      {oversized < 0 && <Button variant={conflict ? "accent" : "secondary"} size="sm" disabled={disabled || (!!busy && busy !== "copy")} loading={busy === "copy"} onClick={() => void recover("copy")}>Save as copy</Button>}
      {conflict && <Button variant="quiet" size="sm" disabled={disabled || (!!busy && busy !== "reload")} loading={busy === "reload"} onClick={() => void recover("reload")}>Load latest</Button>}
    </div>}
  </div>;
}
