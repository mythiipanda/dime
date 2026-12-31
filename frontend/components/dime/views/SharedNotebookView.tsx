import { DashboardTile } from "@/components/notebooks/DashboardTile";
import { pinDefaults } from "@/lib/dashboard";
import { portableSql } from "@/lib/notebook-snapshot";
import type { NotebookCell } from "@/lib/notebooks";
import type { SharedNotebookObject } from "@/lib/shared";
import { sharedDate } from "@/lib/shared-date";
import { SharedFrame } from "./SharedScenarioView";

function snapshot(cell: NotebookCell, index: number) {
  const dashboard = cell.dashboard ?? { ...pinDefaults(cell, index), wide: true };
  if (cell.kind !== "sql") return { ...cell, dashboard };
  const { query, error } = portableSql(cell.source, cell.result?.sources, cell.error);
  return { ...cell, dashboard, source: query, error };
}

export function SharedNotebookView({ object, token }: { object: SharedNotebookObject; token: string }) {
  const { cells } = object.payload;
  const pinned = cells.filter(cell => cell.dashboard);
  const notes = cells.filter(cell => !cell.dashboard);
  const hasImports = cells.some(cell => cell.result?.sources?.length);
  return <SharedFrame label="shared notebook" fork={{ readToken: token, kind: "notebook", payload: object.payload, sharedVersion: object.shared_version_seq }}>
    <div className="dashboard mt-6">
      <h1 className="ds-page-title font-head [overflow-wrap:anywhere]">{object.title}</h1>
      <p className="mt-1 text-ui text-ink-2">Shared {sharedDate(object.pinned_at ?? object.updated_at)}
        {hasImports && " · Includes saved results. Original files stay in the owner’s project."}</p>
      {pinned.length > 0 && <div className="dashboard-grid mt-6">
        {pinned.map((cell, index) => <DashboardTile key={cell.id} readOnly cell={snapshot(cell, index)} />)}
      </div>}
      {notes.length > 0 && <section className="mt-6">
        {pinned.length > 0 && <h2 className="mb-3 text-body font-semibold">Other notebook cells</h2>}
        <div className="dashboard-grid">
          {notes.map((cell, index) => <DashboardTile key={cell.id} readOnly cell={snapshot(cell, index)} />)}
        </div>
      </section>}
      {cells.length === 0 && <p className="mt-6 text-ui text-ink-2">This notebook has no cells.</p>}
    </div>
  </SharedFrame>;
}
