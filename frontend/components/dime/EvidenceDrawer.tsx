"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "@phosphor-icons/react";
import type { PiSource } from "@/lib/evidence";
import { columnSnapDelta } from "@/lib/citation-return";
import { capabilityLabel } from "@/lib/evidence";
import { citationDetails, evidenceValue } from "@/lib/citation-details";
import { humanizeSourceName } from "@/lib/provenance";

export interface EvidenceRequest {
  source: PiSource;
  row: number;
  columns: string[];
  figureKey?: string;
  figure?: string;
}

interface EvidenceDrawerHandle {
  openEvidence: (request: EvidenceRequest) => void;
}

const EvidenceDrawerContext = createContext<EvidenceDrawerHandle | null>(null);

export function useEvidenceDrawer(): EvidenceDrawerHandle | null {
  return useContext(EvidenceDrawerContext);
}

function metaText(data: unknown, ...keys: string[]): string {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "";
  const record = data as Record<string, unknown>;
  const meta = record.meta && typeof record.meta === "object" && !Array.isArray(record.meta) ? record.meta as Record<string, unknown> : {};
  const provenance = record.provenance && typeof record.provenance === "object" && !Array.isArray(record.provenance) ? record.provenance as Record<string, unknown> : {};
  for (const key of keys) {
    for (const bag of [meta, provenance, record]) {
      const value = bag[key];
      if (typeof value === "string" && value.trim()) return value;
    }
  }
  return "";
}

function useRevealTargetCell(
  rowRef: { current: HTMLTableRowElement | null },
  cellRef: { current: HTMLTableCellElement | null },
  sourceRef: string,
  target: number | null,
) {
  useEffect(() => {
    const node = rowRef.current;
    if (!node) return;
    const cell = cellRef.current;
    const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" as const : "smooth" as const;
    const wrap = node.closest<HTMLElement>(".evidence-drawer-tablewrap");
    if (wrap) {
      const wrapRect = wrap.getBoundingClientRect();
      const rowRect = node.getBoundingClientRect();
      const headerHeight = wrap.querySelector("thead tr")?.getBoundingClientRect().height ?? 0;
      const topBound = wrapRect.top + headerHeight + 4;
      let deltaY = 0;
      if (rowRect.top < topBound) deltaY = rowRect.top - topBound;
      else if (rowRect.bottom > wrapRect.bottom - 2) deltaY = rowRect.bottom - wrapRect.bottom + 6;
      const bodyRows = Array.from(wrap.querySelectorAll("tbody tr"));
      if (bodyRows.length > 2 && Math.abs(deltaY) > 2) {
        const current = wrap.scrollTop;
        const contentY = (rect: DOMRect) => rect.top - wrapRect.top + current;
        const targetStart = contentY(rowRect);
        const targetEnd = targetStart + rowRect.height;
        const fits = (scroll: number) =>
          targetStart >= scroll + headerHeight && targetEnd <= scroll + wrapRect.height;
        const maxScroll = Math.max(0, wrap.scrollHeight - wrap.clientHeight);
        const desired = current + deltaY;
        let best: number | null = null;
        for (const candidate of bodyRows) {
          const boundaryScroll = contentY(candidate.getBoundingClientRect()) - headerHeight - 2;
          if (boundaryScroll < -1 || boundaryScroll > maxScroll + 1) continue;
          if (!fits(boundaryScroll)) continue;
          if (best === null || Math.abs(boundaryScroll - desired) < Math.abs(best - desired)) best = boundaryScroll;
        }
        if (best !== null) deltaY = best - current;
      }
      const deltaX = cell ? columnSnapDelta(wrap, cell) : 0;
      const finalY = Math.abs(deltaY) > 2 ? deltaY : 0;
      const finalX = Math.abs(deltaX) > 2 ? deltaX : 0;
      if (finalY !== 0 || finalX !== 0) wrap.scrollBy({ top: finalY, left: finalX, behavior });
    }
    node.focus({ preventScroll: true });
  }, [rowRef, cellRef, sourceRef, target]);
}

function headlineTitle(headline: { identity: string; value: string; unit: string } | null, fallback: string, clicked?: string): string {
  if (!headline) return fallback;
  const exactDollars = !headline.unit && clicked === "$" + headline.value;
  const figure = exactDollars ? clicked : headline.unit ? `${headline.value} ${headline.unit}` : headline.value;
  return [headline.identity, figure].filter(part => part.trim()).join(", ");
}

function queryInputText(value: unknown): string {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
}

function EvidenceDrawerBody({ request }: { request: EvidenceRequest }) {
  const { source, row, columns } = request;
  const rows = source.rows;
  const target = row >= 0 && row < rows.length ? row : null;
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const anchored = new Set(columns);
  const targetColumn = headers.find(header => anchored.has(header));
  const rowRef = useRef<HTMLTableRowElement | null>(null);
  const cellRef = useRef<HTMLTableCellElement | null>(null);
  useRevealTargetCell(rowRef, cellRef, source.ref, target);
  const season = metaText(source.data, "season", "as_of");
  const origin = metaText(source.data, "source", "origin");
  const detail = target !== null ? citationDetails(source, { ref: source.ref, row: target, columns }) : null;
  const project = source.tool === "query_project_source";
  const fallbackTitle = project && source.label !== source.tool ? source.label
    : source.label ? humanizeSourceName(source.label) : capabilityLabel(source.tool);
  const title = headlineTitle(detail?.headline ?? null, fallbackTitle, request.figure);
  const position = target !== null ? `Row ${target + 1} of ${rows.length}` : rows.length === 1 ? "1 row" : `${rows.length} rows`;
  const queryInputs = Object.entries(source.args);
  const summaryInputs = queryInputs.filter(([name]) => name.toLowerCase() !== "sql");
  const numeric = new Set(headers.filter(key => rows.some(item => typeof item[key] === "number") &&
    rows.every(item => item[key] == null || typeof item[key] === "number")));
  return (
    <div className="evidence-drawer-body">
      <div className="evidence-drawer-head">
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="evidence-drawer-title">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="evidence-drawer-subtitle">
            {[
              detail?.headline ? fallbackTitle : null,
              project ? null : capabilityLabel(source.tool),
              position,
              season || null,
              origin || null,
            ].filter(Boolean).join(", ")}
          </DialogPrimitive.Description>
          {summaryInputs.length > 0 && (
            <p className="evidence-drawer-query">
              <span className="evidence-drawer-query-label">Query inputs</span>
              {", "}
              {summaryInputs.map(([key, value]) => `${key}: ${queryInputText(value)}`).join(", ")}
            </p>
          )}
        </div>
        <DialogPrimitive.Close className="evidence-drawer-close" aria-label="Close evidence panel">
          <XIcon width={16} height={16} aria-hidden="true" />
        </DialogPrimitive.Close>
      </div>
      <div className="evidence-drawer-scroll">
        {headers.length > 0 && (
          <div className="evidence-drawer-tablewrap" role="region" aria-label="Source rows behind this figure" tabIndex={0}>
          <table className="evidence-drawer-table">
            <thead>
              <tr>
                {headers.map(column => (
                  <th key={column} scope="col" data-numeric={numeric.has(column) || undefined} className={anchored.has(column) ? "evidence-col-anchored" : undefined}>
                    {column}{source.units[column] ? ` (${source.units[column]})` : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((entry, index) => {
                const isTarget = index === target;
                return (
                  <tr
                    key={index}
                    ref={isTarget ? rowRef : undefined}
                    tabIndex={isTarget ? -1 : undefined}
                    data-evidence-row={isTarget ? "target" : undefined}
                    className={isTarget ? "evidence-row-target" : undefined}
                  >
                    {headers.map(column => (
                      <td
                        key={column}
                        ref={isTarget && column === targetColumn ? cellRef : undefined}
                        className={isTarget && anchored.has(column) ? "evidence-cell-anchored" : undefined}
                        data-col={column}
                        data-numeric={numeric.has(column) || undefined}
                        data-evidence-cell={isTarget && anchored.has(column) ? "target" : undefined}
                      >
                        {evidenceValue(column, entry[column])}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
        {rows.length === 0 && <p className="evidence-drawer-note">This source returned no rows.</p>}
        {(source.label || queryInputs.length > 0) && (
          <details className="evidence-drawer-provenance">
            <summary>Source details</summary>
            <dl>
              {source.label && (
                <div className="evidence-drawer-arg">
                  <dt>source</dt>
                  <dd>{source.label}</dd>
                </div>
              )}
              {queryInputs.map(([key, value]) => (
                <div className="evidence-drawer-arg" key={key}>
                  <dt>{key}</dt>
                  <dd>{queryInputText(value)}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </div>
    </div>
  );
}

export function EvidenceDrawerHost({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<EvidenceRequest | null>(null);
  const [open, setOpen] = useState(false);
  const returnFocusRef = useRef<{ element: HTMLElement | null; label: string | null; key: string | null }>({ element: null, label: null, key: null });
  const openEvidence = useCallback((next: EvidenceRequest) => {
    const active = document.activeElement;
    returnFocusRef.current = active instanceof HTMLElement
      ? { element: active, label: active.getAttribute("aria-label"), key: next.figureKey ?? null }
      : { element: null, label: null, key: next.figureKey ?? null };
    setRequest(next);
    setOpen(true);
  }, []);
  const restoreFocus = useCallback(() => {
    const { element, label, key } = returnFocusRef.current;
    if (element && element.isConnected) {
      element.focus({ preventScroll: true });
      return;
    }
    if (key) {
      const byKey = document.querySelector<HTMLElement>(`.evidence-figure-link[data-figure-key=${JSON.stringify(key)}]`);
      if (byKey) {
        byKey.focus({ preventScroll: true });
        return;
      }
    }
    if (!label) return;
    const fallback = document.querySelector<HTMLElement>(`.evidence-figure-link[aria-label=${JSON.stringify(label)}]`);
    fallback?.focus({ preventScroll: true });
  }, []);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const frame = requestAnimationFrame(() => restoreFocus());
    return () => cancelAnimationFrame(frame);
  }, [open, restoreFocus]);
  const handle = useMemo<EvidenceDrawerHandle>(() => ({ openEvidence }), [openEvidence]);
  return (
    <EvidenceDrawerContext.Provider value={handle}>
      {children}
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="evidence-drawer-backdrop" />
          <DialogPrimitive.Content
            className="evidence-drawer shadow-overlay"
            aria-label="Evidence behind this figure"
            onOpenAutoFocus={event => event.preventDefault()}
          >
            {request && <EvidenceDrawerBody request={request} />}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </EvidenceDrawerContext.Provider>
  );
}
