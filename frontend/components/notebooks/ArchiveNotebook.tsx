"use client";

import { useState } from "react";
import { toast } from "sonner";
import { setNotebookArchived, type ArchivedNotebook } from "@/lib/notebook-store";
import { desktopApp } from "@/lib/desktop";
import type { NotebookEditor } from "../useNotebookEditor";
import { Button } from "../ds/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

export function ArchiveNotebook({ editor, open, onClose, returnFocus, onArchived }: {
  editor: NotebookEditor;
  open: boolean;
  onClose: () => void;
  returnFocus: () => void;
  onArchived: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const book = editor.notebook;
  if (!book) return null;

  async function archive() {
    setSaving(true);
    setError("");
    try {
      const saved = await editor.flushPendingSave();
      await setNotebookArchived(saved.id, saved.revision, true);
      onArchived();
      toast("Notebook archived", { description: "Restore it from Library → Archived." });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t archive this notebook. Try again.");
      setSaving(false);
    }
  }

  function cancel() {
    if (saving) return;
    setError("");
    onClose();
  }

  return <Dialog open={open} onOpenChange={next => { if (!next) cancel(); }}>
    <DialogContent className="max-w-md! p-6" onCloseAutoFocus={event => {
      event.preventDefault();
      returnFocus();
    }}>
      <DialogTitle className="text-body font-semibold">Archive notebook?</DialogTitle>
      <DialogDescription className="mt-2 text-ui text-ink-2 [overflow-wrap:anywhere]">
        “{book.title.trim() || "Untitled notebook"}” will move to Library → Archived.
        {book.cells.some(cell => cell.dashboard) ? " Its dashboard and history stay with it." : " You can restore its full history."}
        {!desktopApp && " Existing share links will stop working."}
      </DialogDescription>
      {error && <p role="alert" className="mt-4 text-ui text-red">{error}</p>}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="quiet" disabled={saving} onClick={cancel}>Cancel</Button>
        <Button variant="primary" loading={saving} onClick={archive}>Archive notebook</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
export function RestoreNotebook({ book, back, reopen }: {
  book: ArchivedNotebook;
  back: () => void;
  reopen: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function restore() {
    setSaving(true);
    try {
      await setNotebookArchived(book.id, book.revision, false);
      reopen();
    } catch (cause) {
      setSaving(false);
      setError(cause instanceof Error ? cause.message : "Couldn’t restore this notebook. Try again.");
    }
  }

  return <div className="workspace-page">
    <h1 className="font-head text-title font-semibold tracking-tight [overflow-wrap:anywhere]">{book.title}</h1>
    <p className="mt-2 text-ui text-ink-2">This notebook is archived. Restore it to work on it again.</p>
    {error && <p role="alert" className="mt-3 text-ui text-red">{error}</p>}
    <div className="mt-4 flex flex-wrap gap-2">
      <Button variant="primary" loading={saving} onClick={restore}>Restore notebook</Button>
      <Button variant="quiet" disabled={saving} onClick={back}>Back to list</Button>
    </div>
  </div>;
}
