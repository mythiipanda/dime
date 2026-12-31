"use client";

import { useState } from "react";
import { Button } from "./ds/Button";
import type { NotebookEditor } from "./useNotebookEditor";

export function NotebookSaveNotice({ editor, onOpen, disabled }: { editor: NotebookEditor; onOpen: (id: string) => void; disabled?: boolean }) {
  const [busy, setBusy] = useState<"copy" | "reload" | "retry">();
  const [error, setError] = useState("");
  const conflict = editor.status === "conflict";
  if (!conflict && editor.status !== "failed") return null;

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
    } catch {
      if (action !== "retry") setError("Couldn’t finish that action. Your draft is still open.");
    } finally {
      setBusy(undefined);
    }
  }

  return <div role="alert" className="mb-4 space-y-2 border-y border-line py-3 text-ui text-ink">
    <p>{conflict ? "A newer version was saved. Your edits are still in this tab. Save a copy to keep both versions." : editor.message}</p>
    {error && <p className="text-red">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {!conflict && <Button size="sm" disabled={disabled || !!busy} loading={busy === "retry"} onClick={() => void recover("retry")}>Retry save</Button>}
      <Button variant={conflict ? "accent" : "secondary"} size="sm" disabled={disabled || !!busy} loading={busy === "copy"} onClick={() => void recover("copy")}>Save as copy</Button>
      {conflict && <Button variant="quiet" size="sm" disabled={disabled || !!busy} loading={busy === "reload"} onClick={() => void recover("reload")}>Load latest</Button>}
    </div>
  </div>;
}
