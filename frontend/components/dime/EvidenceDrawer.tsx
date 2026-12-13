"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { PiSource } from "@/lib/evidence";
import { capabilityLabel } from "@/lib/evidence";

export interface EvidenceRequest {
  source: PiSource;
  row: number;
  columns: string[];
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

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function EvidenceDrawerBody({ request }: { request: EvidenceRequest }) {
  const { source, row, columns } = request;
  const rows = source.rows;
  const target = row >= 0 && row < rows.length ? row : null;
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const anchored = new Set(columns);
  const rowRef = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => {
    const node = rowRef.current;
    if (!node) return;
    node.scrollIntoView({ block: "center" });
    node.focus({ preventScroll: true });
  }, [source.ref, target]);
  const season = metaText(source.data, "season", "as_of");
  const origin = metaText(source.data, "source", "origin");
  return (
    <div className="evidence-drawer-body">
      <div className="evidence-drawer-head">
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="evidence-drawer-title">{source.label || capabilityLabel(source.tool)}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="evidence-drawer-subtitle">
            {[
              capabilityLabel(source.tool),
              rows.length === 1 ? "1 row" : `${rows.length} rows`,
              season || null,
              origin || null,
            ].filter(Boolean).join(" · ")}
          </DialogPrimitive.Description>
        </div>
        <DialogPrimitive.Close className="evidence-drawer-close" aria-label="Close evidence panel">
          <X width={15} height={15} aria-hidden="true" />
        </DialogPrimitive.Close>
      </div>
      <div className="evidence-drawer-scroll">
        {target !== null && (
          <p className="evidence-drawer-note">
            Row {target + 1} of {rows.length} backs this figure{columns.length > 0 ? ` · ${columns.join(", ")}` : ""}
          </p>
        )}
        {headers.length > 0 && (
          <div className="evidence-drawer-tablewrap">
          <table className="evidence-drawer-table">
            <thead>
              <tr>
                {headers.map(column => (
                  <th key={column} scope="col" className={anchored.has(column) ? "evidence-col-anchored" : undefined}>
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
                      <td key={column} className={isTarget && anchored.has(column) ? "evidence-cell-anchored" : undefined} data-col={column}>
                        {cellText(entry[column])}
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
        {Object.keys(source.args).length > 0 && (
          <details className="evidence-drawer-provenance">
            <summary>Lookup arguments</summary>
            <dl>
              {Object.entries(source.args).map(([key, value]) => (
                <div key={key} className="evidence-drawer-arg">
                  <dt>{key}</dt>
                  <dd>{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd>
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
  const returnFocusRef = useRef<{ element: HTMLElement | null; label: string | null }>({ element: null, label: null });
  const openEvidence = useCallback((next: EvidenceRequest) => {
    const active = document.activeElement;
    returnFocusRef.current = active instanceof HTMLElement
      ? { element: active, label: active.getAttribute("aria-label") }
      : { element: null, label: null };
    setRequest(next);
    setOpen(true);
  }, []);
  const restoreFocus = useCallback(() => {
    const { element, label } = returnFocusRef.current;
    if (element && element.isConnected) {
      element.focus({ preventScroll: true });
      return;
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
