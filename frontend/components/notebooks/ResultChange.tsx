import { dashboardData, metricText, shownRows } from "@/lib/dashboard";
import { sameResults } from "@/lib/dashboard-updates";
import type { NotebookCell } from "@/lib/notebooks";
import { QueryResult } from "./DashboardTile";

export function ResultChange({ cell, next, labels }: {
  cell: NotebookCell; next: NotebookCell; labels: [string, string];
}) {
  if (sameResults({ cell, next })) return <p className="text-ink-2">The displayed values are unchanged.</p>;
  const before = dashboardData(cell);
  const after = dashboardData(next);
  if (before.display === "metric" && after.display === "metric" && before.valid && after.valid && before.value === after.value) {
    const from = before.series[0]?.value;
    const to = after.series[0]?.value;
    const change = from != null && to != null ? to - from : null;
    return <dl className="update-metrics grid grid-cols-3 gap-2 tabular-nums">
      <div><dt>{labels[0]}</dt><dd>{metricText(before.value, from, "exact")}</dd></div>
      <div><dt>{labels[1]}</dt><dd>{metricText(after.value, to, "exact")}</dd></div>
      <div><dt>Change</dt><dd>{change != null && change > 0 ? "+" : ""}{metricText(before.value, change, "exact")}</dd></div>
    </dl>;
  }
  const scale: readonly [number, number] | undefined = before.value === after.value
    ? [Math.min(before.domain[0], after.domain[0]), Math.max(before.domain[1], after.domain[1])] : undefined;
  return <div className="update-pair">
    {[cell, next].map((item, i) => <div className="min-w-0" key={i}>
      <p className="mb-2 text-meta text-ink-2">{[labels[i], shownRows(item)].filter(Boolean).join(" · ")}</p>
      {item.result ? <QueryResult cell={item} scale={scale} /> : <p className="text-ink-2">No saved result</p>}
    </div>)}
  </div>;
}
