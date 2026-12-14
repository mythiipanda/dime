"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "../ui/popover";
import type { citationDetails } from "../../lib/citation-details";
import { humanizeSourceName } from "../../lib/provenance";
import { clearCitationReturn, getCitationReturn, panWithinTranscript, showCitationReturn, subscribeCitationReturn } from "../../lib/citation-return";

function revealCitedCells(row: HTMLElement, columns: string[]) {
  for (const stale of document.querySelectorAll(".evidence-cited-cell")) stale.classList.remove("evidence-cited-cell");
  if (!columns.length) return [];
  const cells: HTMLElement[] = [];
  for (const cell of row.querySelectorAll<HTMLElement>("td[data-col]")) {
    if (!columns.includes(cell.dataset.col ?? "")) continue;
    cell.classList.add("evidence-cited-cell");
    cells.push(cell);
  }
  return cells;
}

export function EvidenceAction({ target, columns = [], returnId, onNavigate }: { target: string | null; columns?: string[]; returnId?: string; onNavigate: () => void }) {
  if (!target) return null;
  return <button onClick={() => {
    const element = document.getElementById(target);
    for (let parent = element?.parentElement; parent; parent = parent.parentElement) { if (parent instanceof HTMLDetailsElement) parent.open = true; }
    const cells = element ? revealCitedCells(element, columns) : [];
    if (element) panWithinTranscript(element, cells[0] ?? null);
    element?.focus({ preventScroll: true });
    if (returnId) showCitationReturn(returnId);
    onNavigate();
  }}>View evidence <ArrowDown width={11} height={11} className="inline" /></button>;
}

export function useCitationReturn(): string | null {
  const chipId = useSyncExternalStore(subscribeCitationReturn, getCitationReturn, () => null);
  useEffect(() => {
    if (!chipId) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") clearCitationReturn(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chipId]);
  return chipId && document.getElementById(chipId) ? chipId : null;
}

export function CitationReturnButton({ chipId }: { chipId: string }) {
  return <button
    type="button"
    className="citation-return-pill"
    aria-label="Back to answer: return to the citation you followed"
    onClick={() => {
      const chip = document.getElementById(chipId);
      clearCitationReturn();
      if (!chip) return;
      panWithinTranscript(chip);
      chip.focus({ preventScroll: true });
    }}
  ><ArrowUp width={11} height={11} className="inline" /> Back to answer</button>;
}

const SPOKEN_STATS: Record<string, string> = {
  pts: "points", ast: "assists", reb: "rebounds", stl: "steals", blk: "blocks", gp: "games", min: "minutes", tov: "turnovers", oreb: "offensive rebounds", dreb: "defensive rebounds", pf: "fouls", fgm: "field goals made", fga: "field goal attempts", tpm: "threes made", tpa: "three attempts", ftm: "free throws made", fta: "free throw attempts",
};

function spokenEvidence(headline: { column: string; value: string; unit: string }) {
  const column = headline.column.toLowerCase();
  const stat = SPOKEN_STATS[column] ?? column;
  const unitPhrase = headline.unit === "%" ? "percent" : headline.unit.replace(/\//g, " per ");
  if (!unitPhrase) return `${stat} ${headline.value}`;
  return unitPhrase.startsWith(stat) ? `${headline.value} ${unitPhrase}` : `${stat} ${headline.value} ${unitPhrase}`;
}

export function CitationChip({ index, detail, claim, chipId, onAccept, onFlag }: {
  index: number; detail: ReturnType<typeof citationDetails>; claim: string; chipId?: string; onAccept?: () => void; onFlag?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const navigating = useRef(false);
  const spoken = detail.headline
    ? `Source ${index + 1}: ${[detail.headline.identity, spokenEvidence(detail.headline)].filter(part => part && part.trim()).join(", ")}.`
    : `Source ${index + 1}: ${claim || detail.label}`;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger id={chipId} className="citation-chip" aria-label={spoken}>
      {index + 1}
    </PopoverTrigger>
    <PopoverContent side="top" align="start" aria-label={`Source details: ${detail.label}`} onCloseAutoFocus={event => {
      if (navigating.current) { event.preventDefault(); navigating.current = false; }
    }} className="citation-card w-80 gap-3 overflow-hidden border border-line bg-surface p-4 text-ink shadow-overlay ring-0">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {detail.headline && (
          <p className="text-ui font-bold leading-snug text-ink" data-testid="citation-headline">
            {[detail.headline.identity, detail.headline.column, `${detail.headline.value}${detail.headline.unit ? ` ${detail.headline.unit}` : ""}`].filter(part => part && part.trim()).join(" · ")}
          </p>
        )}
        <div className="flex items-center gap-2 text-meta font-bold">{humanizeSourceName(detail.label)}<span className="ml-auto text-meta font-normal text-ink-3">Source {index + 1}</span></div>
        <p className="text-meta text-ink-3">{detail.season}</p>
        {detail.extraRows.length > 0 && <dl className="shrink-0 rounded-md border border-line px-2.5 py-1.5">{detail.extraRows.flatMap((row, i) => Object.entries(row).filter(([, value]) => value == null || typeof value !== "object").map(([key, value], j) => <div key={`${i}-${j}`} className="flex items-baseline justify-between gap-3 py-1 text-meta last:border-b-0"><dt className="shrink-0 text-ink-3">{key}</dt><dd className="break-words text-right font-bold tabular-nums text-ink">{String(value ?? "\u2014")}</dd></div>))}</dl>}
        <details className="citation-source-details text-meta">
          <summary className="cursor-pointer font-bold text-ink-2">Source details</summary>
          <dl className="grid grid-cols-[52px_1fr] gap-x-3 gap-y-2 py-3 text-meta"><dt className="text-ink-3">Table</dt><dd className="break-all">{detail.table}</dd><dt className="text-ink-3">Rows</dt><dd>{detail.count || "Not recorded"}</dd><dt className="text-ink-3">Source</dt><dd>{detail.origin}</dd></dl>
          {detail.query && <div><p className="mb-1.5 text-meta text-ink-3">Query</p><pre className="whitespace-pre-wrap rounded-md bg-inset p-2 text-meta leading-relaxed text-ink-2">{detail.query}</pre></div>}
          {Object.keys(detail.args).length > 0 && <div><p className="mb-1.5 text-meta text-ink-3">Tool arguments</p><dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-md bg-inset px-2.5 py-2">{Object.entries(detail.args).map(([key, value]) => <div key={key} className="contents"><dt className="text-meta text-ink-3">{key}</dt><dd className="line-clamp-4 break-words text-right text-meta font-bold text-ink">{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>)}</dl></div>}
        </details>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-line-soft pt-2.5 text-meta text-ink-2"><EvidenceAction target={detail.target} columns={detail.columns} returnId={chipId} onNavigate={() => { navigating.current = true; setOpen(false); }} />{onAccept && <button onClick={onAccept}>Accept</button>}{onFlag && <button onClick={onFlag}>Flag</button>}</div>
    </PopoverContent>
  </Popover>;
}
