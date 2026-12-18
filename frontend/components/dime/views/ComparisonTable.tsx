import type { ReactNode } from "react";
import type { ComparisonCell, ComparisonEntityEvaluation, ComparisonRowDefinition } from "@/lib/comparison-boards";
import { cn } from "@/lib/utils";
import { formatMoneyCompact, formatSignedNumber } from "@/lib/numeric-semantics";

export function formatComparisonValue(cell: ComparisonCell | undefined, format: string): string | null {
  const value = cell?.value;
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (!Number.isFinite(value)) return null;
  switch (format) {
    case "integer": return Math.round(value).toLocaleString("en-US");
    case "decimal0": return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
    case "decimal1": return value.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    case "decimal2": return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case "percent": return `${(value * 100).toFixed(1)}%`;
    case "signed1": return formatSignedNumber(value, 1);
    case "money": return formatMoneyCompact(value);
    default: return String(value);
  }
}

function provenanceText(cell: ComparisonCell | undefined): string | null {
  const provenance = cell?.provenance;
  if (!provenance) return null;
  const parts = [typeof provenance.table === "string" ? provenance.table : null, typeof provenance.season === "string" ? provenance.season : null, typeof provenance.fetched_at === "string" ? `fetched ${new Date(provenance.fetched_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

export function ComparisonTable({ rows, entities, controls, caption }: {
  rows: ComparisonRowDefinition[];
  entities: ComparisonEntityEvaluation[];
  controls?: (entity: ComparisonEntityEvaluation, index: number) => ReactNode;
  caption: string;
}) {
  return <div className="min-w-0">
    <p className="pb-2 text-meta text-ink-3 sm:hidden">Scroll sideways to compare more columns.</p>
    <div className="overflow-auto border-t border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent" role="region" aria-label={`${caption}; scroll horizontally for more entities`} tabIndex={0}>
      <table className="min-w-full border-separate border-spacing-0 text-left text-ui">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky top-0 left-0 z-20 min-w-40 border-b border-r border-line-strong bg-page px-3 py-3 font-head text-meta font-normal text-ink sm:px-4">Metric</th>
            {entities.map((entity, index) => <th key={entity.id} scope="col" className="sticky top-0 z-10 min-w-48 border-b border-line-strong bg-page px-3 py-3 align-top sm:px-4">
              <div className="max-w-40 break-words font-head text-ui font-bold tracking-[-0.01em] text-ink sm:max-w-64">{entity.label}</div>
              <div className="mt-1 max-w-40 break-words text-meta font-normal tabular-nums text-ink-3 sm:max-w-64">{[entity.meta?.team, entity.meta?.season].filter(Boolean).join(" · ")}</div>
              {entity.meta?.warning ? <div className="mt-1 max-w-40 break-words text-meta font-normal text-amber sm:max-w-64">{entity.meta.warning}</div> : null}
              {controls ? <div className="mt-2 flex flex-wrap gap-1">{controls(entity, index)}</div> : null}
            </th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => <tr key={row.key} className="transition-colors duration-150 hover:bg-hover/50">
            <th scope="row" className="sticky left-0 z-10 min-w-40 border-b border-r border-line bg-page px-3 py-3 align-top sm:px-4">
              <div className="break-words text-ui font-bold text-ink">{row.label}</div>
              <div className="mt-1 break-words text-meta font-normal text-ink-3">{row.unit}</div>
            </th>
            {entities.map(entity => {
              const cell = entity.cells[row.key];
              const formatted = formatComparisonValue(cell, row.format);
              const source = provenanceText(cell);
              const numeric = typeof cell?.value === "number";
              return <td key={`${entity.id}-${row.key}`} className={cn("border-b border-line px-3 py-3 align-top sm:px-4", numeric && "text-right tabular-nums")}>
                {formatted == null ? <span className="text-ink-3" aria-label="Not available">-</span> : <span className="inline-block max-w-40 break-words font-bold text-ink sm:max-w-64">{formatted}</span>}
                {cell?.detail ? <div className={cn("mt-1 max-w-40 whitespace-normal break-words text-meta leading-5 text-ink-2 sm:max-w-64", numeric && "ml-auto text-right")}>{cell.detail}</div> : null}
                {source ? <div className={cn("mt-1 max-w-40 whitespace-normal break-words text-meta leading-5 text-ink-3 sm:max-w-64", numeric && "ml-auto text-right")}>{source}</div> : null}
                {cell?.reason && formatted != null ? <div className="mt-1 max-w-40 break-words text-meta text-amber sm:max-w-64">{cell.reason.replaceAll("_", " ")}</div> : null}
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}
