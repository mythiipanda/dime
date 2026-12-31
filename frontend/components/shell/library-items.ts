import { projectItems, type Project, type RecentItem } from "../../lib/analyst-projects";
import type { ThreadInfo } from "../../lib/api";
import { boardObjectMapping } from "../../lib/board-objects";
import type { Board } from "../../lib/boards";
import { sourceLabels, type SourceSummary } from "../../lib/integrations";
import type { ObjectMetadata } from "../../lib/objects-client";

export const groups = {
  all: "All work",
  thread: "Chats",
  notebook: "Notebooks",
  source: "Sources",
  analysis: "Analyses",
  board: "Boards",
  archived: "Archived",
};
export type LibraryFilter = keyof typeof groups;
export type LibraryItem = RecentItem & {
  group: Exclude<LibraryFilter, "all" | "archived">;
  label: string;
  preview?: string;
  artifact?: ObjectMetadata;
};

const objectLabels: Record<string, string> = {
  trade_scenario: "Trade",
  cap_scenario: "Cap scenario",
  ranked_board: "Draft board",
  comparison_board: "Comparison",
  board: "Board",
  notebook: "Notebook",
  matchup_dossier: "Matchup",
  report: "Report",
  custom_workflow: "Workflow",
  workflow_template: "Template",
};

export function cleanPreviewText(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  const withoutTables = raw.split(/\n\s*\|| \| /)[0] ?? raw;
  const cleaned = withoutTables
    .replace(/[#>*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}

export function libraryItems(project: Project | undefined, projects: Project[], threads: ThreadInfo[], objects: ObjectMetadata[], sources: SourceSummary[], boards: Board[]) {
  const inProject = project && projectItems(project, projects, "object");
  const threadHere = project ? projectItems(project, projects, "thread") : () => !projects.length;
  const items: LibraryItem[] = [];
  for (const thread of threads) {
    if (thread.archived || !threadHere(thread.id)) continue;
    items.push({
      group: "thread", kind: "thread", label: "Chat", id: thread.id, updated: thread.updated,
      title: thread.title || "Untitled conversation", preview: cleanPreviewText(thread.preview),
      detail: `${thread.turns} ${thread.turns === 1 ? "turn" : "turns"}`,
    });
  }
  const localObjects = new Set<string>();
  for (const board of boards) {
    const mapped = boardObjectMapping(board.id);
    if (mapped && inProject && !inProject(mapped)) continue;
    if (mapped) localObjects.add(mapped);
    items.push({
      group: "board", kind: "local_board", label: "Board", id: board.id, updated: board.updated_at,
      title: board.title, detail: `${board.season} · ${board.rows.length} ${board.rows.length === 1 ? "player" : "players"} · This browser`,
    });
  }
  for (const object of objects) {
    const { kind, object_id: id } = object;
    if (object.archived || kind === "thread_grant" || !inProject?.(id) || localObjects.has(id)) continue;
    const group = kind === "notebook" ? "notebook" : ["board", "ranked_board", "comparison_board"].includes(kind) ? "board" : "analysis";
    const artifact = kind === "artifact_ref" ? object : undefined;
    const label = artifact ? (object.parent_id ? "Forked artifact" : "Artifact") : objectLabels[kind] ?? "Analysis";
    items.push({
      group, kind, label, id, updated: object.updated_at, title: object.title || `Untitled ${label.toLowerCase()}`,
      pins: object.dashboard_cells, artifact,
    });
  }
  for (const source of sources) {
    if (source.project_id !== project?.id) continue;
    items.push({
      group: "source", kind: "source", label: "Source", id: source.id, updated: source.updated_at,
      title: source.title, detail: sourceLabels[source.kind],
    });
  }
  return items.sort((a, b) => b.updated.localeCompare(a.updated));
}
