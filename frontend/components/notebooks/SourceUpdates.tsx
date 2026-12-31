"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ds/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { openSourceTool } from "@/lib/open-work";
import { affectedTiles, applyUpdates, AnalysisUpdateError, previewUpdates, sourceChangeLabel, type TilePreview, type UpdatePlan } from "@/lib/dashboard-updates";
import { ResultChange } from "./ResultChange";
import { listSources, type SourceSummary } from "@/lib/integrations";
import type { Notebook, NotebookCell } from "@/lib/notebooks";

export function useSourceUpdates(bookId: string, cells: NotebookCell[], includeCatalog = false) {
  const [sources, setSources] = useState<SourceSummary[]>();
  const [failed, setFailed] = useState(false);
  const [request, setRequest] = useState(0);
  const connected = includeCatalog || cells.some(cell => cell.result?.sources?.length);
  useEffect(() => {
    if (!connected) return;
    let last: AbortController | undefined;
    function check() {
      last?.abort();
      const controller = new AbortController();
      last = controller;
      setFailed(false);
      listSources(undefined, controller.signal).then(rows => {
        if (!Array.isArray(rows)) throw new Error("Missing sources");
        if (!controller.signal.aborted) setSources(rows);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }
    check();
    window.addEventListener("focus", check);
    window.addEventListener("dime:work-changed", check);
    return () => {
      last?.abort();
      window.removeEventListener("focus", check);
      window.removeEventListener("dime:work-changed", check);
    };
  }, [bookId, connected, request]);
  const recheck = () => setRequest(n => n + 1);
  return {
    sources: failed ? null : sources,
    plan: affectedTiles(cells, failed ? [] : sources ?? []),
    checking: connected && !sources && !failed,
    failed: connected && failed,
    recheck,
    retry: () => { setSources(undefined); recheck(); },
  };
}

function PreviewTile({ preview: { cell, next } }: { preview: TilePreview }) {
  return <section className="update-tile">
    <h3 className="mb-2 font-medium">{cell.dashboard?.title || "Query result"}</h3>
    <ResultChange cell={cell} next={next} labels={["Saved", "Preview"]} />
  </section>;
}

type Props = {
  plan: UpdatePlan[];
  book: Notebook;
  save: (update: (current: Notebook) => Notebook, immediate?: boolean) => void;
  close: () => void;
  restoreFocus: () => void;
  target?: "cell" | "tile";
};

export function SourceUpdates({ plan, book, save, close, restoreFocus, target = "tile" }: Props) {
  const [previews, setPreviews] = useState<TilePreview[]>();
  const [failure, setFailure] = useState<Error>();
  const [waiting, setWaiting] = useState(0);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    previewUpdates(plan, controller.signal, setWaiting)
      .then(result => { if (!controller.signal.aborted) setPreviews(result); })
      .catch(error => {
        if (!controller.signal.aborted) setFailure(error instanceof Error ? error : new Error("Couldn’t run the preview."));
      });
    return () => controller.abort();
  }, [plan, attempt]);
  const changed = plan.some(item => !book.cells.includes(item.cell));
  const versions = new Map(plan.flatMap(({ changes }) => changes.map(change => [
    `${change.from.id}:${change.from.revision}`, sourceChangeLabel(change),
  ] as const)));
  const count = plan.length;
  return <Dialog open onOpenChange={show => { if (!show) close(); }}>
    <DialogContent className="update-dialog" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <header>
        <DialogTitle className="font-head text-section font-semibold tracking-tight">Review source updates</DialogTitle>
        <DialogDescription className="mt-1 text-ui text-ink-2">
          {plan.length > 1 && plan.every(item => item.cell.analysis)
            ? (plan.every(item => item.cell.analysis?.kind === "payroll")
              ? "Linked payroll calculations update together. You can restore this version in History."
              : "Linked results update together. You can restore this version in History.")
            : "Save the updated queries and results as one notebook version. You can undo this in History."}
        </DialogDescription>
        <ul className="mt-3 text-meta font-medium [overflow-wrap:anywhere]">
          {[...versions].map(([key, value]) => <li key={key}>{value}</li>)}
        </ul>
      </header>
      <div className="update-preview">
        {changed ? <p role="alert">The notebook changed. Close this preview and review the latest version.</p>
          : failure ? <p role="alert" className="[overflow-wrap:anywhere]">{failure.message} Your saved results are unchanged.</p>
          : previews ? previews.map(preview => <PreviewTile key={preview.cell.id} preview={preview} />)
          : waiting ? <p role="status">The server is busy. The preview will resume in up to {waiting} seconds.</p>
          : <p role="status">Running {count === 1 ? "the affected query" : `${count} affected queries`}…</p>}
      </div>
      <footer>
        <Button variant="quiet" onClick={close}>{failure || changed ? "Close" : "Cancel"}</Button>
        {failure instanceof AnalysisUpdateError && !changed
          ? <Button variant="primary" onClick={() => { close(); openSourceTool("sources", failure.source); }}>Open source</Button>
          : failure && !changed ? <Button variant="primary" onClick={() => { setFailure(undefined); setAttempt(n => n + 1); }}>Try again</Button>
          : !changed && <Button variant="primary" disabled={!previews} onClick={() => {
            if (!previews) return;
            save(current => applyUpdates(current, previews), true);
            close();
          }}>Update {count} {target}{count === 1 ? "" : "s"}</Button>}
      </footer>
    </DialogContent>
  </Dialog>;
}
