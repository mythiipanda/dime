"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { publishNotebookShare, reviewNotebookShare, stopNotebookShare, type NotebookShare } from "@/lib/objects-client";
import type { NotebookEditor } from "../useNotebookEditor";
import { Button } from "../ds/Button";
import { TextField } from "../ds/TextField";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

export function ShareNotebook({ editor: { status, notebook }, onClose, returnFocus }: {
  editor: NotebookEditor;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const [review, setReview] = useState<NotebookShare>();
  const [confirm, setConfirm] = useState<"update" | "stop" | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const link = useRef<HTMLInputElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(window.location.hostname);

  const id = notebook?.id;
  const waiting = status === "pending" || status === "saving";
  const canPublish = status === "saved" && !!review && review.revision === notebook?.revision;
  useEffect(() => {
    if (!id || waiting) return;
    let active = true;
    reviewNotebookShare(id)
      .then(result => { if (active) setReview(result); })
      .catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [id, waiting]);

  useEffect(() => {
    action.current?.focus({ preventScroll: true });
  }, [review, confirm]);

  function choose(next: typeof confirm) {
    setError("");
    setNotice("");
    setConfirm(next);
  }

  async function changeAccess() {
    if (!review || saving || (!canPublish && confirm !== "stop")) return;
    setSaving(true);
    setError("");
    try {
      if (confirm === "stop") {
        await stopNotebookShare(review);
        toast("Sharing stopped", { description: "The old link no longer works." });
        onClose();
        return;
      }
      setReview(await publishNotebookShare(review));
      setConfirm(null);
      setNotice(confirm ? "Shared version updated." : "Link created.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t confirm the change. Reopen this dialog to check.");
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    if (!review?.sequence) return;
    try {
      await navigator.clipboard.writeText(review.link);
      setNotice("Link copied.");
    } catch {
      link.current?.select();
      setNotice("Copy the selected link manually.");
    }
  }

  const shared = !!review?.sequence;
  const version = review?.sharedRevision ? `Version ${review.sharedRevision}` : "An earlier version";
  const stopping = confirm === "stop";
  return <Dialog open onOpenChange={next => { if (!next && !saving) onClose(); }}>
    <DialogContent className="max-w-md! p-4 sm:p-6" onCloseAutoFocus={event => {
      event.preventDefault();
      returnFocus();
    }}>
      <DialogTitle className="text-body font-semibold">
        {stopping ? "Stop sharing?" : confirm ? "Update the shared version?" : "Share notebook"}
      </DialogTitle>
      <DialogDescription className="mt-2 text-ui text-ink-2 [overflow-wrap:anywhere]">
        {stopping ? "The link will stop working. People keep any copies they’ve already saved." :
          confirm ? `Everyone with the link will see version ${review?.revision} of “${notebook?.title}”, including all notes, queries and results.` :
          "Anyone who can open the link can read and copy all notes, queries and saved results, including unpinned cells."}
      </DialogDescription>
      {review && !confirm && <>
        <p className="mt-4 truncate text-ui font-medium" title={notebook?.title}>{notebook?.title}</p>
        <p className="mt-1 text-balance! text-ui text-ink-2">
          {shared && `${version} is shared. `}
          {!canPublish ? (status === "saved" ? "Reload the latest version before sharing changes." : "Save your changes before sharing a new version.") :
            !shared ? `Create a link to version ${review.revision}. Later edits stay private.` :
            review.revision !== review.sharedRevision ? `Version ${review.revision} is private.` : "Later edits stay private."}
        </p>
        {shared && <div className="mt-3 flex items-center gap-2">
          <TextField ref={link} aria-label="Notebook link" readOnly value={review.link} className="min-w-0 flex-1"
            onFocus={event => event.currentTarget.select()} />
          <Button variant="primary" ref={action} onClick={copy}>Copy link</Button>
        </div>}
        {local && (shared || canPublish) && <p className="mt-3 text-meta text-ink-2">This link only works on this computer. Use “Print or save PDF” to send a copy.</p>}
      </>}
      <div role="status" className="mt-3 text-ui text-ink-2 empty:hidden">{notice || (!review && !error ? "Checking link access…" : "")}</div>
      {error && <p role="alert" className="mt-3 text-ui text-red">{error}</p>}
      <div className="mt-6 flex flex-wrap items-center justify-end gap-2 max-sm:gap-1 max-sm:[&>button]:px-2! max-sm:[&>button]:text-meta!">
        {shared && !confirm && <>
          <Button variant="quiet" className="mr-auto text-red hover:bg-red-tint" onClick={() => choose("stop")}>Stop sharing</Button>
          {canPublish && review.sharedRevision !== review.revision && <Button onClick={() => choose("update")}>Update link</Button>}
        </>}
        <Button variant="quiet" ref={confirm ? action : undefined} disabled={saving} onClick={() => confirm ? choose(null) : onClose()}>
          {shared && !confirm ? "Done" : "Cancel"}
        </Button>
        {review && (stopping || (canPublish && (!shared || confirm))) && <Button variant={stopping ? "destructive" : "primary"} loading={saving} onClick={changeAccess}>
          {stopping ? "Stop sharing" : confirm ? `Share version ${review.revision}` : "Create link"}
        </Button>}
      </div>
    </DialogContent>
  </Dialog>;
}
