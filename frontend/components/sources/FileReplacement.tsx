"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ds/Button";
import { QuietDetails } from "@/components/ds/QuietDetails";
import {
  encodeFile, fileKind, getSource, previewFileRefresh, SourceChangedError, sourceLabels,
  type FileRefreshPreview, type SourceSnapshot,
} from "@/lib/integrations";

export async function newerSource(current: SourceSnapshot, signal?: AbortSignal) {
  const latest = await getSource(current.id, undefined, signal).catch(() => null);
  if (latest?.id === current.id && latest.project_id === current.project_id && latest.kind === current.kind &&
    latest.url === current.url && latest.selection === current.selection && latest.revision > current.revision) return latest;
}

type Check = { file: File; source: SourceSnapshot } & (
  { data: string; preview: FileRefreshPreview } | { error: string }
);

export function useFileReplacement(file: File | null, source?: SourceSnapshot, changed?: (source: SourceSnapshot) => void) {
  const [check, setCheck] = useState<Check>();
  const [attempt, setAttempt] = useState(0);
  const table = !!source && ["csv", "tsv", "xlsx"].includes(source.kind);
  const needsCheck = !!file && table;
  const result = check?.file === file && check.source === source ? check : undefined;
  useEffect(() => {
    if (!file || !source || !needsCheck) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function compare(file: File, source: SourceSnapshot) {
      try {
        if (fileKind(file.name) !== source.kind) throw new Error(`Choose a ${sourceLabels[source.kind]} file to match this source.`);
        const data = await encodeFile(file);
        if (signal.aborted) return;
        const preview = await previewFileRefresh(source, data, signal);
        if (!signal.aborted) setCheck({ file, source, data, preview });
      } catch (cause) {
        if (cause instanceof SourceChangedError && changed && !signal.aborted) {
          const latest = await newerSource(source, signal);
          if (latest && !signal.aborted) { changed(latest); return; }
        }
        if (!signal.aborted) setCheck({ file, source, error: cause instanceof Error && cause.message.trim() ? cause.message : "Couldn’t check this file." });
      }
    }
    void compare(file, source);
    return () => controller.abort();
  }, [file, source, needsCheck, attempt, changed]);
  return {
    table,
    pending: needsCheck && !result,
    error: result && "error" in result ? result.error : undefined,
    checked: result && "data" in result ? result : undefined,
    retry() { setCheck(undefined); setAttempt(value => value + 1); },
  };
}

function Columns({ label, names }: { label: string; names: string[] }) {
  if (!names.length) return null;
  const text = names.map(name => name.includes(",") ? `“${name}”` : name).join(", ");
  const list = <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</span>;
  if (names.length > 4 || text.length > 100)
    return <QuietDetails subtle className="mt-0 any-pointer-coarse:[&>summary]:min-h-11" label={`${label} ${names.length} columns`}>{list}</QuietDetails>;
  return <p><span className="font-medium text-ink">{label}</span> {list}</p>;
}

export function FileReplacement({ pending, error, checked, retry }: ReturnType<typeof useFileReplacement>) {
  if (pending) return <p className="text-ui text-ink-2" role="status">Checking rows and columns…</p>;
  if (error) return <div className="flex flex-wrap items-center gap-2 text-ui" role="alert">
    <span className="text-red">{error}</span><Button size="sm" onClick={retry}>Try again</Button>
  </div>;
  if (!checked) return null;
  const { source, preview } = checked;
  const added = preview.columns.filter(name => !source.columns.includes(name));
  const removed = source.columns.filter(name => !preview.columns.includes(name));
  const reordered = !added.length && !removed.length && preview.columns.some((name, i) => source.columns[i] !== name);
  const rows = (count: number) => `${count.toLocaleString()} ${count === 1 ? "row" : "rows"}`;
  return <div className="grid min-w-0 gap-1 rounded-control bg-inset p-3 text-ui text-ink-2" role="status">
    <p className="font-medium text-ink tabular-nums">{rows(preview.row_count)}{source.row_count === preview.row_count
      ? `, same as version ${source.revision}` : `, ${preview.row_count > source.row_count ? "up" : "down"} from ${source.row_count} in version ${source.revision}`}</p>
    {!added.length && !removed.length && <p>{reordered ? "Same columns in a different order." : "Same columns in the same order."}</p>}
    <Columns label="Added" names={added} />
    <Columns label="Removed" names={removed} />
    {!!removed.length && <p>Queries using removed columns may fail on the latest version.</p>}
  </div>;
}
