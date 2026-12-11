"use client";

import { useEffect, useState } from "react";
import { getTableDetail, type TableDetail } from "@/lib/warehouse";

export const DETAIL_CHUNK = 100;
export const HARD_ROW_CAP = 3000;

export type DetailRowsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; detail: TableDetail; settled: boolean };

export function rowsTarget(count: number): number {
  return Math.min(count, HARD_ROW_CAP);
}

export function detailComplete(detail: TableDetail): boolean {
  return detail.rows.length >= detail.count;
}

export function detailSettled(detail: TableDetail): boolean {
  return detail.rows.length >= rowsTarget(detail.count);
}

async function fetchBatch(table: string, season: string, offsets: number[]): Promise<Record<string, unknown>[]> {
  const chunks = await Promise.all(offsets.map(offset => getTableDetail(table, season, offset, DETAIL_CHUNK)));
  return chunks.flatMap(chunk => chunk.rows);
}

export function useWarehouseDetailRows(selected: string | null, season: string) {
  const [state, setState] = useState<DetailRowsState>({ status: "idle" });
  useEffect(() => {
    if (!selected) {
      setState({ status: "idle" });
      return undefined;
    }
    let cancelled = false;
    const table = selected;
    setState({ status: "loading" });
    const append = (rows: Record<string, unknown>[]) => {
      if (!rows.length) return;
      setState(current => {
        if (current.status !== "ready" || current.detail.table !== table) return current;
        const merged = [...current.detail.rows, ...rows];
        return { ...current, detail: { ...current.detail, rows: merged, returned: merged.length } };
      });
    };
    const run = async () => {
      try {
        const first = await getTableDetail(table, season, 0, DETAIL_CHUNK);
        if (cancelled) return;
        setState({ status: "ready", detail: first, settled: false });
        const target = rowsTarget(first.count);
        let loaded = first.rows.length;
        while (loaded < target) {
          const offsets: number[] = [];
          for (let offset = loaded; offset < target && offsets.length < 4; offset += DETAIL_CHUNK) offsets.push(offset);
          const rows = await fetchBatch(table, season, offsets);
          if (cancelled) return;
          if (!rows.length) return;
          loaded += rows.length;
          append(rows);
        }
        if (!cancelled) setState(current => current.status === "ready" ? { ...current, settled: true } : current);
      } catch {
        if (!cancelled) setState(current => current.status === "ready" ? { ...current, settled: true } : { status: "error", message: "Could not load this table. Check the warehouse connection and try again." });
      }
    };
    run();
    return () => { cancelled = true; };
  }, [selected, season]);
  return state;
}
