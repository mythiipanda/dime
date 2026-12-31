"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ds/Button";
import { loadStoredNotebook } from "@/lib/notebook-store";
import type { NotebookCell } from "@/lib/notebooks";
import { openSourceTool, openWorkLocation, type AnalysisLocation } from "@/lib/open-work";
import { validThread } from "@/lib/shell-navigation";
import type { AnalysisProps } from "./SpreadsheetWorkspace";

type Link = NonNullable<NotebookCell["analysis"]>;
export type Saved<T extends Link = Link> = { book: string; title: string; revision?: number; link: T };

export function AnalysisOrigin({ saved, changed, children }: { saved: Saved; changed: boolean; children?: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-ui text-ink-2">
    <div className="min-w-0 @max-md:flex-1">
      Based on{" "}
      <button type="button" className="max-w-full text-left font-medium text-accent-ink underline-offset-4 hover:underline [overflow-wrap:anywhere] pointer-coarse:min-h-11"
        onClick={() => openWorkLocation("dashboards", "nb", saved.book)}>{saved.title}</button>
      {saved.revision && <span className="ml-2 whitespace-nowrap text-meta">Version {saved.revision}</span>}
      {changed && <span className="whitespace-nowrap text-meta"> · Unsaved changes</span>}
    </div>
    {children}
  </div>;
}

export function AnalysisError({ source, header, tab, book, message }: AnalysisProps & {
  tab: "cap" | "compare"; book: string; message: string;
}) {
  return <>
    {header()}
    <p role="alert" className="text-ui text-red [overflow-wrap:anywhere]">{message}</p>
    <div className="mt-4 flex flex-wrap gap-2">
      <Button size="sm" onClick={() => openWorkLocation("dashboards", "nb", validThread(book) ? book : null)}>View dashboard</Button>
      <Button size="sm" variant="quiet" onClick={() => openSourceTool(tab, source)}>
        {tab === "cap" ? "Start a new plan" : "Start new research"}
      </Button>
    </div>
  </>;
}

export function SavedAnalysis({ source, header, tab, location, children }: AnalysisProps & {
  tab: "cap" | "compare"; location: AnalysisLocation; children: (saved: Saved) => ReactNode;
}) {
  const [saved, setSaved] = useState<Saved>();
  const [error, setError] = useState("");
  const { book, group } = location;
  useEffect(() => {
    let active = true;
    if (!validThread(book) || !validThread(group)) {
      setError("This analysis link is incomplete.");
      return;
    }
    loadStoredNotebook(book).then(current => {
      if (!active) return;
      const link = current.cells.find(cell => cell.analysis?.group === group && cell.result?.sources?.some(row =>
        row.id === source.id && row.project_id === source.project_id && row.revision === source.revision))?.analysis;
      if (!link || link.kind !== (tab === "cap" ? "payroll" : "research")) {
        setError("The saved analysis changed. Reopen it from the current dashboard.");
        return;
      }
      setSaved({ book, title: current.title, revision: current.revision, link });
    }).catch(() => { if (active) setError("Couldn’t open this analysis. Check the dashboard or its version history."); });
    return () => { active = false; };
  }, [source, book, group, tab]);
  if (error) return <AnalysisError source={source} header={header} tab={tab} book={book} message={error} />;
  if (!saved) return <>{header()}<p role="status" className="text-ui text-ink-2">Opening analysis…</p></>;
  return children(saved);
}
