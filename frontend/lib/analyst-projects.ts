import { getClientId, type ThreadInfo } from "./api";
import { BACKEND } from "./chat";
import type { ChatDraft } from "./chat-drafts";
import type { ObjectMetadata } from "./objects-client";

export interface Project {
  id: string;
  name: string;
  member_thread_ids: string[];
  member_object_ids: string[];
  created_at: string;
  updated_at: string;
}

function projectFrom(value: unknown): Project {
  const data = value as Project;
  if (!data || typeof data.name !== "string" || !/^[0-9a-f]{32}$/.test(data.id)
    || !Array.isArray(data.member_thread_ids) || !Array.isArray(data.member_object_ids)) {
    throw new Error("Dime returned an unreadable project. Check that the app and backend are on the same version.");
  }
  const { id, name, member_object_ids, member_thread_ids, created_at, updated_at } = data;
  return { id, name, member_object_ids, member_thread_ids, created_at, updated_at };
}

async function request(path: string, method: string, input?: object, signal?: AbortSignal) {
  const response = await fetch(`${BACKEND}/api/workspaces${path}`, {
    method,
    headers: { "x-dime-owner": getClientId(), "content-type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok) throw new Error("Couldn't open the project. Check your Dime server and try again.");
  return response.json();
}

export async function loadProjects(signal: AbortSignal): Promise<Project[]> {
  const { workspaces } = await request("", "GET", undefined, signal);
  if (!Array.isArray(workspaces)) throw new Error("Couldn't read your projects.");
  if (workspaces.length) return workspaces.map(projectFrom);
  const first = await request("", "POST", { owner: getClientId(), name: "My project", if_empty: true }, signal);
  return [projectFrom(first)];
}

export async function saveProject(name: string, id?: string): Promise<Project> {
  return projectFrom(await (id
    ? request("/" + id, "PATCH", { name })
    : request("", "POST", { name, owner: getClientId() })));
}

export function projectForItem(projects: Project[], current: Project | undefined, kind: "thread" | "object", id: string) {
  const key = kind === "thread" ? "member_thread_ids" : "member_object_ids";
  if (current?.[key].includes(id)) return current;
  return projects.find(project => project[key].includes(id)) ?? projects[0];
}

export function projectItems(project: Project, projects: Project[], kind: "thread" | "object") {
  const key = kind === "thread" ? "member_thread_ids" : "member_object_ids";
  const assigned = new Set(projects.flatMap(item => item[key]));
  const here = new Set(project[key]);
  const first = projects[0]?.id === project.id;
  return (id: string) => here.has(id) || (first && !assigned.has(id));
}

export type RecentItem = {
  id: string;
  kind: string;
  title: string;
  updated: string;
  detail?: string;
  pins?: number;
  starred?: boolean;
  draft?: boolean;
};

export function recentDate(raw: string) {
  const value = new Date(raw);
  if (!Number.isFinite(value.getTime())) return "";
  const today = new Date();
  return value.toDateString() === today.toDateString()
    ? value.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : value.toLocaleDateString(undefined, { month: "short", day: "numeric", year: today.getFullYear() !== value.getFullYear() ? "numeric" : undefined });
}

export function recentItems(project: Project, projects: Project[], threads: ThreadInfo[], objects: ObjectMetadata[], sources: RecentItem[], drafts: ChatDraft[] = []): RecentItem[] {
  const threadInProject = projectItems(project, projects, "thread");
  const objectInProject = projectItems(project, projects, "object");
  const byThread = new Map(drafts.map(draft => [draft.id, draft]));
  const conversations: RecentItem[] = [];
  for (const { id, title, updated, archived } of threads) {
    const draft = byThread.get(id);
    byThread.delete(id);
    if (archived || !threadInProject(id)) continue;
    conversations.push({ id, kind: "thread", title: title || "Untitled conversation", updated: draft?.updated ?? updated, draft: !!draft });
  }
  for (const { id, title, updated, first } of byThread.values()) {
    if (first && !projects.some(item => item.member_thread_ids.includes(id))) {
      conversations.push({ id, kind: "thread", title, updated, draft: true });
    }
  }
  return [
    ...conversations,
    ...objects.filter(item => !item.archived && objectInProject(item.object_id) && item.kind !== "thread_grant")
      .map(item => ({
        id: item.object_id, kind: item.kind, title: item.title, updated: item.updated_at, pins: item.dashboard_cells,
        ...(item.pinned === 1 && { starred: true }),
      })),
    ...sources,
  ].sort((a, b) => b.updated.localeCompare(a.updated));
}
