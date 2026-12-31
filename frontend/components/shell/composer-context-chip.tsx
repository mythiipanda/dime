"use client";

import { CaretDownIcon, XIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { money } from "@/lib/contracts";
import type { ViewContext } from "@/lib/view-context";

function SourceDetails({ context }: { context: ViewContext }) {
  const data = context.entities;
  const title = typeof data.source_title === "string" ? data.source_title : context.summary;
  const metadata = [
    typeof data.revision === "number" && `Version ${data.revision}`,
    typeof data.timecode === "string" ? data.timecode :
      typeof data.row_count === "number" && `${data.row_count.toLocaleString()} ${data.row_count === 1 ? "row" : "rows"}`,
  ].filter(Boolean).join(" · ");
  const rows = data.analysis === "payroll_plan" ? data.rows : data.selected;
  const names = Array.isArray(rows) ? rows.filter(name => typeof name === "string") : [];
  const filters = Array.isArray(data.filters)
    ? data.filters.map(item => [item?.column, item?.value])
    : Object.entries(data.filters ?? {});
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" className="flex min-h-8 min-w-0 items-center gap-1 rounded-sm text-left text-ink-2 hover:text-ink any-pointer-coarse:min-h-11"
        title="Review the source and selection">
        <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{context.summary}</span>
        <CaretDownIcon className="shrink-0" size={16} aria-hidden="true" />
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="start" collisionPadding={12} aria-label="Attached context"
      className="w-80 max-w-[calc(100vw-2rem)] gap-3 p-4 text-ui [overflow-wrap:anywhere]">
      <div className="grid gap-1">
        <strong className="font-semibold">{title}</strong>
        {metadata && <span className="text-meta text-ink-2">{metadata}</span>}
      </div>
      <div className="grid min-w-0 gap-2 empty:hidden">
        {typeof data.amount_usd === "number" && <span>Payroll · {money(data.amount_usd)}</span>}
        {typeof data.spending_limit_usd === "number" && <span>Spending limit · {money(data.spending_limit_usd)}</span>}
        {typeof data.metric === "string" && <span>Rank by · {data.metric}</span>}
        {data.analysis === "payroll_plan" && data.included_count === 0 && <span>No contracts selected</span>}
        {typeof data.search === "string" && !!data.search && <span>Search · {data.search}</span>}
        {filters.map(([key, value]) => <span key={String(key)}>{String(key)} · {String(value)}</span>)}
        {names.length > 4 ? <details>
          <summary className="cursor-pointer font-medium hover:underline">{names.length} selected</summary>
          <ul aria-label="Selected rows" tabIndex={0} className="mt-2 grid max-h-48 gap-1 overflow-y-auto rounded-control bg-inset p-2">
            {names.map((name, i) => <li key={i}><bdi>{name}</bdi></li>)}
          </ul>
        </details> : names.length > 0 && <span>{names.length} selected · {names.join(", ")}</span>}
        {!!data.rows_omitted && <span>There are too many selected rows to attach their names.</span>}
        {typeof data.selection_sql === "string" && <details className="min-w-0">
          <summary className="cursor-pointer font-medium hover:underline">View query</summary>
          <pre role="region" aria-label="SQL query" tabIndex={0} className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-control bg-inset p-2 text-meta">{data.selection_sql}</pre>
        </details>}
      </div>
      <p className="text-meta text-ink-2">{data.details_omitted
        ? "This selection is too large. Only its summary will be sent."
        : "Your model receives this context when you send. It can look up rows from this version."}</p>
    </PopoverContent>
  </Popover>;
}

export function ComposerContextChip({ context, onRemove }: { context: ViewContext; onRemove?: () => void }) {
  return (
    <div className="composer-context">
      <div className="composer-context-chip">
        {context.kind === "source" ? <SourceDetails context={context} /> :
          <span className="composer-context-summary">{context.summary}</span>}
        {onRemove && (
          <button
            type="button"
            aria-label="Remove context from draft"
            title="Remove context from draft"
            className="composer-context-remove"
            onClick={onRemove}
          ><XIcon size={16} aria-hidden="true" /></button>
        )}
      </div>
    </div>
  );
}
