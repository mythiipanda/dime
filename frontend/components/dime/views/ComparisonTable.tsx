import type { ReactNode } from "react";
import type { ComparisonCell, ComparisonEntityEvaluation, ComparisonRowDefinition } from "@/lib/comparison-boards";
import { cn } from "@/lib/utils";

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
    case "signed1": return `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
    case "money": return value >= 1_000_000 ? `$${(value / 1_000_000).toFixed(1)}M` : `$${Math.round(value).toLocaleString("en-US")}`;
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
  return <div className="overflow-hidden rounded-2xl border border-line bg-surface">
    <p className="border-b border-line px-4 py-2 text-meta text-ink-3 sm:hidden">Scroll sideways to compare more columns.</p>
    <div className="overflow-auto" role="region" aria-label={`${caption}; scroll horizontally for more entities`} tabIndex={0}>
      <table className="min-w-full border-separate border-spacing-0 text-left text-meta">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky top-0 left-0 z-20 min-w-44 border-b border-r border-line bg-inset px-4 py-3 font-head font-bold text-ink">Metric</th>
            {entities.map((entity, index) => <th key={entity.id} scope="col" className="sticky top-0 z-10 min-w-48 border-b border-line bg-inset px-4 py-3 align-top">
              <div className="font-head font-bold tracking-[-0.01em] text-ink">{entity.label}</div>
              <div className="mt-1 font-normal tabular-nums text-ink-3">{[entity.meta?.team, entity.meta?.season].filter(Boolean).join(" · ")}</div>
              {entity.meta?.warning ? <div className="mt-1 font-normal text-amber">{entity.meta.warning}</div> : null}
              {controls ? <div className="mt-2 flex flex-wrap gap-1">{controls(entity, index)}</div> : null}
            </th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => <tr key={row.key} className="transition-colors duration-150 hover:bg-hover/50">
            <th scope="row" className="sticky left-0 z-10 min-w-44 border-r border-t border-line bg-surface px-4 py-3.5 align-top font-bold text-ink">
              <div>{row.label}</div>
              <div className="mt-1 font-normal text-ink-3">{row.unit}</div>
            </th>
            {entities.map(entity => {
              const cell = entity.cells[row.key];
              const formatted = formatComparisonValue(cell, row.format);
              const source = provenanceText(cell);
              const numeric = typeof cell?.value === "number";
              return <td key={`${entity.id}-${row.key}`} className={cn("border-t border-line px-4 py-3.5 align-top", numeric && "text-right tabular-nums")}>
                {formatted == null ? <span className="text-ink-3" aria-label="Not available">-</span> : <span className="font-bold text-ink">{formatted}</span>}
                {cell?.detail ? <div className={cn("mt-1 max-w-64 whitespace-normal text-ink-2", numeric && "ml-auto text-right")}>{cell.detail}</div> : null}
                {source ? <div className={cn("mt-1 max-w-64 whitespace-normal text-meta text-ink-3", numeric && "ml-auto text-right")}>{source}</div> : null}
                {cell?.reason && formatted != null ? <div className="mt-1 text-meta text-amber">{cell.reason.replaceAll("_", " ")}</div> : null}
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}
